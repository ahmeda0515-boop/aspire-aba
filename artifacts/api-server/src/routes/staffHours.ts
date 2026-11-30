import { Router, type IRouter } from "express";
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import {
  appointmentParticipantsTable,
  appointmentsTable,
  db,
  eidbiSupervisionLogsTable,
  organizationMembershipsTable,
  sessionNotesTable,
  usersTable,
} from "@workspace/db";
import { requireOrgAdmin } from "../lib/rbac";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";
import { buildStaffHours, localDate } from "../lib/staffHours";

const router: IRouter = Router();
// Pay data: organization administrators only.
router.use("/reports/staff-hours", requireAuth, requireTenant, requireOrgAdmin);

/** Long enough for a semi-monthly or monthly pay period, plus slack. */
export const MAX_STAFF_HOURS_DAYS = 62;

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

function shiftDays(date: string, days: number): Date {
  const shifted = new Date(`${date}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted;
}

function displayName(user: { firstName: string | null; lastName: string | null; email: string | null; id: string }): string {
  return [user.firstName, user.lastName].filter(Boolean).join(" ").trim() || user.email?.trim() || user.id;
}

router.get("/reports/staff-hours", async (req, res): Promise<void> => {
  const { dateFrom, dateTo } = req.query as Record<string, unknown>;
  if (!isCalendarDate(dateFrom) || !isCalendarDate(dateTo)) {
    res.status(400).json({ error: "dateFrom and dateTo are required YYYY-MM-DD dates" });
    return;
  }
  if (dateFrom > dateTo) {
    res.status(400).json({ error: "dateFrom must be on or before dateTo" });
    return;
  }
  const days = (shiftDays(dateTo, 0).getTime() - shiftDays(dateFrom, 0).getTime()) / 86_400_000 + 1;
  if (days > MAX_STAFF_HOURS_DAYS) {
    res.status(400).json({ error: `The date range can be at most ${MAX_STAFF_HOURS_DAYS} days` });
    return;
  }

  const orgId = req.tenant!.organization.id;
  const [members, notes, appointmentRows, supervision] = await Promise.all([
    db.select({
      id: usersTable.id,
      firstName: usersTable.firstName,
      lastName: usersTable.lastName,
      email: usersTable.email,
      role: organizationMembershipsTable.role,
      status: organizationMembershipsTable.status,
    }).from(organizationMembershipsTable)
      .innerJoin(usersTable, eq(usersTable.id, organizationMembershipsTable.userId))
      .where(eq(organizationMembershipsTable.organizationId, orgId)),
    db.select({
      id: sessionNotesTable.id,
      therapistId: sessionNotesTable.therapistId,
      sessionDate: sessionNotesTable.sessionDate,
      durationMinutes: sessionNotesTable.durationMinutes,
      billingCodes: sessionNotesTable.billingCodes,
      status: sessionNotesTable.status,
    }).from(sessionNotesTable)
      .where(and(
        eq(sessionNotesTable.organizationId, orgId),
        gte(sessionNotesTable.sessionDate, dateFrom),
        lte(sessionNotesTable.sessionDate, dateTo),
      )),
    // Widen by a day each side, then keep appointments whose local start date
    // (in their own timezone) falls inside the period.
    db.select({
      id: appointmentsTable.id,
      startsAt: appointmentsTable.startsAt,
      endsAt: appointmentsTable.endsAt,
      timezone: appointmentsTable.timezone,
      serviceType: appointmentsTable.serviceType,
      learnerId: appointmentsTable.learnerId,
      status: appointmentsTable.status,
    }).from(appointmentsTable)
      .where(and(
        eq(appointmentsTable.organizationId, orgId),
        gte(appointmentsTable.startsAt, shiftDays(dateFrom, -1)),
        lte(appointmentsTable.startsAt, shiftDays(dateTo, 2)),
      )),
    db.select({
      supervisorId: eidbiSupervisionLogsTable.supervisorId,
      superviseeId: eidbiSupervisionLogsTable.superviseeId,
      durationMinutes: eidbiSupervisionLogsTable.durationMinutes,
    }).from(eidbiSupervisionLogsTable)
      .where(and(
        eq(eidbiSupervisionLogsTable.organizationId, orgId),
        gte(eidbiSupervisionLogsTable.supervisionDate, dateFrom),
        lte(eidbiSupervisionLogsTable.supervisionDate, dateTo),
      )),
  ]);

  const inPeriod = appointmentRows
    .map((row) => ({ ...row, localDate: localDate(new Date(row.startsAt), row.timezone) }))
    .filter((row) => row.localDate >= dateFrom && row.localDate <= dateTo);
  const appointmentIds = inPeriod.map((row) => row.id);

  const [participants, linkedNotes] = appointmentIds.length === 0
    ? [[], []]
    : await Promise.all([
      db.select({ appointmentId: appointmentParticipantsTable.appointmentId, userId: appointmentParticipantsTable.userId })
        .from(appointmentParticipantsTable)
        .where(inArray(appointmentParticipantsTable.appointmentId, appointmentIds)),
      db.select({ appointmentId: sessionNotesTable.appointmentId, therapistId: sessionNotesTable.therapistId })
        .from(sessionNotesTable)
        .where(and(eq(sessionNotesTable.organizationId, orgId), inArray(sessionNotesTable.appointmentId, appointmentIds))),
    ]);

  const group = (rows: { appointmentId: number | null }[], pick: (row: any) => string) => {
    const map = new Map<number, string[]>();
    for (const row of rows) {
      if (row.appointmentId == null) continue;
      map.set(row.appointmentId, [...(map.get(row.appointmentId) ?? []), pick(row)]);
    }
    return map;
  };
  const participantsByAppointment = group(participants, (row) => row.userId);
  const notedByAppointment = group(linkedNotes, (row) => row.therapistId);

  const staff = buildStaffHours(
    members.map((member) => ({
      id: member.id,
      name: displayName(member),
      email: member.email,
      role: member.role,
      active: member.status === "active",
    })),
    notes,
    inPeriod.map((row) => ({
      id: row.id,
      localDate: row.localDate,
      minutes: Math.max(0, Math.round((new Date(row.endsAt).getTime() - new Date(row.startsAt).getTime()) / 60_000)),
      serviceType: row.serviceType,
      learnerId: row.learnerId,
      status: row.status,
      participantIds: participantsByAppointment.get(row.id) ?? [],
      notedByIds: notedByAppointment.get(row.id) ?? [],
    })),
    supervision,
  );

  res.json({
    dateFrom,
    dateTo,
    staff,
    totals: {
      payableMinutes: staff.reduce((sum, row) => sum + row.payableMinutes, 0),
      draftNoteMinutes: staff.reduce((sum, row) => sum + row.draftNoteMinutes, 0),
      undocumentedAppointmentMinutes: staff.reduce((sum, row) => sum + row.undocumentedAppointmentMinutes, 0),
      overtimeStaff: staff.filter((row) => row.weeks.some((week) => week.overtime)).length,
    },
  });
});

export default router;
