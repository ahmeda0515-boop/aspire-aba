import { parseBillingCodes } from "./authorizationUtilization";

/**
 * Staff hours for payroll.
 *
 * Payable time is counted once:
 *  - documented sessions: the staff member's submitted (or legacy) session
 *    notes, by duration;
 *  - meetings: scheduled, non-cancelled appointments they attend that are
 *    team meetings or have no learner (these never get a session note).
 *
 * Reported but not added to the total, because paying them would either pay
 * for undocumented service or count the same hour twice:
 *  - client appointments they attended with no session note of theirs linked;
 *  - draft session notes;
 *  - supervision given and received (usually overlaps a session).
 *
 * Weeks start on Monday. A week over 40 payable hours is flagged for
 * overtime review; the clinic's payroll workweek may differ.
 */

export const OVERTIME_WEEKLY_MINUTES = 40 * 60;

export type StaffMember = {
  id: string;
  name: string;
  email: string | null;
  role: string;
  active: boolean;
};

export type StaffNote = {
  id: number;
  therapistId: string;
  sessionDate: string;
  durationMinutes: number | null;
  billingCodes: string | null;
  status: string | null;
};

export type StaffAppointment = {
  id: number;
  /** Local calendar date of the start, in the appointment's own timezone. */
  localDate: string;
  minutes: number;
  serviceType: string;
  learnerId: number | null;
  status: string;
  participantIds: string[];
  /** Staff who wrote a session note linked to this appointment. */
  notedByIds: string[];
};

export type StaffSupervision = {
  supervisorId: string;
  superviseeId: string;
  durationMinutes: number;
};

export type StaffHoursRow = {
  staffId: string;
  name: string;
  email: string | null;
  role: string;
  sessionMinutes: number;
  sessionCount: number;
  minutesByCode: { code: string; minutes: number }[];
  meetingMinutes: number;
  payableMinutes: number;
  draftNoteMinutes: number;
  undocumentedAppointmentMinutes: number;
  undocumentedAppointmentCount: number;
  missingDurationNoteCount: number;
  supervisionGivenMinutes: number;
  supervisionReceivedMinutes: number;
  weeks: { weekStart: string; payableMinutes: number; overtime: boolean }[];
};

export function weekStart(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  const offset = (day.getUTCDay() + 6) % 7; // Monday = 0
  day.setUTCDate(day.getUTCDate() - offset);
  return day.toISOString().slice(0, 10);
}

/** YYYY-MM-DD of an instant in an IANA timezone. */
export function localDate(instant: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
  } catch {
    return instant.toISOString().slice(0, 10);
  }
}

const MEETING_SERVICE_TYPES = new Set(["team_meeting"]);

function isMeeting(appointment: StaffAppointment): boolean {
  return MEETING_SERVICE_TYPES.has(appointment.serviceType) || appointment.learnerId == null;
}

type Accumulator = Omit<StaffHoursRow, "staffId" | "name" | "email" | "role" | "minutesByCode" | "weeks" | "payableMinutes"> & {
  byCode: Map<string, number>;
  byWeek: Map<string, number>;
};

function emptyAccumulator(): Accumulator {
  return {
    sessionMinutes: 0, sessionCount: 0, meetingMinutes: 0, draftNoteMinutes: 0,
    undocumentedAppointmentMinutes: 0, undocumentedAppointmentCount: 0, missingDurationNoteCount: 0,
    supervisionGivenMinutes: 0, supervisionReceivedMinutes: 0,
    byCode: new Map(), byWeek: new Map(),
  };
}

export function buildStaffHours(
  members: StaffMember[],
  notes: StaffNote[],
  appointments: StaffAppointment[],
  supervision: StaffSupervision[],
): StaffHoursRow[] {
  const byStaff = new Map<string, Accumulator>();
  const get = (id: string) => {
    let entry = byStaff.get(id);
    if (!entry) { entry = emptyAccumulator(); byStaff.set(id, entry); }
    return entry;
  };

  for (const note of notes) {
    const entry = get(note.therapistId);
    const minutes = note.durationMinutes != null && note.durationMinutes > 0 ? note.durationMinutes : null;
    const submitted = note.status === "submitted" || note.status == null;
    if (minutes == null) {
      if (submitted) entry.missingDurationNoteCount += 1;
      continue;
    }
    if (!submitted) { entry.draftNoteMinutes += minutes; continue; }
    entry.sessionMinutes += minutes;
    entry.sessionCount += 1;
    const codes = [...new Set(parseBillingCodes(note.billingCodes).map((code) => code.trim()).filter(Boolean))];
    const codeKey = codes.length === 0 ? "No code" : codes.join(" + ");
    entry.byCode.set(codeKey, (entry.byCode.get(codeKey) ?? 0) + minutes);
    const week = weekStart(note.sessionDate);
    entry.byWeek.set(week, (entry.byWeek.get(week) ?? 0) + minutes);
  }

  for (const appointment of appointments) {
    if (appointment.status === "cancelled" || !(appointment.minutes > 0)) continue;
    for (const staffId of new Set(appointment.participantIds)) {
      const entry = get(staffId);
      if (isMeeting(appointment)) {
        entry.meetingMinutes += appointment.minutes;
        const week = weekStart(appointment.localDate);
        entry.byWeek.set(week, (entry.byWeek.get(week) ?? 0) + appointment.minutes);
      } else if (!appointment.notedByIds.includes(staffId)) {
        entry.undocumentedAppointmentMinutes += appointment.minutes;
        entry.undocumentedAppointmentCount += 1;
      }
    }
  }

  for (const log of supervision) {
    if (!(log.durationMinutes > 0)) continue;
    get(log.supervisorId).supervisionGivenMinutes += log.durationMinutes;
    get(log.superviseeId).supervisionReceivedMinutes += log.durationMinutes;
  }

  const memberById = new Map(members.map((member) => [member.id, member]));
  return members
    .filter((member) => member.active || byStaff.has(member.id))
    .concat([...byStaff.keys()]
      .filter((id) => !memberById.has(id))
      .map((id) => ({ id, name: id, email: null, role: "former", active: false })))
    .map((member) => {
      const entry = byStaff.get(member.id) ?? emptyAccumulator();
      return {
        staffId: member.id,
        name: member.name,
        email: member.email,
        role: member.role,
        sessionMinutes: entry.sessionMinutes,
        sessionCount: entry.sessionCount,
        minutesByCode: [...entry.byCode]
          .map(([code, minutes]) => ({ code, minutes }))
          .sort((a, b) => a.code.localeCompare(b.code)),
        meetingMinutes: entry.meetingMinutes,
        payableMinutes: entry.sessionMinutes + entry.meetingMinutes,
        draftNoteMinutes: entry.draftNoteMinutes,
        undocumentedAppointmentMinutes: entry.undocumentedAppointmentMinutes,
        undocumentedAppointmentCount: entry.undocumentedAppointmentCount,
        missingDurationNoteCount: entry.missingDurationNoteCount,
        supervisionGivenMinutes: entry.supervisionGivenMinutes,
        supervisionReceivedMinutes: entry.supervisionReceivedMinutes,
        weeks: [...entry.byWeek]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([week, minutes]) => ({ weekStart: week, payableMinutes: minutes, overtime: minutes > OVERTIME_WEEKLY_MINUTES })),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
