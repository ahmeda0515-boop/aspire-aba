import { Router, type IRouter } from "express";
import { and, asc, desc, eq, inArray, lte, or, sql } from "drizzle-orm";
import {
  clientsTable,
  db,
  organizationMembershipsTable,
  treatmentPlanEventsTable,
  treatmentPlanObjectivesTable,
  treatmentPlansTable,
  usersTable,
} from "@workspace/db";
import { canAccessLearner, requireTenantBcbaOrAdmin } from "../lib/rbac";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";

const router: IRouter = Router();
router.use(requireAuth, requireTenant);

const PLAN_STATUSES = ["draft", "ready_for_review", "approved", "superseded"] as const;
const OBJ_STATUSES = ["active", "mastered", "discontinued"] as const;
type PlanStatus = typeof PLAN_STATUSES[number];

function normalizeStoredStatus(status: string): PlanStatus {
  if (status === "active") return "approved";
  if (status === "archived") return "superseded";
  return PLAN_STATUSES.includes(status as PlanStatus) ? status as PlanStatus : "superseded";
}

function realDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

function validDateOrder(effectiveDate: string, reviewDate?: string | null, renewalDate?: string | null): boolean {
  return (!reviewDate || effectiveDate <= reviewDate) &&
    (!renewalDate || effectiveDate <= renewalDate) &&
    (!reviewDate || !renewalDate || reviewDate <= renewalDate);
}

function validObjectiveStatus(value: unknown): value is typeof OBJ_STATUSES[number] {
  return typeof value === "string" && OBJ_STATUSES.includes(value as typeof OBJ_STATUSES[number]);
}

async function objectivesFor(query: typeof db, planId: number) {
  return query.select().from(treatmentPlanObjectivesTable)
    .where(eq(treatmentPlanObjectivesTable.planId, planId))
    .orderBy(asc(treatmentPlanObjectivesTable.sortOrder), asc(treatmentPlanObjectivesTable.id));
}

function objectiveError(input: unknown): string | null {
  if (!Array.isArray(input)) return null;
  for (let i = 0; i < input.length; i++) {
    const item = input[i] as Record<string, unknown>;
    if (typeof item.objective !== "string" || !item.objective.trim()) return `objectives[${i}].objective must be a non-blank string`;
    if (item.status !== undefined && !validObjectiveStatus(item.status)) return `objectives[${i}].status must be one of: ${OBJ_STATUSES.join(", ")}`;
  }
  return null;
}

async function assignedBcbaIsValid(organizationId: number, userId: string): Promise<boolean> {
  const [membership] = await db.select({ id: organizationMembershipsTable.id })
    .from(organizationMembershipsTable)
    .where(and(
      eq(organizationMembershipsTable.organizationId, organizationId),
      eq(organizationMembershipsTable.userId, userId),
      eq(organizationMembershipsTable.role, "bcba"),
      eq(organizationMembershipsTable.status, "active"),
    ));
  return !!membership;
}

function publicPlan<T extends { status: string }>(plan: T): T & { status: PlanStatus } {
  return { ...plan, status: normalizeStoredStatus(plan.status) };
}

function userName(user: { firstName: string | null; lastName: string | null; email?: string | null }): string {
  return [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email || "Unknown user";
}

async function enrichPlans<T extends typeof treatmentPlansTable.$inferSelect>(plans: T[]) {
  const ids = [...new Set(plans.flatMap((plan) => [plan.assignedBcbaId, plan.approvedById]).filter((id): id is string => !!id))];
  const names = new Map<string, string>();
  if (ids.length) {
    const users = await db.select({ id: usersTable.id, firstName: usersTable.firstName, lastName: usersTable.lastName, email: usersTable.email })
      .from(usersTable).where(inArray(usersTable.id, ids));
    for (const user of users) names.set(user.id, userName(user));
  }
  return plans.map((plan) => ({
    ...publicPlan(plan),
    assignedBcbaName: plan.assignedBcbaId ? names.get(plan.assignedBcbaId) ?? null : null,
    approvedByName: plan.approvedByName ?? (plan.approvedById ? names.get(plan.approvedById) ?? null : null),
    signature: plan.approvalSignature,
  }));
}

router.get("/treatment-plans/reminders", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const today = new Date();
  const end = new Date(today);
  end.setUTCDate(end.getUTCDate() + 30);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const rows = await db.select({
    plan: treatmentPlansTable,
    learnerName: clientsTable.name,
    bcbaFirstName: usersTable.firstName,
    bcbaLastName: usersTable.lastName,
  }).from(treatmentPlansTable)
    .innerJoin(clientsTable, eq(clientsTable.id, treatmentPlansTable.learnerId))
    .leftJoin(usersTable, eq(usersTable.id, treatmentPlansTable.assignedBcbaId))
    .where(and(
      eq(treatmentPlansTable.organizationId, req.tenant!.organization.id),
      inArray(treatmentPlansTable.status, ["approved", "active"]),
      or(
        and(sql`${treatmentPlansTable.reviewDate} IS NOT NULL`, lte(treatmentPlansTable.reviewDate, iso(end))),
        and(sql`${treatmentPlansTable.renewalDate} IS NOT NULL`, lte(treatmentPlansTable.renewalDate, iso(end))),
      ),
    ))
    .orderBy(asc(treatmentPlansTable.reviewDate), asc(treatmentPlansTable.renewalDate));
  const start = iso(today);
  const startMs = Date.parse(`${start}T00:00:00Z`);
  const reminders = rows.flatMap((row) => {
    const common = {
      learnerId: row.plan.learnerId,
      learnerName: row.learnerName,
      planId: row.plan.id,
      version: row.plan.version,
      assignedBcbaId: row.plan.assignedBcbaId,
      assignedBcbaName: [row.bcbaFirstName, row.bcbaLastName].filter(Boolean).join(" ") || null,
    };
    return ([
      ["review", row.plan.reviewDate],
      ["renewal", row.plan.renewalDate],
    ] as const).flatMap(([reminderType, dueDate]) => dueDate && dueDate <= iso(end) ? [{
      ...common,
      reminderType,
      dueDate,
      daysUntilDue: Math.round((Date.parse(`${dueDate}T00:00:00Z`) - startMs) / 86_400_000),
    }] : []);
  }).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  res.json({ reminders });
});

router.get("/learners/:learnerId/treatment-plans", async (req, res): Promise<void> => {
  const learnerId = Number(req.params.learnerId);
  if (!Number.isInteger(learnerId)) { res.status(400).json({ error: "Invalid learnerId" }); return; }
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const plans = await db.select().from(treatmentPlansTable).where(and(
    eq(treatmentPlansTable.learnerId, learnerId),
    eq(treatmentPlansTable.organizationId, req.tenant!.organization.id),
  )).orderBy(desc(treatmentPlansTable.version));
  res.json({ plans: await enrichPlans(plans) });
});

router.get("/learners/:learnerId/treatment-plans/:planId", async (req, res): Promise<void> => {
  const learnerId = Number(req.params.learnerId);
  const planId = Number(req.params.planId);
  if (!Number.isInteger(learnerId) || !Number.isInteger(planId)) { res.status(400).json({ error: "Invalid id" }); return; }
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const [plan] = await db.select().from(treatmentPlansTable).where(and(
    eq(treatmentPlansTable.id, planId), eq(treatmentPlansTable.learnerId, learnerId),
    eq(treatmentPlansTable.organizationId, req.tenant!.organization.id),
  ));
  if (!plan) { res.status(404).json({ error: "Treatment plan not found" }); return; }
  const [objectives, events] = await Promise.all([
    objectivesFor(db, planId),
    db.select().from(treatmentPlanEventsTable).where(and(
      eq(treatmentPlanEventsTable.planId, planId),
      eq(treatmentPlanEventsTable.organizationId, req.tenant!.organization.id),
    )).orderBy(asc(treatmentPlanEventsTable.createdAt), asc(treatmentPlanEventsTable.id)),
  ]);
  const [enriched] = await enrichPlans([plan]);
  res.json({ plan: { ...enriched, objectives, events } });
});

router.post("/learners/:learnerId/treatment-plans", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const learnerId = Number(req.params.learnerId);
  if (!Number.isInteger(learnerId)) { res.status(400).json({ error: "Invalid learnerId" }); return; }
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const body = req.body as Record<string, unknown>;
  if (!realDate(body.effectiveDate)) { res.status(400).json({ error: "effectiveDate must be a real YYYY-MM-DD date" }); return; }
  if (!realDate(body.reviewDate)) { res.status(400).json({ error: "reviewDate is required and must be a real YYYY-MM-DD date" }); return; }
  if (!realDate(body.renewalDate)) { res.status(400).json({ error: "renewalDate is required and must be a real YYYY-MM-DD date" }); return; }
  if (!validDateOrder(body.effectiveDate, body.reviewDate as string | null, body.renewalDate as string | null)) {
    res.status(400).json({ error: "Dates must be ordered effectiveDate <= reviewDate <= renewalDate" }); return;
  }
  // Legacy clients sent active on create. Treat that as draft, never as approval.
  if (body.status != null && body.status !== "draft" && body.status !== "active") {
    res.status(400).json({ error: "New treatment plans must be drafts" }); return;
  }
  if (typeof body.assignedBcbaId !== "string" || !(await assignedBcbaIsValid(req.tenant!.organization.id, body.assignedBcbaId))) {
    res.status(400).json({ error: "assignedBcbaId must identify an active BCBA in this organization" }); return;
  }
  const objectiveValidation = objectiveError(body.objectives);
  if (objectiveValidation) { res.status(400).json({ error: objectiveValidation }); return; }
  const effectiveDate = body.effectiveDate as string;
  const assignedBcbaId = body.assignedBcbaId as string;
  const result = await db.transaction(async (tx) => {
    // Serialize version allocation per organization/learner. This avoids
    // MAX(version)+1 races without blocking unrelated learners.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${req.tenant!.organization.id}, ${learnerId})`);
    const [version] = await tx.select({ max: sql<number>`COALESCE(MAX(${treatmentPlansTable.version}), 0)` })
      .from(treatmentPlansTable).where(and(eq(treatmentPlansTable.learnerId, learnerId), eq(treatmentPlansTable.organizationId, req.tenant!.organization.id)));
    const [plan] = await tx.insert(treatmentPlansTable).values({
      organizationId: req.tenant!.organization.id, learnerId, createdById: req.dbUser.id,
      version: (version?.max ?? 0) + 1, status: "draft", effectiveDate,
      assignedBcbaId, reviewDate: body.reviewDate as string | null ?? null,
      renewalDate: body.renewalDate as string | null ?? null,
      longTermGoals: body.longTermGoals as string | null, behaviorTargets: body.behaviorTargets as string | null,
      teachingMethods: body.teachingMethods as string | null, reinforcementStrategies: body.reinforcementStrategies as string | null,
      dataCollectionMethod: body.dataCollectionMethod as string | null, notes: body.notes as string | null,
    }).returning();
    let objectives: typeof treatmentPlanObjectivesTable.$inferSelect[] = [];
    if (Array.isArray(body.objectives) && body.objectives.length) {
      objectives = await tx.insert(treatmentPlanObjectivesTable).values(body.objectives.map((raw, index) => {
        const item = raw as Record<string, unknown>;
        return { planId: plan.id, objective: (item.objective as string).trim(), targetBehavior: item.targetBehavior as string | null,
          masteryNotes: item.masteryNotes as string | null, status: item.status as string ?? "active", sortOrder: item.sortOrder as number ?? index };
      })).returning();
    }
    await tx.insert(treatmentPlanEventsTable).values({
      organizationId: plan.organizationId, planId: plan.id, actorUserId: req.dbUser.id, actorName: userName(req.dbUser),
      eventType: "created", snapshot: { ...plan, objectives },
    });
    return { plan, objectives };
  });
  const [enriched] = await enrichPlans([result.plan]);
  res.status(201).json({ plan: { ...enriched, objectives: result.objectives } });
});

router.patch("/learners/:learnerId/treatment-plans/:planId", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const learnerId = Number(req.params.learnerId), planId = Number(req.params.planId);
  if (!Number.isInteger(learnerId) || !Number.isInteger(planId)) { res.status(400).json({ error: "Invalid id" }); return; }
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const [existing] = await db.select().from(treatmentPlansTable).where(and(eq(treatmentPlansTable.id, planId),
    eq(treatmentPlansTable.learnerId, learnerId), eq(treatmentPlansTable.organizationId, req.tenant!.organization.id)));
  if (!existing) { res.status(404).json({ error: "Treatment plan not found" }); return; }
  if (normalizeStoredStatus(existing.status) !== "draft") { res.status(409).json({ error: "Only draft plans can be changed" }); return; }
  const body = req.body as Record<string, unknown>;
  if (body.status !== undefined && body.status !== "draft" && body.status !== "active") {
    res.status(400).json({ error: "Use the submit or approve action to change status" }); return;
  }
  for (const key of ["effectiveDate", "reviewDate", "renewalDate"] as const) {
    if (body[key] !== undefined && !realDate(body[key])) { res.status(400).json({ error: `${key} must be a real YYYY-MM-DD date` }); return; }
  }
  const effective = body.effectiveDate as string ?? existing.effectiveDate;
  const review = body.reviewDate === undefined ? existing.reviewDate : body.reviewDate as string | null;
  const renewal = body.renewalDate === undefined ? existing.renewalDate : body.renewalDate as string | null;
  if (!validDateOrder(effective, review, renewal)) { res.status(400).json({ error: "Dates must be ordered effectiveDate <= reviewDate <= renewalDate" }); return; }
  if (body.assignedBcbaId !== undefined && (typeof body.assignedBcbaId !== "string" ||
    !(await assignedBcbaIsValid(req.tenant!.organization.id, body.assignedBcbaId)))) {
    res.status(400).json({ error: "assignedBcbaId must identify an active BCBA in this organization" }); return;
  }
  const objectiveValidation = objectiveError(body.objectives);
  if (objectiveValidation) { res.status(400).json({ error: objectiveValidation }); return; }
  const result = await db.transaction(async (tx) => {
    const updates: Partial<typeof treatmentPlansTable.$inferInsert> = {};
    for (const key of ["effectiveDate", "reviewDate", "renewalDate", "assignedBcbaId", "longTermGoals", "behaviorTargets",
      "teachingMethods", "reinforcementStrategies", "dataCollectionMethod", "notes"] as const) {
      if (body[key] !== undefined) (updates as Record<string, unknown>)[key] = body[key];
    }
    const [plan] = await tx.update(treatmentPlansTable).set(updates).where(and(
      eq(treatmentPlansTable.id, planId), eq(treatmentPlansTable.status, existing.status),
    )).returning();
    if (!plan) throw Object.assign(new Error("conflict"), { code: "conflict" });
    if (Array.isArray(body.objectives)) {
      await tx.delete(treatmentPlanObjectivesTable).where(eq(treatmentPlanObjectivesTable.planId, planId));
      if (body.objectives.length) await tx.insert(treatmentPlanObjectivesTable).values(body.objectives.map((raw, index) => {
        const item = raw as Record<string, unknown>;
        return { planId, objective: (item.objective as string).trim(), targetBehavior: item.targetBehavior as string | null,
          masteryNotes: item.masteryNotes as string | null, status: item.status as string ?? "active", sortOrder: item.sortOrder as number ?? index };
      }));
    }
    const objectives = await objectivesFor(tx as unknown as typeof db, planId);
    await tx.insert(treatmentPlanEventsTable).values({ organizationId: plan.organizationId, planId, actorUserId: req.dbUser.id,
      actorName: userName(req.dbUser), eventType: "revised", snapshot: { ...plan, objectives } });
    return { plan, objectives };
  }).catch((error: unknown) => {
    if ((error as { code?: string }).code === "conflict") return null;
    throw error;
  });
  if (!result) { res.status(409).json({ error: "Plan changed concurrently; reload and retry" }); return; }
  const [enriched] = await enrichPlans([result.plan]);
  res.json({ plan: { ...enriched, objectives: result.objectives } });
});

router.post("/learners/:learnerId/treatment-plans/:planId/submit", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const learnerId = Number(req.params.learnerId), planId = Number(req.params.planId);
  if (!Number.isInteger(learnerId) || !Number.isInteger(planId)) { res.status(400).json({ error: "Invalid id" }); return; }
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const result = await db.transaction(async (tx) => {
    const [locked] = await tx.select({ id: treatmentPlansTable.id })
      .from(treatmentPlansTable)
      .where(and(
        eq(treatmentPlansTable.id, planId),
        eq(treatmentPlansTable.learnerId, learnerId),
        eq(treatmentPlansTable.organizationId, req.tenant!.organization.id),
        eq(treatmentPlansTable.status, "draft"),
      ))
      .for("update");
    if (!locked) return null;
    const [plan] = await tx.update(treatmentPlansTable).set({ status: "ready_for_review" }).where(and(
      eq(treatmentPlansTable.id, planId), eq(treatmentPlansTable.learnerId, learnerId),
      eq(treatmentPlansTable.organizationId, req.tenant!.organization.id),
      eq(treatmentPlansTable.status, "draft"),
      sql`${treatmentPlansTable.assignedBcbaId} IS NOT NULL`,
      sql`${treatmentPlansTable.reviewDate} IS NOT NULL`,
      sql`${treatmentPlansTable.renewalDate} IS NOT NULL`,
    )).returning();
    if (!plan) return null;
    const objectives = await objectivesFor(tx as unknown as typeof db, planId);
    await tx.insert(treatmentPlanEventsTable).values({
      organizationId: plan.organizationId, planId, actorUserId: req.dbUser.id,
      actorName: userName(req.dbUser), eventType: "submitted_for_review", snapshot: { ...plan, objectives },
    });
    return { plan, objectives };
  });
  if (!result) { res.status(409).json({ error: "Only draft plans can be submitted" }); return; }
  const [enriched] = await enrichPlans([result.plan]);
  res.json({ plan: { ...enriched, objectives: result.objectives } });
});

router.post("/learners/:learnerId/treatment-plans/:planId/approve", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const learnerId = Number(req.params.learnerId), planId = Number(req.params.planId);
  if (!Number.isInteger(learnerId) || !Number.isInteger(planId)) { res.status(400).json({ error: "Invalid id" }); return; }
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const signature = (req.body as { signature?: unknown }).signature;
  if (typeof signature !== "string" || !signature.trim()) { res.status(400).json({ error: "signature is required" }); return; }
  const result = await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(treatmentPlansTable).where(and(eq(treatmentPlansTable.id, planId),
      eq(treatmentPlansTable.learnerId, learnerId), eq(treatmentPlansTable.organizationId, req.tenant!.organization.id)))
      .for("update");
    if (!existing) return { error: 404 as const };
    if (normalizeStoredStatus(existing.status) !== "ready_for_review") return { error: 409 as const };
    if (existing.assignedBcbaId !== req.dbUser.id) return { error: 403 as const };
    const superseded = await tx.update(treatmentPlansTable).set({ status: "superseded" }).where(and(
      eq(treatmentPlansTable.learnerId, learnerId), eq(treatmentPlansTable.organizationId, existing.organizationId),
      inArray(treatmentPlansTable.status, ["approved", "active"]),
    )).returning();
    for (const old of superseded) {
      await tx.insert(treatmentPlanEventsTable).values({ organizationId: old.organizationId, planId: old.id,
        actorUserId: req.dbUser.id, actorName: userName(req.dbUser), eventType: "superseded", snapshot: old });
    }
    const approvedAt = new Date();
    const [plan] = await tx.update(treatmentPlansTable).set({
      status: "approved", approvedById: req.dbUser.id, approvedByName: userName(req.dbUser),
      approvedAt, approvalSignature: signature.trim(),
    }).where(and(eq(treatmentPlansTable.id, planId), eq(treatmentPlansTable.status, existing.status))).returning();
    if (!plan) return { error: 409 as const };
    const objectives = await objectivesFor(tx as unknown as typeof db, planId);
    await tx.insert(treatmentPlanEventsTable).values({ organizationId: plan.organizationId, planId,
      actorUserId: req.dbUser.id, actorName: userName(req.dbUser), eventType: "approved",
      snapshot: { ...plan, signature: plan.approvalSignature, approvedByName: plan.approvedByName, objectives } });
    return { plan, objectives };
  });
  if ("error" in result && result.error) {
    const messages = { 403: "Only the assigned BCBA can approve this plan", 404: "Treatment plan not found", 409: "Only plans ready for review can be approved" };
    res.status(result.error).json({ error: messages[result.error] }); return;
  }
  const [enriched] = await enrichPlans([result.plan]);
  res.json({ plan: { ...enriched, objectives: result.objectives } });
});

router.delete("/learners/:learnerId/treatment-plans/:planId", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const learnerId = Number(req.params.learnerId), planId = Number(req.params.planId);
  if (!Number.isInteger(learnerId) || !Number.isInteger(planId)) { res.status(400).json({ error: "Invalid id" }); return; }
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const outcome = await db.transaction(async (tx) => {
    const [plan] = await tx.select().from(treatmentPlansTable).where(and(eq(treatmentPlansTable.id, planId),
      eq(treatmentPlansTable.learnerId, learnerId), eq(treatmentPlansTable.organizationId, req.tenant!.organization.id)));
    if (!plan) return "missing";
    if (normalizeStoredStatus(plan.status) !== "draft") return "locked";
    const [discarded] = await tx.update(treatmentPlansTable)
      .set({ status: "superseded" })
      .where(and(eq(treatmentPlansTable.id, planId), eq(treatmentPlansTable.status, plan.status)))
      .returning();
    if (!discarded) return "locked";
    const objectives = await objectivesFor(tx as unknown as typeof db, planId);
    await tx.insert(treatmentPlanEventsTable).values({ organizationId: plan.organizationId, planId,
      actorUserId: req.dbUser.id, actorName: userName(req.dbUser), eventType: "revised",
      snapshot: { ...discarded, discarded: true, objectives } });
    return "discarded";
  });
  if (outcome === "missing") { res.status(404).json({ error: "Treatment plan not found" }); return; }
  if (outcome === "locked") { res.status(409).json({ error: "Only draft plans can be deleted" }); return; }
  res.status(204).send();
});

async function requireDraftParent(req: Parameters<typeof canAccessLearner>[0], learnerId: number, planId: number) {
  const [plan] = await db.select().from(treatmentPlansTable).where(and(eq(treatmentPlansTable.id, planId),
    eq(treatmentPlansTable.learnerId, learnerId), eq(treatmentPlansTable.organizationId, req.tenant!.organization.id)));
  return { plan, found: !!plan, draft: !!plan && normalizeStoredStatus(plan.status) === "draft" };
}

async function lockDraftPlan(
  query: typeof db,
  organizationId: number,
  learnerId: number,
  planId: number,
) {
  const [plan] = await query.select()
    .from(treatmentPlansTable)
    .where(and(
      eq(treatmentPlansTable.id, planId),
      eq(treatmentPlansTable.learnerId, learnerId),
      eq(treatmentPlansTable.organizationId, organizationId),
      eq(treatmentPlansTable.status, "draft"),
    ))
    .for("update");
  return plan;
}

async function auditDraftObjectiveMutation(
  query: typeof db,
  plan: typeof treatmentPlansTable.$inferSelect,
  actorUserId: string,
  actorName: string,
): Promise<void> {
  const objectives = await objectivesFor(query, plan.id);
  await query.insert(treatmentPlanEventsTable).values({
    organizationId: plan.organizationId,
    planId: plan.id,
    actorUserId,
    actorName,
    eventType: "revised",
    snapshot: { ...plan, objectives },
  });
}

router.post("/learners/:learnerId/treatment-plans/:planId/objectives", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const learnerId = Number(req.params.learnerId), planId = Number(req.params.planId);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const parent = await requireDraftParent(req, learnerId, planId);
  if (!parent.found) { res.status(404).json({ error: "Treatment plan not found" }); return; }
  if (!parent.draft) { res.status(409).json({ error: "Objectives can only be changed on draft plans" }); return; }
  const body = req.body as Record<string, unknown>;
  const error = objectiveError([body]);
  if (error) { res.status(400).json({ error }); return; }
  const objective = await db.transaction(async (tx) => {
    const lockedPlan = await lockDraftPlan(tx as unknown as typeof db, req.tenant!.organization.id, learnerId, planId);
    if (!lockedPlan) return null;
    const [created] = await tx.insert(treatmentPlanObjectivesTable).values({ planId, objective: (body.objective as string).trim(),
      targetBehavior: body.targetBehavior as string | null, masteryNotes: body.masteryNotes as string | null,
      status: body.status as string ?? "active", sortOrder: body.sortOrder as number ?? 0 }).returning();
    await auditDraftObjectiveMutation(tx as unknown as typeof db, lockedPlan, req.dbUser.id, userName(req.dbUser));
    return created;
  });
  if (!objective) { res.status(409).json({ error: "Objectives can only be changed on draft plans" }); return; }
  res.status(201).json({ objective });
});

router.patch("/learners/:learnerId/treatment-plans/:planId/objectives/:objectiveId", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const learnerId = Number(req.params.learnerId), planId = Number(req.params.planId), objectiveId = Number(req.params.objectiveId);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const parent = await requireDraftParent(req, learnerId, planId);
  if (!parent.found) { res.status(404).json({ error: "Objective not found" }); return; }
  if (!parent.draft) { res.status(409).json({ error: "Objectives can only be changed on draft plans" }); return; }
  const body = req.body as Record<string, unknown>;
  if (body.objective !== undefined && (typeof body.objective !== "string" || !body.objective.trim())) { res.status(400).json({ error: "objective must be non-blank" }); return; }
  if (body.status !== undefined && !validObjectiveStatus(body.status)) { res.status(400).json({ error: "Invalid objective status" }); return; }
  const updates: Partial<typeof treatmentPlanObjectivesTable.$inferInsert> = {};
  for (const key of ["objective", "targetBehavior", "masteryNotes", "status", "sortOrder"] as const) {
    if (body[key] !== undefined) (updates as Record<string, unknown>)[key] = key === "objective" ? (body[key] as string).trim() : body[key];
  }
  const objective = await db.transaction(async (tx) => {
    const lockedPlan = await lockDraftPlan(tx as unknown as typeof db, req.tenant!.organization.id, learnerId, planId);
    if (!lockedPlan) return null;
    const [updated] = await tx.update(treatmentPlanObjectivesTable).set(updates).where(and(
      eq(treatmentPlanObjectivesTable.id, objectiveId), eq(treatmentPlanObjectivesTable.planId, planId),
    )).returning();
    if (!updated) return null;
    await auditDraftObjectiveMutation(tx as unknown as typeof db, lockedPlan, req.dbUser.id, userName(req.dbUser));
    return updated;
  });
  if (!objective) { res.status(404).json({ error: "Objective not found" }); return; }
  res.json({ objective });
});

router.delete("/learners/:learnerId/treatment-plans/:planId/objectives/:objectiveId", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const learnerId = Number(req.params.learnerId), planId = Number(req.params.planId), objectiveId = Number(req.params.objectiveId);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const parent = await requireDraftParent(req, learnerId, planId);
  if (!parent.found) { res.status(404).json({ error: "Objective not found" }); return; }
  if (!parent.draft) { res.status(409).json({ error: "Objectives can only be changed on draft plans" }); return; }
  const deleted = await db.transaction(async (tx) => {
    const lockedPlan = await lockDraftPlan(tx as unknown as typeof db, req.tenant!.organization.id, learnerId, planId);
    if (!lockedPlan) return null;
    const [removed] = await tx.delete(treatmentPlanObjectivesTable).where(and(eq(treatmentPlanObjectivesTable.id, objectiveId),
      eq(treatmentPlanObjectivesTable.planId, planId))).returning();
    if (!removed) return null;
    await auditDraftObjectiveMutation(tx as unknown as typeof db, lockedPlan, req.dbUser.id, userName(req.dbUser));
    return removed;
  });
  if (!deleted) { res.status(404).json({ error: "Objective not found" }); return; }
  res.status(204).send();
});

export default router;