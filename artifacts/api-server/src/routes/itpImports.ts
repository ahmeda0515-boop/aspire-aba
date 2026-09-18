import { Router, type IRouter } from "express";
import { and, eq, inArray } from "drizzle-orm";
import {
  db,
  clientsTable,
  programsTable,
  organizationMembershipsTable,
  organizationAuditTable,
  itpImportBatchesTable,
} from "@workspace/db";
import {
  PreviewItpImportBody,
  PreviewItpImportResponse,
  CommitItpImportBody,
  CommitItpImportResponse,
} from "@workspace/api-zod";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";
import { requireTenantBcbaOrAdmin } from "../lib/rbac";

const router: IRouter = Router();
router.use(requireAuth, requireTenant);

const DRAFT_KEYS = new Set(["learner", "programs"]);
const COMMIT_KEYS = new Set(["learner", "programs", "idempotencyKey"]);
const LEARNER_KEYS = new Set([
  "mode", "learnerId", "name", "dateOfBirth", "diagnosis",
  "assignedBcbaUserId", "confirmations",
]);
const CONFIRMATION_KEYS = new Set(["identity", "dateOfBirth", "diagnosis", "assignedBcba"]);
const PROGRAM_KEYS = new Set([
  "sourceObjective", "baseline", "currentProgress", "phase", "masteryCriteria",
  "confidenceWarnings", "proposed", "decision",
]);
const PROPOSED_KEYS = new Set([
  "name", "domain", "targetDescription", "promptLevel", "masteryCriteria",
  "masteryPct", "masterySessions", "phase", "status", "notes", "startDate",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: unknown, allowed: Set<string>): boolean {
  return isPlainObject(value) && Object.keys(value).every((key) => allowed.has(key));
}

function hasNoUnknownDraftFields(body: unknown, commit: boolean): boolean {
  if (!hasOnlyKeys(body, commit ? COMMIT_KEYS : DRAFT_KEYS)) return false;
  const draft = body as Record<string, unknown>;
  if (!hasOnlyKeys(draft.learner, LEARNER_KEYS)) return false;
  const learner = draft.learner as Record<string, unknown>;
  if (!hasOnlyKeys(learner.confirmations, CONFIRMATION_KEYS)) return false;
  if (!Array.isArray(draft.programs)) return false;
  return draft.programs.every((program) =>
    hasOnlyKeys(program, PROGRAM_KEYS)
    && hasOnlyKeys((program as Record<string, unknown>).proposed, PROPOSED_KEYS));
}

function isValidCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function rawDatesAreValid(body: unknown): boolean {
  if (!isPlainObject(body) || !isPlainObject(body.learner)) return false;
  if (!isValidCalendarDate(body.learner.dateOfBirth)) return false;
  if (!Array.isArray(body.programs)) return false;
  return body.programs.every((item) => {
    if (!isPlainObject(item) || !isPlainObject(item.proposed)) return false;
    return item.proposed.startDate == null || isValidCalendarDate(item.proposed.startDate);
  });
}

function normalizeName(value: string): string {
  return value.trim().toLocaleLowerCase("en-US");
}

function validationError(body: unknown, commit: boolean): string | null {
  if (!hasNoUnknownDraftFields(body, commit)) return "Request contains malformed or unknown fields";
  if (!rawDatesAreValid(body)) return "dateOfBirth and startDate must be valid YYYY-MM-DD dates";
  const parsed = commit
    ? CommitItpImportBody.safeParse(body)
    : PreviewItpImportBody.safeParse(body);
  if (!parsed.success) return parsed.error.message;
  if (commit) {
    const key = (body as Record<string, unknown>).idempotencyKey;
    if (typeof key !== "string" || key.trim() === "") {
      return "idempotencyKey must not be blank";
    }
  }

  const draft = body as {
    learner: {
      mode: string;
      learnerId?: number;
      name: string;
      diagnosis: string;
      confirmations: Record<string, unknown>;
    };
    programs: Array<{
      sourceObjective: string;
      baseline: string;
      currentProgress: string;
      phase: string;
      masteryCriteria: string;
      confidenceWarnings: string[];
      proposed: {
        name: string;
        masteryCriteria: string;
        masteryPct: number;
        masterySessions: number;
      };
    }>;
  };
  if (draft.learner.name.trim() === "" || draft.learner.diagnosis.trim() === "") {
    return "Learner name and diagnosis must not be blank";
  }
  if (draft.programs.some((program) =>
    program.proposed.name.trim() === ""
    || program.proposed.masteryCriteria.trim() === ""
    || program.sourceObjective.trim() === ""
    || program.baseline.trim() === ""
    || program.currentProgress.trim() === ""
    || program.phase.trim() === ""
    || program.masteryCriteria.trim() === ""
    || program.confidenceWarnings.some((warning) => warning.trim() === ""))) {
    return "Required program text and confidence warnings must not be blank";
  }
  if (draft.programs.some((program) =>
    !Number.isInteger(program.proposed.masteryPct)
    || !Number.isInteger(program.proposed.masterySessions))) {
    return "masteryPct and masterySessions must be integers";
  }
  if (draft.learner.mode === "existing" && !Number.isInteger(draft.learner.learnerId)) {
    return "learnerId is required when learner mode is existing";
  }
  if (draft.learner.mode === "new" && draft.learner.learnerId !== undefined) {
    return "learnerId must be omitted when learner mode is new";
  }
  if (!Object.values(draft.learner.confirmations).every((value) => value === true)) {
    return "Identity, DOB, diagnosis, and assigned BCBA must all be explicitly confirmed";
  }
  return null;
}

type Draft = {
  learner: {
    mode: "existing" | "new";
    learnerId?: number;
    name: string;
    dateOfBirth: string;
    diagnosis: string;
    assignedBcbaUserId: string;
  };
  programs: Array<{
    decision: "approve" | "reject" | "defer";
    proposed: {
      name: string;
      domain?: string | null;
      targetDescription?: string | null;
      promptLevel?: string | null;
      masteryCriteria: string;
      masteryPct: number;
      masterySessions: number;
      phase: string;
      status?: string;
      notes?: string | null;
      startDate?: string | null;
    };
  }>;
};

function decisionCounts(draft: Draft) {
  return {
    approvedCount: draft.programs.filter((program) => program.decision === "approve").length,
    rejectedCount: draft.programs.filter((program) => program.decision === "reject").length,
    deferredCount: draft.programs.filter((program) => program.decision === "defer").length,
  };
}

async function validateReferences(
  draft: Draft,
  organizationId: number,
): Promise<{ learner: typeof clientsTable.$inferSelect | null; error: string | null }> {
  const [membership] = await db.select({ userId: organizationMembershipsTable.userId })
    .from(organizationMembershipsTable)
    .where(and(
      eq(organizationMembershipsTable.organizationId, organizationId),
      eq(organizationMembershipsTable.userId, draft.learner.assignedBcbaUserId),
      eq(organizationMembershipsTable.status, "active"),
      inArray(organizationMembershipsTable.role, ["bcba", "org_admin"]),
    ));
  if (!membership) return { learner: null, error: "Assigned BCBA must be an active BCBA or admin in this organization" };

  if (draft.learner.mode === "new") return { learner: null, error: null };
  const [learner] = await db.select().from(clientsTable).where(and(
    eq(clientsTable.id, draft.learner.learnerId!),
    eq(clientsTable.organizationId, organizationId),
  ));
  if (!learner) return { learner: null, error: "Existing learner was not found in this organization" };
  if (
    learner.name !== draft.learner.name
    || learner.dateOfBirth !== draft.learner.dateOfBirth
    || learner.diagnosis !== draft.learner.diagnosis
    || learner.therapistId !== draft.learner.assignedBcbaUserId
  ) {
    return { learner: null, error: "Existing learner confirmation data does not exactly match" };
  }
  return { learner, error: null };
}

router.post("/itp-imports/preview", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const error = validationError(req.body, false);
  if (error) { res.status(400).json({ error }); return; }
  const draft = req.body as Draft;
  const orgId = req.tenant!.organization.id;
  const refs = await validateReferences(draft, orgId);
  if (refs.error) { res.status(400).json({ error: refs.error }); return; }

  const exactLearners = await db.select({ learnerId: clientsTable.id }).from(clientsTable)
    .where(and(
      eq(clientsTable.organizationId, orgId),
      eq(clientsTable.name, draft.learner.name),
      eq(clientsTable.dateOfBirth, draft.learner.dateOfBirth),
      eq(clientsTable.diagnosis, draft.learner.diagnosis),
    ));
  const targetId = refs.learner?.id;
  const existingPrograms = targetId
    ? await db.select({ name: programsTable.name }).from(programsTable).where(and(
        eq(programsTable.organizationId, orgId),
        eq(programsTable.learnerId, targetId),
      ))
    : [];
  const existingNames = new Set(existingPrograms.map((program) => normalizeName(program.name)));
  const draftNameCounts = new Map<string, number>();
  for (const program of draft.programs) {
    const name = normalizeName(program.proposed.name);
    draftNameCounts.set(name, (draftNameCounts.get(name) ?? 0) + 1);
  }
  const counts = decisionCounts(draft);
  const response = {
    learnerWarnings: exactLearners.map(({ learnerId }) => ({ learnerId, code: "exact_identity_match" as const })),
    programs: draft.programs.map((program, index) => {
      const name = normalizeName(program.proposed.name);
      const warnings: Array<"duplicate_existing_program" | "duplicate_draft_program"> = [];
      if (existingNames.has(name)) warnings.push("duplicate_existing_program");
      if ((draftNameCounts.get(name) ?? 0) > 1) warnings.push("duplicate_draft_program");
      return { index, warnings };
    }),
    ...counts,
  };
  res.json(PreviewItpImportResponse.parse(response));
});

router.post("/itp-imports/commit", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const error = validationError(req.body, true);
  if (error) { res.status(400).json({ error }); return; }
  const draft = req.body as Draft & { idempotencyKey: string };
  const counts = decisionCounts(draft);
  if (counts.approvedCount === 0) {
    res.status(400).json({ error: "At least one program must be approved before commit" });
    return;
  }
  const orgId = req.tenant!.organization.id;
  const existing = await db.select().from(itpImportBatchesTable).where(and(
    eq(itpImportBatchesTable.organizationId, orgId),
    eq(itpImportBatchesTable.idempotencyKey, draft.idempotencyKey),
  ));
  if (existing[0]) {
    res.json(CommitItpImportResponse.parse({ ...(existing[0].resultMetadata as object), duplicate: true }));
    return;
  }

  const refs = await validateReferences(draft, orgId);
  if (refs.error) { res.status(400).json({ error: refs.error }); return; }

  const result = await db.transaction(async (tx) => {
    const [receipt] = await tx.insert(itpImportBatchesTable).values({
      organizationId: orgId,
      actorUserId: req.dbUser.id,
      idempotencyKey: draft.idempotencyKey,
      resultMetadata: {},
    }).onConflictDoNothing({
      target: [itpImportBatchesTable.organizationId, itpImportBatchesTable.idempotencyKey],
    }).returning();
    if (!receipt) {
      const [concurrent] = await tx.select().from(itpImportBatchesTable).where(and(
        eq(itpImportBatchesTable.organizationId, orgId),
        eq(itpImportBatchesTable.idempotencyKey, draft.idempotencyKey),
      ));
      return { ...(concurrent.resultMetadata as object), duplicate: true };
    }

    let learnerId = refs.learner?.id;
    let createdLearner = false;
    if (!learnerId) {
      const [learner] = await tx.insert(clientsTable).values({
        organizationId: orgId,
        therapistId: draft.learner.assignedBcbaUserId,
        name: draft.learner.name,
        dateOfBirth: draft.learner.dateOfBirth,
        diagnosis: draft.learner.diagnosis,
      }).returning();
      learnerId = learner.id;
      createdLearner = true;
    }

    const approved = draft.programs.filter((program) => program.decision === "approve");
    const createdPrograms = await tx.insert(programsTable).values(approved.map(({ proposed }) => ({
      organizationId: orgId,
      learnerId: learnerId!,
      therapistId: draft.learner.assignedBcbaUserId,
      name: proposed.name.trim(),
      domain: proposed.domain ?? null,
      targetDescription: proposed.targetDescription ?? null,
      promptLevel: proposed.promptLevel ?? null,
      masteryCriteria: proposed.masteryCriteria,
      masteryPct: proposed.masteryPct,
      masterySessions: proposed.masterySessions,
      phase: proposed.phase,
      status: proposed.status ?? "active",
      notes: proposed.notes ?? null,
      startDate: proposed.startDate ?? null,
    }))).returning({ id: programsTable.id });
    const metadata = {
      batchId: receipt.id,
      learnerId,
      createdLearner,
      programIds: createdPrograms.map(({ id }) => id),
      ...counts,
      duplicate: false,
    };
    await tx.update(itpImportBatchesTable).set({
      learnerId,
      resultMetadata: metadata,
    }).where(and(
      eq(itpImportBatchesTable.id, receipt.id),
      eq(itpImportBatchesTable.organizationId, orgId),
    ));
    const actorName = [req.dbUser.firstName, req.dbUser.lastName].filter(Boolean).join(" ").trim()
      || req.dbUser.email || req.dbUser.id;
    await tx.insert(organizationAuditTable).values({
      organizationId: orgId,
      organizationName: req.tenant!.organization.name,
      actorUserId: req.dbUser.id,
      actorName,
      eventType: "itp_import_committed",
      afterState: {
        batchId: receipt.id,
        learnerId,
        createdLearner,
        programIds: metadata.programIds,
        approvedCount: counts.approvedCount,
        rejectedCount: counts.rejectedCount,
        deferredCount: counts.deferredCount,
      },
    });
    return metadata;
  });
  res.status(result.duplicate ? 200 : 201).json(CommitItpImportResponse.parse(result));
});

export default router;