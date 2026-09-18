import { Router, type IRouter } from "express";
import { eq, and, asc, inArray } from "drizzle-orm";
import { db, programsTable, programTrialsTable, clientsTable, learnerAssignmentsTable } from "@workspace/db";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";
import { canAccessLearner, requireTenantBcbaOrAdmin, isPrivileged } from "../lib/rbac";

const router: IRouter = Router();
router.use(requireAuth, requireTenant);

// ─── Helpers ──────────────────────────────────────────────────────────────────

const PROGRAM_STATUSES = ["active", "mastered", "on_hold", "discontinued"] as const;

/** Validate a YYYY-MM-DD string as a real calendar date; returns true if valid. */
function isValidCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map((n) => parseInt(n, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Normalize a count field (correct / incorrect / prompted) from the request body.
 *
 * Rules:
 *  - JSON number: must be a non-negative safe integer (no fractions, no negatives).
 *  - Strict integer string (mobile legacy, e.g. "3"): parsed and accepted.
 *  - Any other string, null, object, etc.: rejected.
 *  - undefined (field omitted): returned as undefined so callers can apply defaults.
 *
 * Returns { ok: true, value } on success or { ok: false, error } on failure.
 */
function parseTrialCount(
  raw: unknown,
  field: string,
): { ok: true; value: number | undefined } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, value: undefined };
  if (typeof raw === "number") {
    if (!Number.isInteger(raw) || raw < 0 || raw > Number.MAX_SAFE_INTEGER) {
      return { ok: false, error: `${field} must be a non-negative integer` };
    }
    return { ok: true, value: raw };
  }
  if (typeof raw === "string") {
    // Accept only strict integer strings (digits only, no leading zeros except "0")
    if (!/^(?:0|[1-9]\d*)$/.test(raw.trim())) {
      return { ok: false, error: `${field} must be a non-negative integer` };
    }
    const n = parseInt(raw.trim(), 10);
    if (!Number.isSafeInteger(n)) {
      return { ok: false, error: `${field} must be a non-negative integer` };
    }
    return { ok: true, value: n };
  }
  return { ok: false, error: `${field} must be a non-negative integer` };
}

/**
 * Validate a complete trial payload (sessionDate + counts).
 * Returns an error string on the first violation, or null when valid.
 *
 * Rules:
 *  - sessionDate must be a real YYYY-MM-DD calendar date.
 *  - correct / incorrect / prompted must each be non-negative safe integers.
 *  - At least one of the three counts must be > 0 (a fully-zero trial is meaningless).
 *  - notes is not validated here (any string or absent is fine).
 */
function validateTrialPayload(body: Record<string, unknown>): {
  ok: true;
  sessionDate: string;
  correct: number;
  incorrect: number;
  prompted: number;
} | { ok: false; error: string } {
  const { sessionDate } = body;
  if (!sessionDate || typeof sessionDate !== "string" || !isValidCalendarDate(sessionDate.trim())) {
    return { ok: false, error: "sessionDate must be a valid YYYY-MM-DD date" };
  }

  const correctR  = parseTrialCount(body.correct,   "correct");
  if (!correctR.ok)   return { ok: false, error: correctR.error };
  const incorrectR = parseTrialCount(body.incorrect, "incorrect");
  if (!incorrectR.ok) return { ok: false, error: incorrectR.error };
  const promptedR  = parseTrialCount(body.prompted,  "prompted");
  if (!promptedR.ok)  return { ok: false, error: promptedR.error };

  const c = correctR.value  ?? 0;
  const i = incorrectR.value ?? 0;
  const p = promptedR.value  ?? 0;

  if (c + i + p === 0) {
    return { ok: false, error: "At least one of correct, incorrect, or prompted must be greater than 0" };
  }

  return { ok: true, sessionDate: sessionDate.trim(), correct: c, incorrect: i, prompted: p };
}

/** Validate masteryPct and masterySessions values; returns an error string or null */
function validateMasteryFields(masteryPct: unknown, masterySessions: unknown): string | null {
  if (masteryPct !== undefined && masteryPct !== null) {
    const pct = Number(masteryPct);
    if (!Number.isInteger(pct) || pct < 1 || pct > 100) {
      return "masteryPct must be an integer between 1 and 100";
    }
  }
  if (masterySessions !== undefined && masterySessions !== null) {
    const sess = Number(masterySessions);
    if (!Number.isInteger(sess) || sess < 1) {
      return "masterySessions must be a positive integer";
    }
  }
  return null;
}

/** Parse legacy masteryCriteria free text into structured fields as a best-effort fallback */
function parseLegacyMasteryCriteria(criteria: string | null): { pct: number; sessions: number } | null {
  if (!criteria) return null;
  const byPctFirst = criteria.match(/(\d+)\s*%.*?(\d+)\s*(?:consecutive\s*)?sessions?/i);
  if (byPctFirst) return { pct: parseInt(byPctFirst[1], 10), sessions: parseInt(byPctFirst[2], 10) };
  const bySessionsFirst = criteria.match(/(\d+)\s*(?:\/\d+)?\s*sessions?\s+(?:above|at|>=?)\s*(\d+)\s*%/i);
  if (bySessionsFirst) return { pct: parseInt(bySessionsFirst[2], 10), sessions: parseInt(bySessionsFirst[1], 10) };
  return null;
}

/**
 * Resolve structured mastery fields, falling back to parsing the legacy free-text field.
 * Returns null values when no criteria can be determined.
 */
function resolveMasteryFields(
  masteryCriteria: string | undefined | null,
  masteryPct: number | undefined | null,
  masterySessions: number | undefined | null,
): { pct: number | null; sessions: number | null } {
  if (masteryPct != null && masterySessions != null) {
    return { pct: masteryPct, sessions: masterySessions };
  }
  const parsed = parseLegacyMasteryCriteria(masteryCriteria ?? null);
  if (parsed) return { pct: masteryPct ?? parsed.pct, sessions: masterySessions ?? parsed.sessions };
  return { pct: masteryPct ?? null, sessions: masterySessions ?? null };
}

/**
 * Recalculate mastery for a program after any trial mutation.
 * Marks the program as mastered when the last N sessions all meet the threshold.
 * Reverts a previously auto-mastered program to active when criteria are no longer met.
 * Discontinued programs are never touched.
 */
async function checkAndFlagMastery(programId: number, learnerId: number, organizationId: number): Promise<void> {
  const program = await db.query.programsTable.findFirst({
    where: and(
      eq(programsTable.id, programId),
      eq(programsTable.learnerId, learnerId),
      eq(programsTable.organizationId, organizationId),
    ),
  });
  if (!program || program.status === "discontinued") return;

  const { pct, sessions } = resolveMasteryFields(program.masteryCriteria, program.masteryPct, program.masterySessions);
  const criteria = pct != null && sessions != null ? { pct, sessions } : null;
  if (!criteria) return;

  const trials = await db.select().from(programTrialsTable)
    .where(and(
      eq(programTrialsTable.programId, programId),
      eq(programTrialsTable.organizationId, organizationId),
    ))
    .orderBy(asc(programTrialsTable.sessionDate));

  const hasEnough = trials.length >= criteria.sessions;
  const allMet = hasEnough && trials.slice(-criteria.sessions).every((t) => {
    const total = t.correct + t.incorrect + t.prompted;
    if (total === 0) return false;
    return (t.correct / total) * 100 >= criteria.pct;
  });

  if (allMet && program.status !== "mastered") {
    const masteredDate = trials[trials.length - 1].sessionDate;
    await db.update(programsTable)
      .set({ status: "mastered", masteredDate })
      .where(and(eq(programsTable.id, programId), eq(programsTable.organizationId, organizationId)));
  } else if (!allMet && program.status === "mastered") {
    await db.update(programsTable)
      .set({ status: "active", masteredDate: null })
      .where(and(eq(programsTable.id, programId), eq(programsTable.organizationId, organizationId)));
  }
}

// ─── Cross-learner aggregate ──────────────────────────────────────────────────

// GET /programs — active programs across all accessible learners (BCBA/admin only)
router.get("/programs", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const learners = await db
    .select({ id: clientsTable.id, name: clientsTable.name })
    .from(clientsTable)
    .where(eq(clientsTable.organizationId, req.tenant!.organization.id));

  if (learners.length === 0) { res.json({ programs: [] }); return; }

  const learnerIds = learners.map((l) => l.id);
  const learnerMap: Record<number, string> = Object.fromEntries(learners.map((l) => [l.id, l.name]));

  // learnerAssignments has no organizationId column; learnerIds are already
  // org-scoped (derived from clientsTable filtered by organizationId above),
  // so constraining by these ids keeps this within the tenant.
  const assignments = await db
    .select({ learnerId: learnerAssignmentsTable.learnerId, therapistId: learnerAssignmentsTable.therapistId })
    .from(learnerAssignmentsTable)
    .where(inArray(learnerAssignmentsTable.learnerId, learnerIds));

  const assignedTherapistsByLearner: Record<number, string[]> = {};
  for (const a of assignments) {
    (assignedTherapistsByLearner[a.learnerId] ??= []).push(a.therapistId);
  }

  const programs = await db.select().from(programsTable)
    .where(and(
      eq(programsTable.organizationId, req.tenant!.organization.id),
      inArray(programsTable.learnerId, learnerIds),
    ))
    .orderBy(programsTable.createdAt);

  if (programs.length === 0) { res.json({ programs: [] }); return; }

  const programIds = programs.map((p) => p.id);

  const trials = await db.select().from(programTrialsTable)
    .where(and(
      eq(programTrialsTable.organizationId, req.tenant!.organization.id),
      inArray(programTrialsTable.programId, programIds),
    ))
    .orderBy(asc(programTrialsTable.sessionDate));

  const trialsByProgram: Record<number, typeof trials> = {};
  for (const t of trials) {
    (trialsByProgram[t.programId] ??= []).push(t);
  }

  const result = programs.map((p) => {
    const pts = trialsByProgram[p.id] ?? [];

    let latestTrialPct: number | null = null;
    if (pts.length > 0) {
      const last = pts[pts.length - 1];
      const total = last.correct + last.incorrect + last.prompted;
      latestTrialPct = total > 0 ? Math.round((last.correct / total) * 100) : 0;
    }

    const { pct: mPct, sessions: mSessions } = resolveMasteryFields(
      p.masteryCriteria, p.masteryPct, p.masterySessions,
    );

    let sessionsMetSoFar = 0;
    let sessionsNeeded: number | null = null;
    if (mPct != null && mSessions != null && pts.length > 0) {
      for (let i = pts.length - 1; i >= 0; i--) {
        const t = pts[i];
        const total = t.correct + t.incorrect + t.prompted;
        const pct = total > 0 ? (t.correct / total) * 100 : 0;
        if (pct >= mPct) { sessionsMetSoFar++; } else { break; }
      }
      sessionsNeeded = Math.max(0, mSessions - sessionsMetSoFar);
    }

    return {
      id: p.id,
      learnerId: p.learnerId,
      learnerName: learnerMap[p.learnerId] ?? "Unknown",
      assignedTherapistIds: assignedTherapistsByLearner[p.learnerId] ?? [],
      name: p.name,
      domain: p.domain,
      status: p.status,
      masteryPct: mPct,
      masterySessions: mSessions,
      latestTrialPct,
      totalTrials: pts.length,
      sessionsMetSoFar,
      sessionsNeeded,
      isCloseToMastery: sessionsNeeded !== null && sessionsNeeded > 0 && sessionsNeeded <= 2,
    };
  });

  result.sort((a, b) => {
    if (a.latestTrialPct === null && b.latestTrialPct === null) return a.name.localeCompare(b.name);
    if (a.latestTrialPct === null) return 1;
    if (b.latestTrialPct === null) return -1;
    return b.latestTrialPct - a.latestTrialPct;
  });

  res.json({ programs: result });
});

// ─── Programs ────────────────────────────────────────────────────────────────

// List — any role (access-checked)
router.get("/learners/:learnerId/programs", async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId as string, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const programs = await db.select().from(programsTable)
    .where(and(
      eq(programsTable.learnerId, learnerId),
      eq(programsTable.organizationId, req.tenant!.organization.id),
    ))
    .orderBy(programsTable.createdAt);
  res.json({ programs });
});

// Create — bcba/admin only
router.post("/learners/:learnerId/programs", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId as string, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const { name, domain, targetDescription, promptLevel, masteryCriteria, masteryPct, masterySessions, phase, status, notes, startDate, masteredDate } = req.body;

  const trimmedName = typeof name === "string" ? name.trim() : "";
  if (!trimmedName) { res.status(400).json({ error: "name is required" }); return; }

  if (status !== undefined && !PROGRAM_STATUSES.includes(status)) {
    res.status(400).json({ error: `status must be one of: ${PROGRAM_STATUSES.join(", ")}` });
    return;
  }
  if (startDate != null && !isValidCalendarDate(String(startDate))) {
    res.status(400).json({ error: "startDate must be a valid YYYY-MM-DD date" });
    return;
  }
  if (masteredDate != null && !isValidCalendarDate(String(masteredDate))) {
    res.status(400).json({ error: "masteredDate must be a valid YYYY-MM-DD date" });
    return;
  }

  const validationErr = validateMasteryFields(masteryPct, masterySessions);
  if (validationErr) { res.status(400).json({ error: validationErr }); return; }
  const { pct: resolvedPct, sessions: resolvedSessions } = resolveMasteryFields(masteryCriteria, masteryPct, masterySessions);
  const [program] = await db.insert(programsTable)
    .values({
      organizationId: req.tenant!.organization.id,
      learnerId,
      // therapistId is required and always sourced from the authenticated user.
      therapistId: req.dbUser.id,
      name: trimmedName, domain, targetDescription, promptLevel, masteryCriteria,
      masteryPct: resolvedPct, masterySessions: resolvedSessions,
      phase, status: status ?? "active", notes, startDate, masteredDate,
    })
    .returning();
  res.status(201).json({ program });
});

// Update — bcba/admin only.
// A single handler backs both PATCH (partial updates) and PUT (web trial edits)
// so existing PUT callers keep working without duplicated logic.
const updateProgramHandler = async (req: import("express").Request, res: import("express").Response): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId as string, 10);
  const programId = parseInt(req.params.programId as string, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const { name, domain, targetDescription, promptLevel, masteryCriteria, masteryPct, masterySessions, phase, status, notes, startDate, masteredDate } = req.body;

  // Validate name only when a caller attempts to change it.
  let trimmedName: string | undefined;
  if (name !== undefined) {
    trimmedName = typeof name === "string" ? name.trim() : "";
    if (!trimmedName) { res.status(400).json({ error: "name cannot be empty" }); return; }
  }
  if (status !== undefined && !PROGRAM_STATUSES.includes(status)) {
    res.status(400).json({ error: `status must be one of: ${PROGRAM_STATUSES.join(", ")}` });
    return;
  }
  if (startDate != null && !isValidCalendarDate(String(startDate))) {
    res.status(400).json({ error: "startDate must be a valid YYYY-MM-DD date" });
    return;
  }
  if (masteredDate != null && !isValidCalendarDate(String(masteredDate))) {
    res.status(400).json({ error: "masteredDate must be a valid YYYY-MM-DD date" });
    return;
  }

  const validationErr = validateMasteryFields(masteryPct, masterySessions);
  if (validationErr) { res.status(400).json({ error: validationErr }); return; }

  const masteryFieldsProvided = masteryPct !== undefined || masterySessions !== undefined || masteryCriteria !== undefined;
  const masteryUpdate = masteryFieldsProvided
    ? (() => {
        const { pct, sessions } = resolveMasteryFields(masteryCriteria, masteryPct, masterySessions);
        return {
          ...(masteryCriteria !== undefined && { masteryCriteria }),
          ...(masteryPct !== undefined || (masteryCriteria !== undefined && pct !== null) ? { masteryPct: pct } : {}),
          ...(masterySessions !== undefined || (masteryCriteria !== undefined && sessions !== null) ? { masterySessions: sessions } : {}),
        };
      })()
    : {};

  const [program] = await db.update(programsTable)
    .set({ ...(trimmedName !== undefined && { name: trimmedName }), domain, targetDescription, promptLevel, phase, ...(status && { status }), notes, startDate, masteredDate, ...masteryUpdate })
    .where(and(
      eq(programsTable.id, programId),
      eq(programsTable.learnerId, learnerId),
      eq(programsTable.organizationId, req.tenant!.organization.id),
    ))
    .returning();
  if (!program) { res.status(404).json({ error: "Program not found" }); return; }
  res.json({ program });
};
router.patch("/learners/:learnerId/programs/:programId", requireTenantBcbaOrAdmin, updateProgramHandler);
router.put("/learners/:learnerId/programs/:programId", requireTenantBcbaOrAdmin, updateProgramHandler);

// Delete — bcba/admin only
router.delete("/learners/:learnerId/programs/:programId", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId as string, 10);
  const programId = parseInt(req.params.programId as string, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const [deleted] = await db.delete(programsTable)
    .where(and(
      eq(programsTable.id, programId),
      eq(programsTable.learnerId, learnerId),
      eq(programsTable.organizationId, req.tenant!.organization.id),
    ))
    .returning();
  if (!deleted) { res.status(404).json({ error: "Program not found" }); return; }
  res.sendStatus(204);
});

// ─── Trials ──────────────────────────────────────────────────────────────────

// List trials — any role (access-checked)
router.get("/learners/:learnerId/programs/:programId/trials", async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId as string, 10);
  const programId = parseInt(req.params.programId as string, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const program = await db.query.programsTable.findFirst({
    where: and(
      eq(programsTable.id, programId),
      eq(programsTable.learnerId, learnerId),
      eq(programsTable.organizationId, req.tenant!.organization.id),
    ),
  });
  if (!program) { res.status(404).json({ error: "Program not found" }); return; }
  const trials = await db.select().from(programTrialsTable)
    .where(and(
      eq(programTrialsTable.programId, programId),
      eq(programTrialsTable.learnerId, learnerId),
      eq(programTrialsTable.organizationId, req.tenant!.organization.id),
    ))
    .orderBy(asc(programTrialsTable.sessionDate));
  res.json({ trials });
});

// Create trial — any authenticated + access-checked (RBTs also record data)
router.post("/learners/:learnerId/programs/:programId/trials", async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId as string, 10);
  const programId = parseInt(req.params.programId as string, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const orgId = req.tenant!.organization.id;
  const program = await db.query.programsTable.findFirst({
    where: and(
      eq(programsTable.id, programId),
      eq(programsTable.learnerId, learnerId),
      eq(programsTable.organizationId, orgId),
    ),
  });
  if (!program) { res.status(404).json({ error: "Program not found" }); return; }

  const { notes, idempotencyKey } = req.body;

  const trialPayload = validateTrialPayload(req.body as Record<string, unknown>);
  if (!trialPayload.ok) { res.status(400).json({ error: trialPayload.error }); return; }
  const { sessionDate, correct, incorrect, prompted } = trialPayload;

  // De-duplicate retries from the mobile offline queue. Scoped to the tenant so
  // an idempotency key can never surface a trial from another organization.
  const safeKey: string | null = idempotencyKey ? String(idempotencyKey) : null;
  if (safeKey) {
    const existing = await db.query.programTrialsTable.findFirst({
      where: and(
        eq(programTrialsTable.therapistId, req.dbUser.id),
        eq(programTrialsTable.idempotencyKey, safeKey),
        eq(programTrialsTable.organizationId, orgId),
      ),
    });
    if (existing) {
      const freshProgram = await db.query.programsTable.findFirst({
        where: and(
          eq(programsTable.id, programId),
          eq(programsTable.learnerId, learnerId),
          eq(programsTable.organizationId, orgId),
        ),
      });
      res.status(200).json({ trial: existing, program: freshProgram });
      return;
    }
  }

  const [trial] = await db.insert(programTrialsTable)
    .values({
      organizationId: orgId,
      programId,
      learnerId,
      therapistId: req.dbUser.id,
      sessionDate,
      correct,
      incorrect,
      prompted,
      notes,
      ...(safeKey && { idempotencyKey: safeKey }),
    })
    .returning();
  await checkAndFlagMastery(programId, learnerId, orgId);
  const updatedProgram = await db.query.programsTable.findFirst({
    where: and(
      eq(programsTable.id, programId),
      eq(programsTable.learnerId, learnerId),
      eq(programsTable.organizationId, orgId),
    ),
  });
  res.status(201).json({ trial, program: updatedProgram });
});

// Update trial — author or privileged user only.
// A single handler backs both PUT (existing mobile/web callers) and PATCH.
const updateTrialHandler = async (req: import("express").Request, res: import("express").Response): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId as string, 10);
  const programId = parseInt(req.params.programId as string, 10);
  const trialId = parseInt(req.params.trialId as string, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const orgId = req.tenant!.organization.id;

  const existingProgram = await db.query.programsTable.findFirst({
    where: and(
      eq(programsTable.id, programId),
      eq(programsTable.learnerId, learnerId),
      eq(programsTable.organizationId, orgId),
    ),
  });
  if (!existingProgram) { res.status(404).json({ error: "Program not found" }); return; }

  const existingTrial = await db.query.programTrialsTable.findFirst({
    where: and(
      eq(programTrialsTable.id, trialId),
      eq(programTrialsTable.programId, programId),
      eq(programTrialsTable.learnerId, learnerId),
      eq(programTrialsTable.organizationId, orgId),
    ),
  });
  if (!existingTrial) { res.status(404).json({ error: "Trial not found" }); return; }

  if (!isPrivileged(req.tenant!.membership.role) && existingTrial.therapistId !== req.dbUser.id) {
    res.status(403).json({ error: "Access denied" }); return;
  }

  // Validate the incoming counts and date before touching the DB.
  const trialPayload = validateTrialPayload(req.body as Record<string, unknown>);
  if (!trialPayload.ok) { res.status(400).json({ error: trialPayload.error }); return; }
  const { sessionDate, correct, incorrect, prompted } = trialPayload;
  const notes = (req.body as Record<string, unknown>).notes;
  const notesValue: string | null | undefined =
    notes === undefined ? undefined
    : notes === null ? null
    : typeof notes === "string" ? notes
    : String(notes);

  const [trial] = await db.update(programTrialsTable)
    .set({
      sessionDate,
      correct,
      incorrect,
      prompted,
      ...(notesValue !== undefined && { notes: notesValue }),
    })
    .where(and(
      eq(programTrialsTable.id, trialId),
      eq(programTrialsTable.organizationId, orgId),
    ))
    .returning();
  if (!trial) { res.status(404).json({ error: "Trial not found" }); return; }
  await checkAndFlagMastery(programId, learnerId, orgId);
  const program = await db.query.programsTable.findFirst({
    where: and(
      eq(programsTable.id, programId),
      eq(programsTable.learnerId, learnerId),
      eq(programsTable.organizationId, orgId),
    ),
  });
  res.json({ trial, program });
};
router.put("/learners/:learnerId/programs/:programId/trials/:trialId",   updateTrialHandler);
router.patch("/learners/:learnerId/programs/:programId/trials/:trialId", updateTrialHandler);

// Delete trial — author or privileged user only
router.delete("/learners/:learnerId/programs/:programId/trials/:trialId", async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId as string, 10);
  const programId = parseInt(req.params.programId as string, 10);
  const trialId = parseInt(req.params.trialId as string, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const orgId = req.tenant!.organization.id;

  const existingTrial = await db.query.programTrialsTable.findFirst({
    where: and(
      eq(programTrialsTable.id, trialId),
      eq(programTrialsTable.programId, programId),
      eq(programTrialsTable.learnerId, learnerId),
      eq(programTrialsTable.organizationId, orgId),
    ),
  });
  if (!existingTrial) { res.status(404).json({ error: "Trial not found" }); return; }

  if (!isPrivileged(req.tenant!.membership.role) && existingTrial.therapistId !== req.dbUser!.id) {
    res.status(403).json({ error: "Access denied" }); return;
  }

  await db.delete(programTrialsTable)
    .where(and(
      eq(programTrialsTable.id, trialId),
      eq(programTrialsTable.organizationId, orgId),
    ));
  await checkAndFlagMastery(programId, learnerId, orgId);
  res.sendStatus(204);
});

export default router;
