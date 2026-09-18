import { Router, type IRouter } from "express";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  db,
  clientsTable,
  serviceAuthorizationsTable,
} from "@workspace/db";
import {
  CreateLearnerAuthorizationBody,
  UpdateAuthorizationBody,
} from "@workspace/api-zod";
import { canAccessLearner, isPrivileged } from "../lib/rbac";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";
import {
  calculateAuthorizationUtilizationFromMinutes,
} from "../lib/authorizationUtilization";
import { loadAuthorizationUsageMinutes } from "../lib/authorizationUtilizationRepository";
import { maintainAuthorizationUsage } from "../lib/authorizationUsageMaintenance";

const router: IRouter = Router();
router.use(requireAuth, requireTenant);

const today = () => new Date().toISOString().slice(0, 10);
const calendarDate = (value: Date) => value.toISOString().slice(0, 10);

type AuthorizationNumbers = {
  approvedUnits?: number;
  unitMinutes?: number;
  remainingUnitWarningThreshold?: number;
  expirationDaysWarningThreshold?: number;
};

/**
 * OpenAPI's number schema permits fractional values, while authorization
 * units and warning thresholds are persisted as integer columns. Validate at
 * the route boundary so malformed direct API calls get a 400, not a DB error.
 */
export function authorizationInputError(
  input: AuthorizationNumbers & { serviceCode?: string },
): string | null {
  const positive = [
    ["approvedUnits", input.approvedUnits],
    ["unitMinutes", input.unitMinutes],
  ] as const;
  for (const [name, value] of positive) {
    if (value !== undefined && (!Number.isInteger(value) || value <= 0)) {
      return `${name} must be a positive integer`;
    }
  }
  const nonnegative = [
    ["remainingUnitWarningThreshold", input.remainingUnitWarningThreshold],
    ["expirationDaysWarningThreshold", input.expirationDaysWarningThreshold],
  ] as const;
  for (const [name, value] of nonnegative) {
    if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
      return `${name} must be a nonnegative integer`;
    }
  }
  if (input.serviceCode !== undefined && input.serviceCode.trim().length === 0) {
    return "serviceCode must not be blank";
  }
  return null;
}

router.get("/learners/:learnerId/authorizations", async (req, res): Promise<void> => {
  const learnerId = Number(req.params.learnerId);
  if (!(await canAccessLearner(req, learnerId))) {
    res.status(403).json({ error: "Access denied" });
    return;
  }
  const authorizations = await db.select().from(serviceAuthorizationsTable)
    .where(and(
      eq(serviceAuthorizationsTable.organizationId, req.tenant!.organization.id),
      eq(serviceAuthorizationsTable.learnerId, learnerId),
    ))
    .orderBy(desc(serviceAuthorizationsTable.startDate), desc(serviceAuthorizationsTable.id));
  res.json({ authorizations });
});

router.post("/learners/:learnerId/authorizations", async (req, res): Promise<void> => {
  if (!isPrivileged(req.tenant!.membership.role)) {
    res.status(403).json({ error: "Authorization managers only" });
    return;
  }
  const parsed = CreateLearnerAuthorizationBody.safeParse(req.body);
  if (!parsed.success || parsed.data.endDate < parsed.data.startDate) {
    res.status(400).json({ error: parsed.success ? "endDate must not precede startDate" : parsed.error.message });
    return;
  }
  const inputError = authorizationInputError(parsed.data);
  if (inputError) {
    res.status(400).json({ error: inputError });
    return;
  }
  const learnerId = Number(req.params.learnerId);
  if (!(await canAccessLearner(req, learnerId))) {
    res.status(403).json({ error: "Access denied" });
    return;
  }
  const { startDate, endDate, ...input } = parsed.data;
  const [authorization] = await db.transaction((tx) => maintainAuthorizationUsage(
    tx,
    [{ organizationId: req.tenant!.organization.id, learnerId }],
    () => tx.insert(serviceAuthorizationsTable).values({
    organizationId: req.tenant!.organization.id,
    learnerId,
    ...input,
    startDate: calendarDate(startDate),
    endDate: calendarDate(endDate),
    serviceCode: parsed.data.serviceCode.trim(),
    }).returning(),
  ));
  res.status(201).json({ authorization });
});

router.patch("/authorizations/:authorizationId", async (req, res): Promise<void> => {
  if (!isPrivileged(req.tenant!.membership.role)) {
    res.status(403).json({ error: "Authorization managers only" });
    return;
  }
  const authorizationId = Number(req.params.authorizationId);
  const parsed = UpdateAuthorizationBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const inputError = authorizationInputError(parsed.data);
  if (inputError) {
    res.status(400).json({ error: inputError });
    return;
  }
  const [existing] = await db.select().from(serviceAuthorizationsTable).where(and(
    eq(serviceAuthorizationsTable.id, authorizationId),
    eq(serviceAuthorizationsTable.organizationId, req.tenant!.organization.id),
  ));
  if (!existing) {
    res.status(404).json({ error: "Authorization not found" });
    return;
  }
  if (!(await canAccessLearner(req, existing.learnerId))) {
    res.status(403).json({ error: "Access denied" });
    return;
  }
  const startDate = parsed.data.startDate ? calendarDate(parsed.data.startDate) : existing.startDate;
  const endDate = parsed.data.endDate ? calendarDate(parsed.data.endDate) : existing.endDate;
  if (endDate < startDate) {
    res.status(400).json({ error: "endDate must not precede startDate" });
    return;
  }
  const { startDate: _startDate, endDate: _endDate, serviceCode, ...changes } = parsed.data;
  const [authorization] = await db.transaction((tx) => maintainAuthorizationUsage(
    tx,
    [{ organizationId: req.tenant!.organization.id, learnerId: existing.learnerId }],
    () => tx.update(serviceAuthorizationsTable).set({
    ...changes,
    ...(_startDate ? { startDate } : {}),
    ...(_endDate ? { endDate } : {}),
    ...(serviceCode ? { serviceCode: serviceCode.trim() } : {}),
    updatedAt: new Date(),
    }).where(and(
    eq(serviceAuthorizationsTable.id, authorizationId),
    eq(serviceAuthorizationsTable.organizationId, req.tenant!.organization.id),
    )).returning(),
  ));
  res.json({ authorization });
});

async function utilizationForLearners(organizationId: number, learnerIds: number[]) {
  if (learnerIds.length === 0) return [];
  const [learners, authorizations, usedMinutes] = await Promise.all([
    db.select({ id: clientsTable.id, name: clientsTable.name }).from(clientsTable)
      .where(and(eq(clientsTable.organizationId, organizationId), inArray(clientsTable.id, learnerIds))),
    db.select().from(serviceAuthorizationsTable).where(and(
      eq(serviceAuthorizationsTable.organizationId, organizationId),
      inArray(serviceAuthorizationsTable.learnerId, learnerIds),
    )),
    loadAuthorizationUsageMinutes(organizationId, learnerIds),
  ]);
  return learners.map((learner) => ({
    learnerId: learner.id,
    learnerName: learner.name,
    utilization: calculateAuthorizationUtilizationFromMinutes(
      authorizations.filter((item) => item.learnerId === learner.id),
      usedMinutes,
      today(),
    ),
  }));
}

router.get("/learners/:learnerId/authorization-utilization", async (req, res): Promise<void> => {
  const learnerId = Number(req.params.learnerId);
  if (!(await canAccessLearner(req, learnerId))) {
    res.status(403).json({ error: "Access denied" });
    return;
  }
  const [result] = await utilizationForLearners(req.tenant!.organization.id, [learnerId]);
  res.json(result);
});

router.get("/authorization-utilization", async (req, res): Promise<void> => {
  const orgId = req.tenant!.organization.id;
  let learnerIds: number[];
  if (isPrivileged(req.tenant!.membership.role)) {
    learnerIds = (await db.select({ id: clientsTable.id }).from(clientsTable)
      .where(eq(clientsTable.organizationId, orgId))).map((item) => item.id);
  } else {
    const accessible = await db.select({ id: clientsTable.id }).from(clientsTable)
      .where(eq(clientsTable.organizationId, orgId));
    const checks = await Promise.all(accessible.map(async (item) => (await canAccessLearner(req, item.id)) ? item.id : null));
    learnerIds = checks.filter((id): id is number => id !== null);
  }
  res.json({ learners: await utilizationForLearners(orgId, learnerIds) });
});

export default router;