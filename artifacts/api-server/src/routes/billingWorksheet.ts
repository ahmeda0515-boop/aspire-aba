import { Router, type IRouter } from "express";
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import {
  clientsTable,
  db,
  organizationMembershipsTable,
  serviceAuthorizationsTable,
  sessionNotesTable,
  usersTable,
} from "@workspace/db";
import { GetBillingWorksheetResponse } from "@workspace/api-zod";
import { requireTenantBcbaOrAdmin } from "../lib/rbac";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";
import { buildBillingWorksheet } from "../lib/billingWorksheet";
import { loadAuthorizationUsageMinutes } from "../lib/authorizationUtilizationRepository";

const router: IRouter = Router();
router.use("/reports/billing-worksheet", requireAuth, requireTenant, requireTenantBcbaOrAdmin);

/** A billing period is at most one quarter, which keeps the query bounded. */
export const MAX_WORKSHEET_DAYS = 93;

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day;
}

function dayNumber(value: string): number {
  return Date.parse(`${value}T00:00:00Z`) / 86_400_000;
}

function displayName(
  user: { firstName: string | null; lastName: string | null; email: string | null; id: string },
): string {
  const fullName = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  return fullName || user.email?.trim() || user.id;
}

router.get("/reports/billing-worksheet", async (req, res): Promise<void> => {
  const { dateFrom, dateTo, learnerId: rawLearnerId } = req.query as Record<string, unknown>;
  if (!isCalendarDate(dateFrom) || !isCalendarDate(dateTo)) {
    res.status(400).json({ error: "dateFrom and dateTo are required YYYY-MM-DD dates" });
    return;
  }
  if (dateFrom > dateTo) {
    res.status(400).json({ error: "dateFrom must be on or before dateTo" });
    return;
  }
  if (dayNumber(dateTo) - dayNumber(dateFrom) + 1 > MAX_WORKSHEET_DAYS) {
    res.status(400).json({ error: `The date range can be at most ${MAX_WORKSHEET_DAYS} days` });
    return;
  }
  let learnerId: number | undefined;
  if (rawLearnerId !== undefined) {
    learnerId = Number(rawLearnerId);
    if (typeof rawLearnerId !== "string" || !Number.isInteger(learnerId) || learnerId < 1) {
      res.status(400).json({ error: "learnerId must be a positive integer" });
      return;
    }
  }

  const orgId = req.tenant!.organization.id;
  const noteRows = await db.select({
    note: sessionNotesTable,
    learner: clientsTable,
    author: usersTable,
    currentAuthorRole: organizationMembershipsTable.role,
  })
    .from(sessionNotesTable)
    .innerJoin(clientsTable, and(
      eq(clientsTable.id, sessionNotesTable.clientId),
      eq(clientsTable.organizationId, orgId),
    ))
    .innerJoin(organizationMembershipsTable, and(
      eq(organizationMembershipsTable.userId, sessionNotesTable.therapistId),
      eq(organizationMembershipsTable.organizationId, orgId),
    ))
    .innerJoin(usersTable, eq(usersTable.id, organizationMembershipsTable.userId))
    .where(and(
      eq(sessionNotesTable.organizationId, orgId),
      gte(sessionNotesTable.sessionDate, dateFrom),
      lte(sessionNotesTable.sessionDate, dateTo),
      ...(learnerId ? [eq(sessionNotesTable.clientId, learnerId)] : []),
    ));

  const learnerIds = [...new Set(noteRows.map(({ learner }) => learner.id))];
  const [authorizations, usedMinutes] = learnerIds.length === 0
    ? [[], new Map<number, number>()]
    : await Promise.all([
      db.select().from(serviceAuthorizationsTable).where(and(
        eq(serviceAuthorizationsTable.organizationId, orgId),
        inArray(serviceAuthorizationsTable.learnerId, learnerIds),
      )),
      loadAuthorizationUsageMinutes(orgId, learnerIds),
    ]);

  const worksheet = buildBillingWorksheet(
    noteRows.map(({ note, learner, author, currentAuthorRole }) => ({
      id: note.id,
      sessionDate: note.sessionDate,
      learnerId: learner.id,
      learnerName: learner.name,
      learnerDateOfBirth: learner.dateOfBirth ?? null,
      learnerDiagnosis: learner.diagnosis ?? null,
      learnerMemberId: learner.maMemberId ?? null,
      learnerPayer: learner.primaryPayer ?? null,
      providerId: author.id,
      providerName: displayName(author),
      providerRole: note.authorRole ?? currentAuthorRole ?? null,
      billingCodes: note.billingCodes,
      durationMinutes: note.durationMinutes,
      status: note.status,
      signature: note.signature,
      content: note.content,
      targetsAddressed: note.targetsAddressed,
      nextSteps: note.nextSteps,
    })),
    authorizations.map((authorization) => ({ ...authorization })),
    usedMinutes,
  );

  const contract = GetBillingWorksheetResponse.safeParse(worksheet);
  if (!contract.success) {
    req.log.error({ issues: contract.error.issues }, "Billing worksheet failed contract validation");
    res.status(500).json({ error: "Could not generate billing worksheet" });
    return;
  }
  res.json(worksheet);
});

export default router;
