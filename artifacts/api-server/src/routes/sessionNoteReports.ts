import { Router, type IRouter } from "express";
import { and, eq } from "drizzle-orm";
import {
  clientsTable,
  db,
  organizationMembershipsTable,
  sessionNotesTable,
  usersTable,
} from "@workspace/db";
import {
  GetSessionNoteReportQueryParams,
  GetSessionNoteReportResponse,
} from "@workspace/api-zod";
import { requireTenantBcbaOrAdmin } from "../lib/rbac";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";
import { getProgramIdMap } from "./learnerNotes";
import { BT_ROLES, getProgramCompliance } from "../lib/sessionNoteCompliance";

const router: IRouter = Router();
router.use(requireAuth, requireTenant, requireTenantBcbaOrAdmin);

const recognizedNoteTypes = ["97153", "97155", "97156"] as const;
type NoteType = (typeof recognizedNoteTypes)[number] | "other";

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day;
}

function displayName(
  user: { firstName: string | null; lastName: string | null; email: string | null; id: string },
): string {
  const fullName = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  return fullName || user.email?.trim() || user.id;
}

function normalizeBillingCodes(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(
      parsed
        .filter((code): code is string | number => typeof code === "string" || typeof code === "number")
        .map(String)
        .map((code) => code.trim())
        .filter(Boolean),
    )];
  } catch {
    return [];
  }
}

function summarizeNoteType(codes: string[]): NoteType {
  return recognizedNoteTypes.find((code) => codes.includes(code)) ?? "other";
}

function isBlank(value: string | null): boolean {
  return value == null || value.trim().length === 0;
}

function lateStatus(note: typeof sessionNotesTable.$inferSelect): "late" | "on_time" | "unknown" {
  if (note.status !== "submitted" || note.submittedAt == null) return "unknown";
  return note.isLate === true ? "late" : note.isLate === false ? "on_time" : "unknown";
}

router.get("/reports/session-notes", async (req, res): Promise<void> => {
  const raw = req.query as Record<string, unknown>;
  if (
    (raw.dateFrom !== undefined && !isCalendarDate(raw.dateFrom))
    || (raw.dateTo !== undefined && !isCalendarDate(raw.dateTo))
  ) {
    res.status(400).json({ error: "dateFrom and dateTo must be valid YYYY-MM-DD dates" });
    return;
  }

  const parsed = GetSessionNoteReportQueryParams.safeParse({
    ...raw,
    ...(raw.dateFrom !== undefined && { dateFrom: new Date(`${raw.dateFrom as string}T00:00:00.000Z`) }),
    ...(raw.dateTo !== undefined && { dateTo: new Date(`${raw.dateTo as string}T00:00:00.000Z`) }),
  });
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid report filters" });
    return;
  }

  const dateFrom = raw.dateFrom as string | undefined;
  const dateTo = raw.dateTo as string | undefined;
  if (dateFrom && dateTo && dateFrom > dateTo) {
    res.status(400).json({ error: "dateFrom must be on or before dateTo" });
    return;
  }

  const orgId = req.tenant!.organization.id;
  const [noteRows, learners] = await Promise.all([
    db.select({
      note: sessionNotesTable,
      learnerId: clientsTable.id,
      learnerName: clientsTable.name,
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
        eq(clientsTable.organizationId, orgId),
        eq(organizationMembershipsTable.organizationId, orgId),
      )),
    db.select({ id: clientsTable.id, name: clientsTable.name })
      .from(clientsTable)
      .where(eq(clientsTable.organizationId, orgId))
      .orderBy(clientsTable.name),
  ]);

  const filteredNoteRows = noteRows
    .filter(({ note, currentAuthorRole }) => {
      const authorRole = note.authorRole ?? currentAuthorRole;
      if (dateFrom && note.sessionDate < dateFrom) return false;
      if (dateTo && note.sessionDate > dateTo) return false;
      if (parsed.data.learnerId && note.clientId !== parsed.data.learnerId) return false;
      if (parsed.data.rbtId && (
        note.therapistId !== parsed.data.rbtId || authorRole !== "rbt"
      )) return false;
      if (parsed.data.bcbaId && (
        note.therapistId !== parsed.data.bcbaId || authorRole !== "bcba"
      )) return false;
      const codes = normalizeBillingCodes(note.billingCodes);
      if (parsed.data.noteType !== "all") {
        if (parsed.data.noteType === "other") {
          if (recognizedNoteTypes.some((code) => codes.includes(code))) return false;
        } else if (!codes.includes(parsed.data.noteType)) {
          return false;
        }
      }
      if (parsed.data.lateStatus !== "all" && lateStatus(note) !== parsed.data.lateStatus) {
        return false;
      }
      return true;
    });

  let programMap: Record<number, number[]> = {};
  try {
    programMap = await getProgramIdMap(
      filteredNoteRows.map(({ note }) => note.id),
      orgId,
    );
  } catch (error) {
    // A report can still render legacy notes in deployments/tests that do not
    // expose the optional link table. Do not hide real database failures.
    if (!(error instanceof Error && error.message.includes("sessionNoteProgramsTable"))) throw error;
  }
  const complianceByNoteId = new Map<number, Awaited<ReturnType<typeof getProgramCompliance>>>();
  await Promise.all(filteredNoteRows.map(async ({ note, currentAuthorRole }) => {
    const authorRole = note.authorRole ?? currentAuthorRole;
    const selectedProgramIds = programMap[note.id] ?? [];
    const required = note.status != null && BT_ROLES.has(authorRole);
    const compliance = await getProgramCompliance(selectedProgramIds, {
      organizationId: orgId,
      learnerId: note.clientId,
      sessionDate: note.sessionDate,
      therapistId: note.therapistId,
      required,
      legacy: note.status == null,
    });
    complianceByNoteId.set(note.id, compliance);
  }));

  const rows = filteredNoteRows
    .map(({ note, learnerId, learnerName, author, currentAuthorRole }) => {
      const billingCodes = normalizeBillingCodes(note.billingCodes);
      const authorRole = note.authorRole ?? currentAuthorRole;
      const programCompliance = complianceByNoteId.get(note.id)!;
      return {
        id: note.id,
        sessionDate: note.sessionDate,
        learnerId,
        learnerName,
        authorId: author.id,
        authorName: displayName(author),
        authorRole,
        billingCodes,
        noteType: summarizeNoteType(billingCodes),
        signed: !isBlank(note.signature),
        workflowStatus: note.status ?? "legacy",
        programCompliance,
        missingDocumentation:
          isBlank(note.content) || isBlank(note.targetsAddressed) || isBlank(note.nextSteps),
        content: note.content,
        targetsAddressed: note.targetsAddressed,
        nextSteps: note.nextSteps,
        appointmentId: note.appointmentId ?? null,
        submittedAt: note.submittedAt ?? null,
        appointmentEndAtSnapshot: note.appointmentEndAtSnapshot ?? null,
        lateStatus: lateStatus(note),
        appointmentLinkage: note.appointmentId == null ? "unlinked" : "linked",
      };
    })
    .sort((a, b) => b.sessionDate.localeCompare(a.sessionDate) || b.id - a.id);

  const response = {
    rows,
    totals: {
      notes: rows.length,
      unsigned: rows.filter((row) => !row.signed).length,
      missingDocumentation: rows.filter((row) => row.missingDocumentation).length,
      distinctLearners: new Set(rows.map((row) => row.learnerId)).size,
    },
    filterOptions: {
      learners,
      rbts: noteRows
        .filter(({ note, currentAuthorRole }) => (note.authorRole ?? currentAuthorRole) === "rbt")
        .map(({ author }) => ({ id: author.id, name: displayName(author) }))
        .filter((option, index, options) => options.findIndex(({ id }) => id === option.id) === index)
        .sort((a, b) => a.name.localeCompare(b.name)),
      bcbas: noteRows
        .filter(({ note, currentAuthorRole }) => (note.authorRole ?? currentAuthorRole) === "bcba")
        .map(({ author }) => ({ id: author.id, name: displayName(author) }))
        .filter((option, index, options) => options.findIndex(({ id }) => id === option.id) === index)
        .sort((a, b) => a.name.localeCompare(b.name)),
    },
  };

  const contract = GetSessionNoteReportResponse.safeParse(response);
  if (!contract.success) {
    req.log.error({ issues: contract.error.issues }, "Session note report response failed contract validation");
    res.status(500).json({ error: "Could not generate session note report" });
    return;
  }
  res.json(response);
});

export default router;