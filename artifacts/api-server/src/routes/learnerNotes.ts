import { Router, type IRouter } from "express";
import { eq, and, inArray } from "drizzle-orm";
import {
  db,
  sessionNotesTable,
  sessionNoteProgramsTable,
  programsTable,
  appointmentsTable,
  appointmentParticipantsTable,
} from "@workspace/db";
import { canAccessLearner } from "../lib/rbac";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";
import { maintainAuthorizationUsage } from "../lib/authorizationUsageMaintenance";
import {
  BT_ROLES,
  getProgramCompliance,
  complianceFailure,
} from "../lib/sessionNoteCompliance";

const router: IRouter = Router();
router.use(requireAuth, requireTenant);

function safeBillingCodes(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((code): code is string => typeof code === "string") : [];
  } catch {
    return [];
  }
}

function normalizeBillingCodes(value: unknown): string[] | null | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((code) => typeof code !== "string" || code.trim().length === 0)) {
    return null;
  }
  return value.map((code) => code.trim());
}

type AppointmentRow = typeof appointmentsTable.$inferSelect;
type NoteRow = typeof sessionNotesTable.$inferSelect;

/**
 * Keep lateness separate from program-data compliance.  In particular, a
 * draft never receives a late badge, and a legacy row with no server-side
 * submission timestamp remains explicitly unknown.
 */
function serializeNote(note: NoteRow, programIds: number[]) {
  const submissionStatus = note.status === "draft" || note.status === "submitted"
    ? note.status
    : "unknown";
  const lateStatus = submissionStatus !== "submitted" || note.submittedAt == null
    ? "unknown"
    : note.isLate === true
      ? "late"
      : note.isLate === false
        ? "on_time"
        : "unknown";
  return {
    ...note,
    billingCodes: safeBillingCodes(note.billingCodes),
    programIds,
    submissionStatus,
    lateStatus,
    appointmentLinkage: note.appointmentId == null ? "unlinked" : "linked",
  };
}

/**
 * Validate an explicitly selected appointment against every relationship that
 * matters for a note. The provider must be an appointment participant; an
 * appointment creator who is not a participant is not automatically the
 * treating provider.
 */
async function validateAppointment(
  rawAppointmentId: unknown,
  learnerId: number,
  organizationId: number,
  providerId: string,
): Promise<{ ok: true; appointment: AppointmentRow } | { ok: false; error: string }> {
  if (rawAppointmentId === null || rawAppointmentId === undefined || rawAppointmentId === "") {
    return { ok: false, error: "Appointment is not linked" };
  }
  if (
    typeof rawAppointmentId !== "number"
    || !Number.isInteger(rawAppointmentId)
    || rawAppointmentId <= 0
  ) {
    return { ok: false, error: "appointmentId must be a positive integer" };
  }
  // Keep this guard for compatibility with isolated route tests that mock only
  // the note tables. Production always exports the appointment tables.
  if (!appointmentsTable || !appointmentParticipantsTable) {
    return { ok: false, error: "Appointment linking is unavailable" };
  }
  const [appointment] = await db
    .select()
    .from(appointmentsTable)
    .where(and(
      eq(appointmentsTable.id, rawAppointmentId),
      eq(appointmentsTable.learnerId, learnerId),
      eq(appointmentsTable.organizationId, organizationId),
    ));
  if (!appointment) return { ok: false, error: "Appointment not found for this learner" };

  const [participant] = await db
    .select({ userId: appointmentParticipantsTable.userId })
    .from(appointmentParticipantsTable)
    .where(and(
      eq(appointmentParticipantsTable.appointmentId, rawAppointmentId),
      eq(appointmentParticipantsTable.userId, providerId),
    ));
  if (!participant) {
    return { ok: false, error: "Provider is not assigned to this appointment" };
  }
  return { ok: true, appointment };
}

/**
 * Fetch programIds for a list of note IDs, tenant- AND learner-scoped.
 *
 * session_note_programs has no organizationId column, so this join scopes the
 * read through BOTH the tenant-validated parent session note AND the linked
 * program:
 *   - the note must belong to the requested organization,
 *   - the program must belong to the requested organization, AND
 *   - the program must belong to the same learner as the note
 *     (programs.learner_id === session_notes.client_id).
 *
 * This filters out any persisted legacy/corrupt links that point at a program
 * in another organization or attached to a different learner, so they never
 * surface in list/detail responses.
 */
export async function getProgramIdMap(
  noteIds: number[],
  organizationId: number,
): Promise<Record<number, number[]>> {
  if (noteIds.length === 0) return {};
  // Some legacy report consumers can run while the optional program-link
  // table is unavailable. Keep historical notes visible rather than failing
  // the entire report; normal deployments always have this table.
  if (!sessionNoteProgramsTable) return {};
  const rows = await db
    .select({ noteId: sessionNoteProgramsTable.noteId, programId: sessionNoteProgramsTable.programId })
    .from(sessionNoteProgramsTable)
    .innerJoin(sessionNotesTable, eq(sessionNoteProgramsTable.noteId, sessionNotesTable.id))
    .innerJoin(programsTable, eq(sessionNoteProgramsTable.programId, programsTable.id))
    .where(and(
      inArray(sessionNoteProgramsTable.noteId, noteIds),
      eq(sessionNotesTable.organizationId, organizationId),
      eq(programsTable.organizationId, organizationId),
      eq(programsTable.learnerId, sessionNotesTable.clientId),
    ));
  const map: Record<number, number[]> = {};
  for (const { noteId, programId } of rows) {
    if (!map[noteId]) map[noteId] = [];
    map[noteId].push(programId);
  }
  return map;
}

function requestedStatus(value: unknown): "draft" | "submitted" | undefined {
  if (value === undefined) return undefined;
  return value === "draft" || value === "submitted" ? value : undefined;
}

function isInvalidStatus(value: unknown): boolean {
  return value !== undefined && requestedStatus(value) === undefined;
}

/**
 * Submission is deliberately separate from draft writes. Saving a draft never
 * requires clinical data and never creates a trial on the therapist's behalf.
 */
async function enforceSubmissionCompliance(
  note: Pick<typeof sessionNotesTable.$inferSelect, "status" | "authorRole" | "therapistId">,
  programIds: number[],
  organizationId: number,
  learnerId: number,
  sessionDate: string,
  actorRole: string,
): Promise<{ ok: true } | { ok: false; failure: ReturnType<typeof complianceFailure> }> {
  // Null status is a pre-workflow legacy note. Keep it safe to read/edit and
  // don't turn historical records into newly noncompliant submissions.
  if (note.status === null || note.status === undefined) return { ok: true };
  const authorRole = note.authorRole ?? actorRole;
  if (!BT_ROLES.has(authorRole)) return { ok: true };
  const compliance = await getProgramCompliance(programIds, {
    organizationId,
    learnerId,
    sessionDate,
    therapistId: note.therapistId,
    required: true,
  });
  const failure = complianceFailure(compliance);
  return failure ? { ok: false, failure } : { ok: true };
}

type ProgramIdsResult =
  | { ok: true; ids: number[] }
  | { ok: false };

/**
 * Fail-closed validation of client-supplied program IDs.
 *
 * Every supplied value must be a positive integer, and the FULL unique set must
 * belong to the caller's organization AND be attached to the given learner. If
 * any value is malformed, foreign, or bound to a different learner, this returns
 * { ok: false } and the caller MUST reject the request (400) and perform zero
 * writes — an invalid relationship never silently drops IDs or partially
 * persists a note.
 */
async function validateProgramIds(
  programIds: unknown,
  learnerId: number,
  organizationId: number,
): Promise<ProgramIdsResult> {
  if (!Array.isArray(programIds)) return { ok: false };

  // Strict parse: every entry must already be a positive integer.
  for (const raw of programIds) {
    if (typeof raw !== "number" || !Number.isInteger(raw) || raw <= 0) {
      return { ok: false };
    }
  }

  const requested = [...new Set(programIds as number[])];
  if (requested.length === 0) return { ok: true, ids: [] };

  const rows = await db
    .select({ id: programsTable.id })
    .from(programsTable)
    .where(and(
      inArray(programsTable.id, requested),
      eq(programsTable.learnerId, learnerId),
      eq(programsTable.organizationId, organizationId),
    ));

  // The entire requested set must resolve to owned, same-learner programs.
  if (rows.length !== requested.length) return { ok: false };
  return { ok: true, ids: requested };
}

/**
 * Replace all program links for a note. Callers MUST pass programIds that have
 * already been tenant/learner validated via validateProgramIds. The note itself
 * must be tenant-validated by the route before calling this.
 */
async function syncNotePrograms(
  noteId: number,
  programIds: number[],
  executor: Pick<typeof db, "delete" | "insert"> = db,
): Promise<void> {
  await executor.delete(sessionNoteProgramsTable).where(eq(sessionNoteProgramsTable.noteId, noteId));
  if (programIds.length > 0) {
    await executor.insert(sessionNoteProgramsTable).values(
      programIds.map((pid) => ({ noteId, programId: pid }))
    );
  }
}

router.get("/learners/:learnerId/notes", async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const notes = await db.select().from(sessionNotesTable)
    .where(and(
      eq(sessionNotesTable.clientId, learnerId),
      eq(sessionNotesTable.organizationId, req.tenant!.organization.id),
    ))
    .orderBy(sessionNotesTable.sessionDate);
  const programMap = await getProgramIdMap(notes.map((note) => note.id), req.tenant!.organization.id);
  const enriched = notes.map((note) =>
    serializeNote(note, programMap[note.id] ?? []),
  );
  res.json({ notes: enriched });
});

router.post("/learners/:learnerId/notes", async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const {
    sessionDate,
    content,
    targetsAddressed,
    nextSteps,
    durationMinutes,
    programIds,
    idempotencyKey,
    billingCodes,
    signature,
    status: rawStatus,
    appointmentId: rawAppointmentId,
  } = req.body;
  if (!sessionDate) { res.status(400).json({ error: "sessionDate is required" }); return; }
  if (isInvalidStatus(rawStatus)) {
    res.status(400).json({ error: "status must be draft or submitted" });
    return;
  }
  const status = requestedStatus(rawStatus) ?? "draft";
  if (durationMinutes !== undefined && (!Number.isInteger(durationMinutes) || durationMinutes <= 0)) {
    res.status(400).json({ error: "durationMinutes must be a positive integer" }); return;
  }
  const normalizedBillingCodes = normalizeBillingCodes(billingCodes);
  if (normalizedBillingCodes === null) { res.status(400).json({ error: "billingCodes must be an array of nonblank strings" }); return; }
  const billingCodesJson = normalizedBillingCodes === undefined ? null : JSON.stringify(normalizedBillingCodes);

  const safeKey = idempotencyKey ? String(idempotencyKey) : null;
  if (safeKey) {
    const [existing] = await db
      .select()
      .from(sessionNotesTable)
      .where(and(
        eq(sessionNotesTable.idempotencyKey, safeKey),
        eq(sessionNotesTable.therapistId, req.dbUser.id),
        eq(sessionNotesTable.clientId, learnerId),
        eq(sessionNotesTable.organizationId, req.tenant!.organization.id),
      ));
    if (existing) {
      const programMap = await getProgramIdMap([existing.id], req.tenant!.organization.id);
      res.status(200).json({
        note: serializeNote(existing, programMap[existing.id] ?? []),
      });
      return;
    }
  }

  let selectedAppointment: AppointmentRow | null = null;
  if (rawAppointmentId !== undefined && rawAppointmentId !== null) {
    const appointmentValidation = await validateAppointment(
      rawAppointmentId,
      learnerId,
      req.tenant!.organization.id,
      req.dbUser.id,
    );
    if (!appointmentValidation.ok) {
      res.status(400).json({ error: appointmentValidation.error });
      return;
    }
    selectedAppointment = appointmentValidation.appointment;
  }

  const requestedProgramIds = programIds === undefined ? [] : programIds;
  const validated = await validateProgramIds(requestedProgramIds, learnerId, req.tenant!.organization.id);
  if (!validated.ok) { res.status(400).json({ error: "Invalid programIds" }); return; }

  if (status === "submitted" && BT_ROLES.has(req.tenant!.membership.role)) {
    const compliance = await getProgramCompliance(validated.ids, {
      organizationId: req.tenant!.organization.id,
      learnerId,
      sessionDate,
      therapistId: req.dbUser.id,
      required: true,
    });
    const failure = complianceFailure(compliance);
    if (failure) { res.status(400).json(failure); return; }
  }

  // The server owns the first submission clock. This value is intentionally
  // generated once before the transaction and is never accepted from JSON.
  const submissionTimestamp = status === "submitted" ? new Date() : null;
  const appointmentEndAtSnapshot =
    status === "submitted" && selectedAppointment ? selectedAppointment.endsAt : null;
  const isLate =
    submissionTimestamp && appointmentEndAtSnapshot
      ? submissionTimestamp.getTime() > new Date(appointmentEndAtSnapshot).getTime()
      : null;

  let note: typeof sessionNotesTable.$inferSelect;
  try {
    const inserted = await db.transaction((tx) => maintainAuthorizationUsage(
      tx,
      [{ organizationId: req.tenant!.organization.id, learnerId }],
      async () => {
        const [created] = await tx.insert(sessionNotesTable)
          .values({
            organizationId: req.tenant!.organization.id,
            clientId: learnerId,
            therapistId: req.dbUser.id,
            authorRole: req.tenant!.membership.role,
            appointmentId: selectedAppointment?.id ?? null,
            sessionDate,
            content: content ?? "",
            targetsAddressed,
            nextSteps,
            durationMinutes,
            billingCodes: billingCodesJson,
            signature: typeof signature === "string" ? signature : null,
            status,
            submittedAt: submissionTimestamp,
            appointmentEndAtSnapshot,
            isLate,
            ...(safeKey ? { idempotencyKey: safeKey } : {}),
          })
          .returning();
        await syncNotePrograms(created.id, validated.ids, tx);
        return created;
      },
    ));
    note = inserted;
  } catch (err: unknown) {
    const isUniqueViolation =
      err instanceof Error && err.message.includes("session_notes_idempotency_key_therapist_unique");
    if (safeKey && isUniqueViolation) {
      const [existing] = await db
        .select()
        .from(sessionNotesTable)
        .where(and(
          eq(sessionNotesTable.idempotencyKey, safeKey),
          eq(sessionNotesTable.therapistId, req.dbUser.id),
          eq(sessionNotesTable.clientId, learnerId),
          eq(sessionNotesTable.organizationId, req.tenant!.organization.id),
        ));
      if (existing) {
        const programMap = await getProgramIdMap([existing.id], req.tenant!.organization.id);
        res.status(200).json({
          note: serializeNote(existing, programMap[existing.id] ?? []),
        });
        return;
      }
    }
    throw err;
  }

  const ids = validated.ids;
  res.status(201).json({
    note: serializeNote(note, ids),
  });
});

router.get("/learners/:learnerId/notes/:noteId", async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId, 10);
  const noteId = parseInt(req.params.noteId, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const [note] = await db.select().from(sessionNotesTable)
    .where(and(
      eq(sessionNotesTable.id, noteId),
      eq(sessionNotesTable.clientId, learnerId),
      eq(sessionNotesTable.organizationId, req.tenant!.organization.id),
    ));
  if (!note) { res.status(404).json({ error: "Note not found" }); return; }
  const programMap = await getProgramIdMap([noteId], req.tenant!.organization.id);
  res.json({ note: serializeNote(note, programMap[noteId] ?? []) });
});

router.patch("/learners/:learnerId/notes/:noteId", async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId, 10);
  const noteId = parseInt(req.params.noteId, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const {
    sessionDate,
    content,
    targetsAddressed,
    nextSteps,
    durationMinutes,
    programIds,
    billingCodes: patchCodes,
    signature,
    status: rawStatus,
    appointmentId: rawAppointmentId,
  } = req.body;
  if (isInvalidStatus(rawStatus)) {
    res.status(400).json({ error: "status must be draft or submitted" });
    return;
  }
  if (durationMinutes !== undefined && durationMinutes !== null && (!Number.isInteger(durationMinutes) || durationMinutes <= 0)) {
    res.status(400).json({ error: "durationMinutes must be a positive integer or null" }); return;
  }
  const normalizedPatchCodes = normalizeBillingCodes(patchCodes);
  if (normalizedPatchCodes === null) { res.status(400).json({ error: "billingCodes must be an array of nonblank strings" }); return; }
  const patchCodesJson = normalizedPatchCodes === undefined ? undefined : JSON.stringify(normalizedPatchCodes);

  const updatingPrograms = programIds !== undefined;
  let validatedIds: number[] = [];
  if (updatingPrograms) {
    const validated = await validateProgramIds(programIds, learnerId, req.tenant!.organization.id);
    if (!validated.ok) { res.status(400).json({ error: "Invalid programIds" }); return; }
    validatedIds = validated.ids;
  }

  const [existingNote] = await db.select().from(sessionNotesTable)
    .where(and(
      eq(sessionNotesTable.id, noteId),
      eq(sessionNotesTable.clientId, learnerId),
      eq(sessionNotesTable.organizationId, req.tenant!.organization.id),
    ));
  if (!existingNote) { res.status(404).json({ error: "Note not found" }); return; }
  if (existingNote.status === "submitted" && rawStatus === "draft") {
    res.status(400).json({ error: "Submitted notes cannot be changed back to draft" });
    return;
  }

  let selectedAppointmentForPatch: AppointmentRow | null | undefined;
  if (rawAppointmentId !== undefined) {
    if (rawAppointmentId === null) {
      selectedAppointmentForPatch = null;
    } else {
      const appointmentValidation = await validateAppointment(
        rawAppointmentId,
        learnerId,
        req.tenant!.organization.id,
        req.dbUser.id,
      );
      if (!appointmentValidation.ok) {
        res.status(400).json({ error: appointmentValidation.error });
        return;
      }
      selectedAppointmentForPatch = appointmentValidation.appointment;
    }
    // Once submitted, the relationship used for the historical result cannot
    // be changed by a later edit.
    const requestedAppointmentId = selectedAppointmentForPatch?.id ?? null;
    if (
      existingNote.status === "submitted"
      && requestedAppointmentId !== (existingNote.appointmentId ?? null)
    ) {
      res.status(400).json({ error: "Submitted note appointment linkage is immutable" });
      return;
    }
  }

  const isFirstSubmission = rawStatus === "submitted" && existingNote.submittedAt == null;
  let appointmentForSubmission: AppointmentRow | null = null;
  if (isFirstSubmission) {
    if (rawAppointmentId === null) {
      appointmentForSubmission = null;
    } else if (selectedAppointmentForPatch !== undefined) {
      appointmentForSubmission = selectedAppointmentForPatch;
    } else if (existingNote.appointmentId != null) {
      const appointmentValidation = await validateAppointment(
        existingNote.appointmentId,
        learnerId,
        req.tenant!.organization.id,
        req.dbUser.id,
      );
      if (!appointmentValidation.ok) {
        res.status(400).json({ error: appointmentValidation.error });
        return;
      }
      appointmentForSubmission = appointmentValidation.appointment;
    }
  }
  const shouldValidateSubmitted = rawStatus === "submitted"
    || (rawStatus === undefined && existingNote.status === "submitted");
  if (shouldValidateSubmitted) {
    const currentPrograms = updatingPrograms
      ? validatedIds
      : (await getProgramIdMap([noteId], req.tenant!.organization.id))[noteId] ?? [];
    const compliance = await enforceSubmissionCompliance(
      existingNote,
      currentPrograms,
      req.tenant!.organization.id,
      learnerId,
      typeof sessionDate === "string" ? sessionDate : existingNote.sessionDate,
      req.tenant!.membership.role,
    );
    if (!compliance.ok) { res.status(400).json(compliance.failure); return; }
  }

  const firstSubmissionTimestamp = isFirstSubmission ? new Date() : null;
  const firstSubmissionEnd = isFirstSubmission && appointmentForSubmission
    ? appointmentForSubmission.endsAt
    : null;
  const firstSubmissionIsLate =
    firstSubmissionTimestamp && firstSubmissionEnd
      ? firstSubmissionTimestamp.getTime() > new Date(firstSubmissionEnd).getTime()
      : null;

  const note = await db.transaction((tx) => maintainAuthorizationUsage(
    tx,
    [{ organizationId: req.tenant!.organization.id, learnerId }],
    async () => {
      const [updated] = await tx.update(sessionNotesTable)
        .set({
          ...(sessionDate && { sessionDate }),
          ...(content != null && { content }),
          targetsAddressed,
          nextSteps,
          ...(durationMinutes !== undefined && { durationMinutes }),
          ...(patchCodesJson !== undefined && { billingCodes: patchCodesJson }),
          ...(signature !== undefined && { signature: typeof signature === "string" ? signature : null }),
          ...(rawAppointmentId !== undefined && {
            appointmentId: selectedAppointmentForPatch?.id ?? null,
          }),
          ...(rawStatus !== undefined && { status: rawStatus }),
          ...(isFirstSubmission && {
            submittedAt: firstSubmissionTimestamp,
            appointmentEndAtSnapshot: firstSubmissionEnd,
            isLate: firstSubmissionIsLate,
          }),
        })
        .where(and(
          eq(sessionNotesTable.id, noteId),
          eq(sessionNotesTable.clientId, learnerId),
          eq(sessionNotesTable.organizationId, req.tenant!.organization.id),
        ))
        .returning();
      if (updated && updatingPrograms) await syncNotePrograms(noteId, validatedIds, tx);
      return updated;
    },
  ));
  if (!note) { res.status(404).json({ error: "Note not found" }); return; }
  if (updatingPrograms) {
    res.json({ note: serializeNote(note, validatedIds) });
  } else {
    const programMap = await getProgramIdMap([noteId], req.tenant!.organization.id);
    res.json({ note: serializeNote(note, programMap[noteId] ?? []) });
  }
});

router.post("/learners/:learnerId/notes/:noteId/submit", async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId, 10);
  const noteId = parseInt(req.params.noteId, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }

  const [existing] = await db.select().from(sessionNotesTable)
    .where(and(
      eq(sessionNotesTable.id, noteId),
      eq(sessionNotesTable.clientId, learnerId),
      eq(sessionNotesTable.organizationId, req.tenant!.organization.id),
    ));
  if (!existing) { res.status(404).json({ error: "Note not found" }); return; }

  const programIds = (await getProgramIdMap([noteId], req.tenant!.organization.id))[noteId] ?? [];
  const compliance = await enforceSubmissionCompliance(
    existing,
    programIds,
    req.tenant!.organization.id,
    learnerId,
    existing.sessionDate,
    req.tenant!.membership.role,
  );
  if (!compliance.ok) { res.status(400).json(compliance.failure); return; }

  const isFirstSubmission = existing.submittedAt == null;
  let appointmentForSubmission: AppointmentRow | null = null;
  if (isFirstSubmission && existing.appointmentId != null) {
    const appointmentValidation = await validateAppointment(
      existing.appointmentId,
      learnerId,
      req.tenant!.organization.id,
      req.dbUser.id,
    );
    if (!appointmentValidation.ok) {
      res.status(400).json({ error: appointmentValidation.error });
      return;
    }
    appointmentForSubmission = appointmentValidation.appointment;
  }
  const submissionTimestamp = isFirstSubmission ? new Date() : null;
  const appointmentEndAtSnapshot =
    isFirstSubmission && appointmentForSubmission
      ? appointmentForSubmission.endsAt
      : null;
  const isLate =
    submissionTimestamp && appointmentEndAtSnapshot
      ? submissionTimestamp.getTime() > appointmentEndAtSnapshot.getTime()
      : null;
  const signature = req.body?.signature;
  const [note] = await db.transaction((tx) => maintainAuthorizationUsage(
    tx,
    [{ organizationId: req.tenant!.organization.id, learnerId }],
    () => tx.update(sessionNotesTable)
      .set({
        status: "submitted",
        ...(isFirstSubmission && {
          submittedAt: submissionTimestamp,
          appointmentEndAtSnapshot,
          isLate,
        }),
        ...(signature !== undefined && { signature: typeof signature === "string" ? signature : null }),
      })
      .where(and(
        eq(sessionNotesTable.id, noteId),
        eq(sessionNotesTable.clientId, learnerId),
        eq(sessionNotesTable.organizationId, req.tenant!.organization.id),
      ))
      .returning(),
  ));
  if (!note) { res.status(404).json({ error: "Note not found" }); return; }
  res.json({ note: serializeNote(note, programIds) });
});

router.delete("/learners/:learnerId/notes/:noteId", async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId, 10);
  const noteId = parseInt(req.params.noteId, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const deleted = await db.transaction((tx) => maintainAuthorizationUsage(
    tx,
    [{ organizationId: req.tenant!.organization.id, learnerId }],
    () => tx.delete(sessionNotesTable)
      .where(and(
      eq(sessionNotesTable.id, noteId),
      eq(sessionNotesTable.clientId, learnerId),
      eq(sessionNotesTable.organizationId, req.tenant!.organization.id),
      ))
      .returning()
      .then(([removed]) => removed),
  ));
  if (!deleted) { res.status(404).json({ error: "Note not found" }); return; }
  res.sendStatus(204);
});

export default router;
