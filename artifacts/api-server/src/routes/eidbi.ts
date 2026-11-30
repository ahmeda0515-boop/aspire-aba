import { Router, type IRouter } from "express";
import { eq, and, gte, lte, desc, sql, inArray } from "drizzle-orm";
import {
  db, usersTable, organizationMembershipsTable, eidbiDirectHoursTable, eidbiSupervisionLogsTable,
  sessionNotesTable, clientsTable,
} from "@workspace/db";
import {
  MANDATE_RATIO, DIRECT_SERVICE_CODES, buildMandateSummary, directHoursFromNotes, isDirectServiceNote,
} from "../lib/eidbiMandate";
import { requireTenantBcbaOrAdmin } from "../lib/rbac";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";

const router: IRouter = Router();
router.use(requireAuth, requireTenant);

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

/**
 * Reads ?start and ?end (defaulting to the current month) and rejects invalid,
 * reversed, or longer-than-a-year ranges.
 */
function readPeriod(query: Record<string, unknown>): { periodStart: string; periodEnd: string } | { error: string } {
  const now = new Date();
  const defaultStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const defaultEnd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${lastDay}`;
  const periodStart = typeof query.start === "string" ? query.start : defaultStart;
  const periodEnd = typeof query.end === "string" ? query.end : defaultEnd;
  if (!isCalendarDate(periodStart) || !isCalendarDate(periodEnd)) return { error: "start and end must be YYYY-MM-DD dates" };
  if (periodStart > periodEnd) return { error: "start must be on or before end" };
  const days = (Date.parse(`${periodEnd}T00:00:00Z`) - Date.parse(`${periodStart}T00:00:00Z`)) / 86_400_000 + 1;
  if (days > 366) return { error: "The period can be at most one year" };
  return { periodStart, periodEnd };
}

/**
 * Confirm a client-supplied user ID is an ACTIVE member of the caller's
 * organization. Prevents logging EIDBI direct hours / supervision against a
 * practitioner or supervisee that belongs to another org (or is inactive).
 */
async function isActiveOrgMember(userId: string, organizationId: number): Promise<boolean> {
  const [row] = await db
    .select({ userId: organizationMembershipsTable.userId })
    .from(organizationMembershipsTable)
    .where(and(
      eq(organizationMembershipsTable.userId, userId),
      eq(organizationMembershipsTable.organizationId, organizationId),
      eq(organizationMembershipsTable.status, "active"),
    ));
  return Boolean(row);
}

/* ─── GET /api/eidbi/summary ─── */
router.get("/eidbi/summary", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const period = readPeriod(req.query as Record<string, unknown>);
  if ("error" in period) { res.status(400).json({ error: period.error }); return; }
  const { periodStart, periodEnd } = period;
  const orgId = req.tenant!.organization.id;

  // Practitioners are the active RBT members of the caller's organization.
  const therapists = (await db.select({
    id: usersTable.id,
    email: usersTable.email,
    firstName: usersTable.firstName,
    lastName: usersTable.lastName,
    role: organizationMembershipsTable.role,
  }).from(organizationMembershipsTable)
    .innerJoin(usersTable, eq(usersTable.id, organizationMembershipsTable.userId))
    .where(and(
      eq(organizationMembershipsTable.organizationId, orgId),
      eq(organizationMembershipsTable.status, "active"),
    ))).filter((t) => t.role === "rbt");

  if (therapists.length === 0) {
    res.json({ summary: [], periodStart, periodEnd, mandateRatio: MANDATE_RATIO, directServiceCodes: DIRECT_SERVICE_CODES });
    return;
  }
  const therapistIds = therapists.map((t) => t.id);

  const [noteRows, manualRows, supRows] = await Promise.all([
    db.select({
      therapistId: sessionNotesTable.therapistId,
      durationMinutes: sessionNotesTable.durationMinutes,
      billingCodes: sessionNotesTable.billingCodes,
      status: sessionNotesTable.status,
    }).from(sessionNotesTable)
      .where(and(
        eq(sessionNotesTable.organizationId, orgId),
        inArray(sessionNotesTable.therapistId, therapistIds),
        gte(sessionNotesTable.sessionDate, periodStart),
        lte(sessionNotesTable.sessionDate, periodEnd),
      )),
    db.select({
      therapistId: eidbiDirectHoursTable.therapistId,
      total: sql<string>`SUM(${eidbiDirectHoursTable.directHours})`.as("total"),
    }).from(eidbiDirectHoursTable)
      .where(and(eq(eidbiDirectHoursTable.organizationId, orgId), gte(eidbiDirectHoursTable.periodEnd, periodStart), lte(eidbiDirectHoursTable.periodStart, periodEnd)))
      .groupBy(eidbiDirectHoursTable.therapistId),
    db.select({
      superviseeId: eidbiSupervisionLogsTable.superviseeId,
      totalMinutes: sql<string>`SUM(${eidbiSupervisionLogsTable.durationMinutes})`.as("total_minutes"),
    }).from(eidbiSupervisionLogsTable)
      .where(and(eq(eidbiSupervisionLogsTable.organizationId, orgId), gte(eidbiSupervisionLogsTable.supervisionDate, periodStart), lte(eidbiSupervisionLogsTable.supervisionDate, periodEnd)))
      .groupBy(eidbiSupervisionLogsTable.superviseeId),
  ]);

  const summary = buildMandateSummary(
    therapists.map(({ id, email, firstName, lastName }) => ({ id, email, firstName, lastName })),
    directHoursFromNotes(noteRows),
    new Map(manualRows.map((r) => [r.therapistId, parseFloat(r.total)])),
    new Map(supRows.map((r) => [r.superviseeId, Number(r.totalMinutes) / 60])),
  );

  res.json({ summary, periodStart, periodEnd, mandateRatio: MANDATE_RATIO, directServiceCodes: DIRECT_SERVICE_CODES });
});

/* ─── GET /api/eidbi/therapist/:therapistId ─── */
router.get("/eidbi/therapist/:therapistId", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const therapistId = req.params.therapistId as string;
  const period = readPeriod(req.query as Record<string, unknown>);
  if ("error" in period) { res.status(400).json({ error: period.error }); return; }
  const { periodStart, periodEnd } = period;

  const orgId = req.tenant!.organization.id;
  const [directHours, supervisionLogs, noteRows] = await Promise.all([
    db.select().from(eidbiDirectHoursTable)
      .where(and(eq(eidbiDirectHoursTable.organizationId, orgId), eq(eidbiDirectHoursTable.therapistId, therapistId), gte(eidbiDirectHoursTable.periodEnd, periodStart), lte(eidbiDirectHoursTable.periodStart, periodEnd)))
      .orderBy(desc(eidbiDirectHoursTable.periodStart)),
    db.select().from(eidbiSupervisionLogsTable)
      .where(and(eq(eidbiSupervisionLogsTable.organizationId, orgId), eq(eidbiSupervisionLogsTable.superviseeId, therapistId), gte(eidbiSupervisionLogsTable.supervisionDate, periodStart), lte(eidbiSupervisionLogsTable.supervisionDate, periodEnd)))
      .orderBy(desc(eidbiSupervisionLogsTable.supervisionDate)),
    db.select({
      id: sessionNotesTable.id,
      sessionDate: sessionNotesTable.sessionDate,
      learnerId: clientsTable.id,
      learnerName: clientsTable.name,
      durationMinutes: sessionNotesTable.durationMinutes,
      billingCodes: sessionNotesTable.billingCodes,
      status: sessionNotesTable.status,
    }).from(sessionNotesTable)
      .innerJoin(clientsTable, and(eq(clientsTable.id, sessionNotesTable.clientId), eq(clientsTable.organizationId, orgId)))
      .where(and(
        eq(sessionNotesTable.organizationId, orgId),
        eq(sessionNotesTable.therapistId, therapistId),
        gte(sessionNotesTable.sessionDate, periodStart),
        lte(sessionNotesTable.sessionDate, periodEnd),
      ))
      .orderBy(desc(sessionNotesTable.sessionDate)),
  ]);
  // The direct-service sessions behind the note-derived hours.
  const directSessions = noteRows
    .filter((note) => isDirectServiceNote(note))
    .map(({ billingCodes: _codes, status, ...note }) => ({
      ...note,
      submitted: status === "submitted" || status == null,
    }));
  res.json({ directHours, supervisionLogs, directSessions, periodStart, periodEnd });
});

/* ─── POST /api/eidbi/direct-hours ─── */
router.post("/eidbi/direct-hours", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const { therapistId, periodStart, periodEnd, directHours, notes } = req.body as {
    therapistId: string; periodStart: string; periodEnd: string; directHours: number; notes?: string;
  };
  if (!therapistId || !periodStart || !periodEnd || directHours == null) {
    res.status(400).json({ error: "therapistId, periodStart, periodEnd, and directHours are required" });
    return;
  }
  if (!(await isActiveOrgMember(therapistId, req.tenant!.organization.id))) {
    res.status(400).json({ error: "therapistId is not an active member of this organization" });
    return;
  }
  const [row] = await db.insert(eidbiDirectHoursTable).values({
    organizationId: req.tenant!.organization.id,
    therapistId,
    loggedById: req.dbUser.id,
    periodStart,
    periodEnd,
    directHours: String(directHours),
    notes: notes ?? null,
  }).returning();
  res.status(201).json({ directHours: row });
});

/* ─── PATCH /api/eidbi/direct-hours/:id ─── */
router.patch("/eidbi/direct-hours/:id", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const id = parseInt(req.params.id as string);
  const { directHours, periodStart, periodEnd, notes } = req.body as Partial<{ directHours: number; periodStart: string; periodEnd: string; notes: string; }>;
  const updates: Record<string, unknown> = {};
  if (directHours != null) updates.directHours = String(directHours);
  if (periodStart)         updates.periodStart  = periodStart;
  if (periodEnd)           updates.periodEnd    = periodEnd;
  if (notes !== undefined) updates.notes        = notes;
  const [row] = await db.update(eidbiDirectHoursTable).set(updates)
    .where(and(eq(eidbiDirectHoursTable.id, id), eq(eidbiDirectHoursTable.organizationId, req.tenant!.organization.id)))
    .returning();
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  res.json({ directHours: row });
});

/* ─── DELETE /api/eidbi/direct-hours/:id ─── */
router.delete("/eidbi/direct-hours/:id", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  await db.delete(eidbiDirectHoursTable)
    .where(and(eq(eidbiDirectHoursTable.id, parseInt(req.params.id as string)), eq(eidbiDirectHoursTable.organizationId, req.tenant!.organization.id)));
  res.status(204).send();
});

/* ─── POST /api/eidbi/supervision ─── */
router.post("/eidbi/supervision", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const { superviseeId, supervisionDate, durationMinutes, supervisionType, notes } = req.body as {
    superviseeId: string; supervisionDate: string; durationMinutes: number; supervisionType?: string; notes?: string;
  };
  if (!superviseeId || !supervisionDate || !durationMinutes) {
    res.status(400).json({ error: "superviseeId, supervisionDate, and durationMinutes are required" });
    return;
  }
  if (!(await isActiveOrgMember(superviseeId, req.tenant!.organization.id))) {
    res.status(400).json({ error: "superviseeId is not an active member of this organization" });
    return;
  }
  const [row] = await db.insert(eidbiSupervisionLogsTable).values({
    organizationId: req.tenant!.organization.id,
    supervisorId: req.dbUser.id,
    superviseeId,
    supervisionDate,
    durationMinutes,
    supervisionType: supervisionType ?? "individual",
    notes: notes ?? null,
  }).returning();
  res.status(201).json({ supervisionLog: row });
});

/* ─── PATCH /api/eidbi/supervision/:id ─── */
router.patch("/eidbi/supervision/:id", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const id = parseInt(req.params.id as string);
  const { supervisionDate, durationMinutes, supervisionType, notes } = req.body as Partial<{ supervisionDate: string; durationMinutes: number; supervisionType: string; notes: string; }>;
  const updates: Record<string, unknown> = {};
  if (supervisionDate)         updates.supervisionDate  = supervisionDate;
  if (durationMinutes != null) updates.durationMinutes = durationMinutes;
  if (supervisionType)         updates.supervisionType  = supervisionType;
  if (notes !== undefined)     updates.notes            = notes;
  const [row] = await db.update(eidbiSupervisionLogsTable).set(updates)
    .where(and(eq(eidbiSupervisionLogsTable.id, id), eq(eidbiSupervisionLogsTable.organizationId, req.tenant!.organization.id)))
    .returning();
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  res.json({ supervisionLog: row });
});

/* ─── DELETE /api/eidbi/supervision/:id ─── */
router.delete("/eidbi/supervision/:id", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  await db.delete(eidbiSupervisionLogsTable)
    .where(and(eq(eidbiSupervisionLogsTable.id, parseInt(req.params.id as string)), eq(eidbiSupervisionLogsTable.organizationId, req.tenant!.organization.id)));
  res.status(204).send();
});

export default router;
