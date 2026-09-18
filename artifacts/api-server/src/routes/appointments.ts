import { randomUUID } from "node:crypto";
import { Router, type IRouter } from "express";
import {
  and,
  asc,
  eq,
  gt,
  inArray,
  lt,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import {
  appointmentParticipantsTable,
  appointmentServiceTypes,
  appointmentsTable,
  clientsTable,
  db,
  learnerAssignmentsTable,
  organizationMembershipsTable,
  usersTable,
} from "@workspace/db";
import { canAccessLearner, isPrivileged, requireTenantBcbaOrAdmin } from "../lib/rbac";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";
import { cancelPendingAppointmentReminders } from "../lib/appointmentReminderDelivery";

const router: IRouter = Router();
router.use(requireAuth, requireTenant);

const ISO_INSTANT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DURATION_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_OCCURRENCES = 52;
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
type Weekday = typeof WEEKDAYS[number];

function validInstant(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_INSTANT.test(value) || !Number.isFinite(Date.parse(value))) {
    return false;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(value);
  if (!match) return false;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const calendarDay = new Date(Date.UTC(year, month - 1, day));
  return month >= 1 && month <= 12 &&
    day >= 1 &&
    calendarDay.getUTCFullYear() === year &&
    calendarDay.getUTCMonth() === month - 1 &&
    calendarDay.getUTCDate() === day &&
    Number(hourText) <= 23 &&
    Number(minuteText) <= 59 &&
    Number(secondText) <= 59;
}

function validTimezone(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 100) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function validCalendarDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
}

type WallClock = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function wallClockParts(instant: Date, timezone: string): WallClock {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(instant).map((part) => [part.type, part.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

function wallClockValue(parts: WallClock): number {
  return Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
}

function localWeekday(instant: Date, timezone: string): Weekday {
  const parts = wallClockParts(instant, timezone);
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay() as Weekday;
}

function sameWallClock(left: WallClock, right: WallClock): boolean {
  return wallClockValue(left) === wallClockValue(right);
}

/**
 * Resolve one local wall-clock value to an instant. DST gaps and duplicated
 * fall-back times are rejected instead of silently moving an appointment.
 */
export function resolveZonedWallClock(parts: WallClock, timezone: string): Date | null {
  const desired = wallClockValue(parts);
  const offsets = new Set<number>();
  for (const hours of [-36, -24, -12, 0, 12, 24, 36]) {
    const sample = new Date(desired + hours * 60 * 60 * 1000);
    offsets.add(wallClockValue(wallClockParts(sample, timezone)) - sample.getTime());
  }
  const matches = [...offsets]
    .map((offset) => new Date(desired - offset))
    .filter((candidate) => sameWallClock(wallClockParts(candidate, timezone), parts))
    .filter((candidate, index, values) =>
      values.findIndex((value) => value.getTime() === candidate.getTime()) === index);
  return matches.length === 1 ? matches[0] : null;
}

function validParticipantIds(value: unknown): value is string[] {
  return Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= 100 &&
    value.every((id) => typeof id === "string" && id.length > 0 && id.length <= 255) &&
    new Set(value).size === value.length;
}

function validRecurrenceWeekdays(value: unknown): value is number[] {
  return Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= WEEKDAYS.length &&
    value.every((weekday) => typeof weekday === "number" &&
      Number.isInteger(weekday) && WEEKDAYS.includes(weekday as Weekday)) &&
    new Set(value).size === value.length;
}

type ParseResult<T> =
  | { success: true; data: T }
  | { success: false; error: { issues: Array<{ message: string }> } };

function invalid(message: string): ParseResult<never> {
  return { success: false, error: { issues: [{ message }] } };
}

type CreateAppointmentBody = {
  learnerId: number;
  serviceType: typeof appointmentServiceTypes[number];
  title: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  location?: string | null;
  notes?: string | null;
  participantIds: string[];
  recurrence: "none" | "weekly";
  recurrenceUntil?: string;
  recurrenceWeekdays?: number[];
};

type UpdateAppointmentBody = Partial<Pick<CreateAppointmentBody,
  "learnerId" | "serviceType" | "title" | "startsAt" | "endsAt" | "timezone" | "location" | "notes" | "participantIds">> & {
  status?: "scheduled" | "completed" | "cancelled";
  scope?: "occurrence" | "future" | "series";
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const createAppointmentBodySchema = {
  safeParse(value: unknown): ParseResult<CreateAppointmentBody> {
    if (!isRecord(value)) return invalid("Request body must be an object");
    const allowed = new Set([
      "learnerId", "serviceType", "title", "startsAt", "endsAt", "timezone", "location",
      "notes", "participantIds", "recurrence", "recurrenceUntil", "recurrenceWeekdays",
    ]);
    if (Object.keys(value).some((key) => !allowed.has(key))) return invalid("Unknown field");
    if (!Number.isInteger(value.learnerId) || Number(value.learnerId) <= 0) return invalid("learnerId must be a positive integer");
    if (!appointmentServiceTypes.includes(value.serviceType as typeof appointmentServiceTypes[number])) {
      return invalid("serviceType must be a supported ABA service type");
    }
    if (typeof value.title !== "string" || value.title.trim().length === 0 || value.title.trim().length > 200) return invalid("title is required and cannot exceed 200 characters");
    if (!validInstant(value.startsAt) || !validInstant(value.endsAt)) return invalid("startsAt and endsAt must be strict ISO timestamps with timezone offsets");
    if (!validTimezone(value.timezone)) return invalid("timezone must be a valid IANA timezone");
    if (value.location !== undefined && value.location !== null &&
        (typeof value.location !== "string" || value.location.trim().length > 500)) return invalid("location cannot exceed 500 characters");
    if (value.notes !== undefined && value.notes !== null &&
        (typeof value.notes !== "string" || value.notes.length > 10_000)) return invalid("notes cannot exceed 10000 characters");
    if (!validParticipantIds(value.participantIds)) return invalid("participantIds must contain 1 to 100 unique user ids");
    if (value.recurrence !== "none" && value.recurrence !== "weekly") return invalid("recurrence must be none or weekly");
    if (value.recurrenceUntil !== undefined &&
        (typeof value.recurrenceUntil !== "string" || !validCalendarDate(value.recurrenceUntil))) {
      return invalid("recurrenceUntil must be an ISO calendar date");
    }
    if (value.recurrenceWeekdays !== undefined && !validRecurrenceWeekdays(value.recurrenceWeekdays)) {
      return invalid("recurrenceWeekdays must contain 1 to 7 unique ISO weekdays (0-6)");
    }
    return {
      success: true,
      data: {
        learnerId: value.learnerId as number,
        serviceType: value.serviceType as typeof appointmentServiceTypes[number],
        title: (value.title as string).trim(),
        startsAt: value.startsAt as string,
        endsAt: value.endsAt as string,
        timezone: value.timezone as string,
        ...(value.location !== undefined ? { location: value.location === null ? null : (value.location as string).trim() } : {}),
        ...(value.notes !== undefined ? { notes: value.notes as string | null } : {}),
        participantIds: value.participantIds as string[],
        recurrence: value.recurrence,
        ...(value.recurrenceUntil !== undefined ? { recurrenceUntil: value.recurrenceUntil as string } : {}),
        ...(value.recurrenceWeekdays !== undefined ? { recurrenceWeekdays: value.recurrenceWeekdays as number[] } : {}),
      },
    };
  },
};

export const updateAppointmentBodySchema = {
  safeParse(value: unknown): ParseResult<UpdateAppointmentBody> {
    if (!isRecord(value) || Object.keys(value).length === 0) return invalid("at least one field is required");
    const allowed = new Set([
      "learnerId", "serviceType", "title", "startsAt", "endsAt", "timezone", "location",
      "notes", "status", "participantIds", "scope",
    ]);
    if (Object.keys(value).some((key) => !allowed.has(key))) return invalid("Unknown field");
    if (value.learnerId !== undefined && (!Number.isInteger(value.learnerId) || Number(value.learnerId) <= 0)) return invalid("learnerId must be a positive integer");
    if (value.serviceType !== undefined &&
        !appointmentServiceTypes.includes(value.serviceType as typeof appointmentServiceTypes[number])) {
      return invalid("serviceType must be a supported ABA service type");
    }
    if (value.title !== undefined && (typeof value.title !== "string" || value.title.trim().length === 0 || value.title.trim().length > 200)) return invalid("title cannot be blank or exceed 200 characters");
    if (value.startsAt !== undefined && !validInstant(value.startsAt)) return invalid("startsAt must be a strict ISO timestamp with a timezone offset");
    if (value.endsAt !== undefined && !validInstant(value.endsAt)) return invalid("endsAt must be a strict ISO timestamp with a timezone offset");
    if (value.timezone !== undefined && !validTimezone(value.timezone)) return invalid("timezone must be a valid IANA timezone");
    if (value.location !== undefined && value.location !== null &&
        (typeof value.location !== "string" || value.location.trim().length > 500)) return invalid("location cannot exceed 500 characters");
    if (value.notes !== undefined && value.notes !== null &&
        (typeof value.notes !== "string" || value.notes.length > 10_000)) return invalid("notes cannot exceed 10000 characters");
    if (value.status !== undefined && value.status !== "scheduled" && value.status !== "completed" && value.status !== "cancelled") return invalid("status is invalid");
    if (value.scope !== undefined && value.scope !== "occurrence" && value.scope !== "future" && value.scope !== "series") return invalid("scope is invalid");
    if (value.participantIds !== undefined && !validParticipantIds(value.participantIds)) return invalid("participantIds must contain 1 to 100 unique user ids");
    return {
      success: true,
      data: {
        ...(value.learnerId !== undefined ? { learnerId: value.learnerId as number } : {}),
        ...(value.serviceType !== undefined ? { serviceType: value.serviceType as typeof appointmentServiceTypes[number] } : {}),
        ...(value.title !== undefined ? { title: (value.title as string).trim() } : {}),
        ...(value.startsAt !== undefined ? { startsAt: value.startsAt as string } : {}),
        ...(value.endsAt !== undefined ? { endsAt: value.endsAt as string } : {}),
        ...(value.timezone !== undefined ? { timezone: value.timezone as string } : {}),
        ...(value.location !== undefined ? { location: value.location === null ? null : (value.location as string).trim() } : {}),
        ...(value.notes !== undefined ? { notes: value.notes as string | null } : {}),
        ...(value.status !== undefined ? { status: value.status as UpdateAppointmentBody["status"] } : {}),
        ...(value.participantIds !== undefined ? { participantIds: value.participantIds as string[] } : {}),
        ...(value.scope !== undefined ? { scope: value.scope as UpdateAppointmentBody["scope"] } : {}),
      },
    };
  },
};

type Slot = { startsAt: Date; endsAt: Date };
type Conflict = {
  kind: "learner" | "participant";
  id: number | string;
  name: string;
  appointmentId: number;
  startsAt: Date;
  endsAt: Date;
};

function timeError(startsAt: Date, endsAt: Date): string | null {
  const duration = endsAt.getTime() - startsAt.getTime();
  if (duration <= 0) return "endsAt must be after startsAt";
  if (duration > MAX_DURATION_MS) return "Appointment duration cannot exceed 24 hours";
  return null;
}

export function buildWeeklySlots(
  startsAt: Date,
  endsAt: Date,
  timezone: string,
  recurrenceUntil: string,
  recurrenceWeekdays?: number[],
): { slots: Slot[] } | { error: string } {
  const localStart = wallClockParts(startsAt, timezone);
  const localEnd = wallClockParts(endsAt, timezone);
  const startDay = Date.UTC(localStart.year, localStart.month - 1, localStart.day);
  const endDay = Date.UTC(localEnd.year, localEnd.month - 1, localEnd.day);
  const localEndDayOffset = Math.round((endDay - startDay) / (24 * 60 * 60 * 1000));
  const untilDay = Date.parse(`${recurrenceUntil}T00:00:00Z`);
  if (untilDay < startDay) {
    return { error: "recurrenceUntil must not be before startsAt" };
  }
  const selectedWeekdays = recurrenceWeekdays ?? [
    localWeekday(startsAt, timezone),
  ];
  if (!validRecurrenceWeekdays(selectedWeekdays)) {
    return { error: "recurrenceWeekdays must contain 1 to 7 unique ISO weekdays (0-6)" };
  }

  const slots: Slot[] = [];
  // Iterate local calendar dates rather than adding elapsed weeks. This keeps
  // each selected weekday's wall-clock time stable when the timezone changes
  // its UTC offset for daylight saving time.
  for (let occurrenceDay = startDay; occurrenceDay <= untilDay; occurrenceDay += DAY_MS) {
    const occurrenceStartDate = new Date(occurrenceDay);
    if (!selectedWeekdays.includes(occurrenceStartDate.getUTCDay())) continue;
    if (slots.length >= MAX_OCCURRENCES) {
      return { error: "Weekly recurrence cannot exceed 52 occurrences" };
    }
    const occurrenceEndDate = new Date(
      occurrenceDay + localEndDayOffset * 24 * 60 * 60 * 1000,
    );
    const occurrenceStart = resolveZonedWallClock({
      year: occurrenceStartDate.getUTCFullYear(),
      month: occurrenceStartDate.getUTCMonth() + 1,
      day: occurrenceStartDate.getUTCDate(),
      hour: localStart.hour,
      minute: localStart.minute,
      second: localStart.second,
    }, timezone);
    const occurrenceEnd = resolveZonedWallClock({
      year: occurrenceEndDate.getUTCFullYear(),
      month: occurrenceEndDate.getUTCMonth() + 1,
      day: occurrenceEndDate.getUTCDate(),
      hour: localEnd.hour,
      minute: localEnd.minute,
      second: localEnd.second,
    }, timezone);
    if (!occurrenceStart || !occurrenceEnd) {
      return {
        error: "A weekly occurrence falls in an ambiguous or nonexistent local time",
      };
    }
    const invalidOccurrence = timeError(occurrenceStart, occurrenceEnd);
    if (invalidOccurrence) return { error: invalidOccurrence };
    slots.push({ startsAt: occurrenceStart, endsAt: occurrenceEnd });
  }
  if (slots.length === 0) {
    return { error: "recurrenceWeekdays does not produce an occurrence before recurrenceUntil" };
  }
  return { slots };
}

function displayName(user: {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
}): string {
  return [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email || user.id;
}

export function parseAppointmentRange(req: { query: Record<string, unknown> }):
  {
    from: Date;
    to: Date;
    learnerId?: number;
    serviceTypes?: Array<typeof appointmentServiceTypes[number]>;
  } | { error: string } {
  const fromValue = req.query.from;
  const toValue = req.query.to;
  if (!validInstant(fromValue) || !validInstant(toValue)) {
    return { error: "from and to must be strict ISO timestamps with timezone offsets" };
  }
  const from = new Date(fromValue);
  const to = new Date(toValue);
  if (from >= to) return { error: "to must be after from" };
  let learnerId: number | undefined;
  if (req.query.learnerId !== undefined) {
    if (typeof req.query.learnerId !== "string" || !/^[1-9]\d*$/.test(req.query.learnerId)) {
      return { error: "learnerId must be a positive integer" };
    }
    learnerId = Number(req.query.learnerId);
  }
  let serviceTypes: Array<typeof appointmentServiceTypes[number]> | undefined;
  if (req.query.serviceTypes !== undefined) {
    if (typeof req.query.serviceTypes !== "string") {
      return { error: "serviceTypes must be a comma-separated list" };
    }
    const values = [...new Set(req.query.serviceTypes.split(",").filter(Boolean))];
    if (values.length === 0 ||
        values.some((value) => !appointmentServiceTypes.includes(
          value as typeof appointmentServiceTypes[number],
        ))) {
      return { error: "serviceTypes must contain supported ABA service types" };
    }
    serviceTypes = values as Array<typeof appointmentServiceTypes[number]>;
  }
  return { from, to, ...(learnerId ? { learnerId } : {}), ...(serviceTypes ? { serviceTypes } : {}) };
}

async function activeParticipants(executor: any, organizationId: number, ids: string[]) {
  if (ids.length === 0) return [];
  return executor.select({
    id: usersTable.id,
    email: usersTable.email,
    firstName: usersTable.firstName,
    lastName: usersTable.lastName,
  }).from(organizationMembershipsTable)
    .innerJoin(usersTable, eq(usersTable.id, organizationMembershipsTable.userId))
    .where(and(
      eq(organizationMembershipsTable.organizationId, organizationId),
      eq(organizationMembershipsTable.status, "active"),
      inArray(organizationMembershipsTable.userId, ids),
    ));
}

async function lockResources(
  tx: any,
  organizationId: number,
  learnerIds: number[],
  userIds: string[],
  appointmentId?: number,
  additionalResources: string[] = [],
) {
  const resources = [
    ...new Set([
      ...learnerIds.map((id) => `learner:${id}`),
      ...userIds.map((id) => `participant:${id}`),
      ...(appointmentId ? [`appointment:${appointmentId}`] : []),
      ...additionalResources,
    ]),
  ].sort();
  for (const resource of resources) {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(${organizationId}, hashtext(${resource}))`,
    );
  }
}

async function findConflicts(
  tx: any,
  organizationId: number,
  learnerId: number,
  participants: Array<{ id: string; email: string | null; firstName: string | null; lastName: string | null }>,
  slots: Slot[],
  excludeAppointmentIds: number[] = [],
): Promise<Conflict[]> {
  const conflicts: Conflict[] = [];
  for (const slot of slots) {
    const exclusion = excludeAppointmentIds.length === 0
      ? undefined
      : notInArray(appointmentsTable.id, excludeAppointmentIds);
    const learnerRows = await tx.select({
      appointmentId: appointmentsTable.id,
      startsAt: appointmentsTable.startsAt,
      endsAt: appointmentsTable.endsAt,
      learnerName: clientsTable.name,
    }).from(appointmentsTable)
      .innerJoin(clientsTable, eq(clientsTable.id, appointmentsTable.learnerId))
      .where(and(
        eq(appointmentsTable.organizationId, organizationId),
        eq(appointmentsTable.learnerId, learnerId),
        ne(appointmentsTable.status, "cancelled"),
        lt(appointmentsTable.startsAt, slot.endsAt),
        gt(appointmentsTable.endsAt, slot.startsAt),
        exclusion,
      ));
    conflicts.push(...learnerRows.map((row: any) => ({
      kind: "learner" as const,
      id: learnerId,
      name: row.learnerName,
      appointmentId: row.appointmentId,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
    })));

    if (participants.length > 0) {
      const names = new Map(participants.map((user) => [user.id, displayName(user)]));
      const participantRows = await tx.select({
        userId: appointmentParticipantsTable.userId,
        appointmentId: appointmentsTable.id,
        startsAt: appointmentsTable.startsAt,
        endsAt: appointmentsTable.endsAt,
      }).from(appointmentParticipantsTable)
        .innerJoin(appointmentsTable, eq(appointmentsTable.id, appointmentParticipantsTable.appointmentId))
        .where(and(
          eq(appointmentsTable.organizationId, organizationId),
          inArray(appointmentParticipantsTable.userId, participants.map((user) => user.id)),
          ne(appointmentsTable.status, "cancelled"),
          lt(appointmentsTable.startsAt, slot.endsAt),
          gt(appointmentsTable.endsAt, slot.startsAt),
          exclusion,
        ));
      conflicts.push(...participantRows.map((row: any) => ({
        kind: "participant" as const,
        id: row.userId,
        name: names.get(row.userId) ?? row.userId,
        appointmentId: row.appointmentId,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
      })));
    }
  }
  const unique = new Map(conflicts.map((conflict) => [
    `${conflict.kind}:${conflict.id}:${conflict.appointmentId}`,
    conflict,
  ]));
  return [...unique.values()];
}

function addCalendarDays(parts: WallClock, days: number): WallClock {
  const date = new Date(Date.UTC(
    parts.year, parts.month - 1, parts.day + days, parts.hour, parts.minute, parts.second,
  ));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
  };
}

export function bulkSlots(
  appointments: Array<{ startsAt: Date; endsAt: Date; timezone: string }>,
  selected: { startsAt: Date; endsAt: Date; timezone: string },
  input: UpdateAppointmentBody,
): { slots: Slot[] } | { error: string } {
  if (input.startsAt === undefined && input.endsAt === undefined && input.timezone === undefined) {
    return {
      slots: appointments.map((appointment) => ({
        startsAt: appointment.startsAt,
        endsAt: appointment.endsAt,
      })),
    };
  }
  const timezone = input.timezone ?? selected.timezone;
  const selectedOldStart = wallClockParts(selected.startsAt, selected.timezone);
  const selectedOldEnd = wallClockParts(selected.endsAt, selected.timezone);
  const selectedNewStart = input.startsAt ? wallClockParts(new Date(input.startsAt), timezone) : null;
  const selectedNewEnd = input.endsAt ? wallClockParts(new Date(input.endsAt), timezone) : null;
  const startDayShift = selectedNewStart
    ? Math.round((
      Date.UTC(selectedNewStart.year, selectedNewStart.month - 1, selectedNewStart.day) -
      Date.UTC(selectedOldStart.year, selectedOldStart.month - 1, selectedOldStart.day)
    ) / (24 * 60 * 60 * 1000))
    : 0;
  const endDayShift = selectedNewEnd
    ? Math.round((
      Date.UTC(selectedNewEnd.year, selectedNewEnd.month - 1, selectedNewEnd.day) -
      Date.UTC(selectedOldEnd.year, selectedOldEnd.month - 1, selectedOldEnd.day)
    ) / (24 * 60 * 60 * 1000))
    : 0;

  const slots: Slot[] = [];
  for (const appointment of appointments) {
    const startsAt = selectedNewStart
      ? resolveZonedWallClock({
        ...addCalendarDays(wallClockParts(appointment.startsAt, appointment.timezone), startDayShift),
        hour: selectedNewStart.hour,
        minute: selectedNewStart.minute,
        second: selectedNewStart.second,
      }, timezone)
      : appointment.startsAt;
    const endsAt = selectedNewEnd
      ? resolveZonedWallClock({
        ...addCalendarDays(wallClockParts(appointment.endsAt, appointment.timezone), endDayShift),
        hour: selectedNewEnd.hour,
        minute: selectedNewEnd.minute,
        second: selectedNewEnd.second,
      }, timezone)
      : appointment.endsAt;
    if (!startsAt || !endsAt) {
      return { error: "A series occurrence falls in an ambiguous or nonexistent local time" };
    }
    const invalidTime = timeError(startsAt, endsAt);
    if (invalidTime) return { error: invalidTime };
    slots.push({ startsAt, endsAt });
  }
  return { slots };
}

async function richAppointments(ids: number[]) {
  if (ids.length === 0) return [];
  const rows = await db.select({
    appointment: appointmentsTable,
    learnerName: clientsTable.name,
  }).from(appointmentsTable)
    .innerJoin(clientsTable, eq(clientsTable.id, appointmentsTable.learnerId))
    .where(inArray(appointmentsTable.id, ids))
    .orderBy(asc(appointmentsTable.startsAt), asc(appointmentsTable.id));
  const people = await db.select({
    appointmentId: appointmentParticipantsTable.appointmentId,
    id: usersTable.id,
    email: usersTable.email,
    firstName: usersTable.firstName,
    lastName: usersTable.lastName,
    profileImageUrl: usersTable.profileImageUrl,
  }).from(appointmentParticipantsTable)
    .innerJoin(usersTable, eq(usersTable.id, appointmentParticipantsTable.userId))
    .where(inArray(appointmentParticipantsTable.appointmentId, ids))
    .orderBy(asc(usersTable.firstName), asc(usersTable.lastName), asc(usersTable.id));
  return rows.map(({ appointment, learnerName }) => ({
    ...appointment,
    learnerName,
    participants: people.filter((person) => person.appointmentId === appointment.id)
      .map(({ appointmentId: _appointmentId, ...person }) => ({
        ...person,
        displayName: displayName(person),
      })),
  }));
}

async function listAppointments(
  organizationId: number,
  userId: string,
  privileged: boolean,
  from: Date,
  to: Date,
  learnerId?: number,
  serviceTypes?: Array<typeof appointmentServiceTypes[number]>,
) {
  const visibility = privileged ? undefined : or(
    sql`exists (
      select 1 from ${appointmentParticipantsTable} ap
      where ap.appointment_id = ${appointmentsTable.id} and ap.user_id = ${userId}
    )`,
    sql`exists (
      select 1 from ${learnerAssignmentsTable} la
      where la.learner_id = ${appointmentsTable.learnerId} and la.therapist_id = ${userId}
    )`,
  );
  const rows = await db.select({ id: appointmentsTable.id }).from(appointmentsTable)
    .where(and(
      eq(appointmentsTable.organizationId, organizationId),
      lt(appointmentsTable.startsAt, to),
      gt(appointmentsTable.endsAt, from),
      learnerId === undefined ? undefined : eq(appointmentsTable.learnerId, learnerId),
      serviceTypes === undefined ? undefined : inArray(appointmentsTable.serviceType, serviceTypes),
      visibility,
    ));
  return richAppointments(rows.map((row) => row.id));
}

async function canReadLearnerAppointments(
  req: Parameters<typeof canAccessLearner>[0],
  learnerId: number,
): Promise<boolean> {
  if (await canAccessLearner(req, learnerId)) return true;
  if (!req.tenant || !req.dbUser) return false;
  const [participating] = await db.select({ id: appointmentsTable.id })
    .from(appointmentsTable)
    .innerJoin(
      appointmentParticipantsTable,
      eq(appointmentParticipantsTable.appointmentId, appointmentsTable.id),
    )
    .where(and(
      eq(appointmentsTable.organizationId, req.tenant.organization.id),
      eq(appointmentsTable.learnerId, learnerId),
      eq(appointmentParticipantsTable.userId, req.dbUser.id),
    ))
    .limit(1);
  return !!participating;
}

router.get("/appointments", async (req, res): Promise<void> => {
  const range = parseAppointmentRange(req as any);
  if ("error" in range) {
    res.status(400).json({ error: range.error });
    return;
  }
  if (range.learnerId !== undefined &&
      !(await canReadLearnerAppointments(req, range.learnerId))) {
    res.status(403).json({ error: "Access denied" });
    return;
  }
  const appointments = await listAppointments(
    req.tenant!.organization.id,
    req.dbUser.id,
    isPrivileged(req.tenant!.membership.role),
    range.from,
    range.to,
    range.learnerId,
    range.serviceTypes,
  );
  res.json({ appointments });
});

router.get("/learners/:learnerId/appointments", async (req, res): Promise<void> => {
  const learnerId = Number(req.params.learnerId);
  const range = parseAppointmentRange(req as any);
  if (!Number.isInteger(learnerId) || learnerId <= 0) {
    res.status(400).json({ error: "learnerId must be a positive integer" });
    return;
  }
  if ("error" in range) {
    res.status(400).json({ error: range.error });
    return;
  }
  if (!(await canReadLearnerAppointments(req, learnerId))) {
    res.status(403).json({ error: "Access denied" });
    return;
  }
  const appointments = await listAppointments(
    req.tenant!.organization.id,
    req.dbUser.id,
    isPrivileged(req.tenant!.membership.role),
    range.from,
    range.to,
    learnerId,
    range.serviceTypes,
  );
  res.json({ appointments });
});

router.post("/appointments", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const parsed = createAppointmentBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid appointment" });
    return;
  }
  const input = parsed.data;
  const startsAt = new Date(input.startsAt);
  const endsAt = new Date(input.endsAt);
  const persistedRecurrenceWeekdays = input.recurrence === "weekly"
    ? input.recurrenceWeekdays ?? [localWeekday(startsAt, input.timezone)]
    : [];
  const invalidTime = timeError(startsAt, endsAt);
  if (invalidTime) {
    res.status(400).json({ error: invalidTime });
    return;
  }
  if (input.recurrence === "weekly" && !input.recurrenceUntil) {
    res.status(400).json({ error: "recurrenceUntil is required for weekly recurrence" });
    return;
  }
  if (input.recurrence === "none" && input.recurrenceUntil !== undefined) {
    res.status(400).json({ error: "recurrenceUntil is only allowed for weekly recurrence" });
    return;
  }
  if (input.recurrence === "none" && input.recurrenceWeekdays !== undefined) {
    res.status(400).json({ error: "recurrenceWeekdays is only allowed for weekly recurrence" });
    return;
  }
  const slots: Slot[] = [];
  if (input.recurrence === "none") {
    slots.push({ startsAt, endsAt });
  } else {
    const weekly = buildWeeklySlots(
      startsAt,
      endsAt,
      input.timezone,
      input.recurrenceUntil!,
      input.recurrenceWeekdays,
    );
    if ("error" in weekly) {
      res.status(400).json({ error: weekly.error });
      return;
    }
    slots.push(...weekly.slots);
  }

  const organizationId = req.tenant!.organization.id;
  const result = await db.transaction(async (tx) => {
    const [learner] = await tx.select({ id: clientsTable.id }).from(clientsTable).where(and(
      eq(clientsTable.id, input.learnerId),
      eq(clientsTable.organizationId, organizationId),
    ));
    if (!learner) return { kind: "invalidLearner" as const };
    const participants = await activeParticipants(tx, organizationId, input.participantIds);
    if (participants.length !== input.participantIds.length) {
      return { kind: "invalidParticipants" as const };
    }
    await lockResources(tx, organizationId, [input.learnerId], input.participantIds);
    const conflicts = await findConflicts(
      tx, organizationId, input.learnerId, participants, slots,
    );
    if (conflicts.length > 0) return { kind: "conflicts" as const, conflicts };
    const recurrenceSeriesId = input.recurrence === "weekly" ? randomUUID() : null;
    const inserted = await tx.insert(appointmentsTable).values(slots.map((slot) => ({
      organizationId,
      learnerId: input.learnerId,
      serviceType: input.serviceType,
      title: input.title,
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
      timezone: input.timezone,
      location: input.location ?? null,
      notes: input.notes ?? null,
      status: "scheduled",
      recurrenceSeriesId,
       recurrenceWeekdays: persistedRecurrenceWeekdays,
      createdByUserId: req.dbUser.id,
    }))).returning({ id: appointmentsTable.id });
    if (input.participantIds.length > 0) {
      await tx.insert(appointmentParticipantsTable).values(inserted.flatMap((appointment) =>
        input.participantIds.map((userId) => ({ appointmentId: appointment.id, userId }))));
    }
    return { kind: "ok" as const, ids: inserted.map((row) => row.id) };
  });
  if (result.kind === "invalidLearner") {
    res.status(403).json({ error: "Access denied" });
    return;
  }
  if (result.kind === "invalidParticipants") {
    res.status(400).json({ error: "Every participant must be an active member of this organization" });
    return;
  }
  if (result.kind === "conflicts") {
    res.status(409).json({ error: "Appointment conflicts with an existing appointment", conflicts: result.conflicts });
    return;
  }
  res.status(201).json({ appointments: await richAppointments(result.ids) });
});

router.patch("/appointments/:id", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const appointmentId = Number(req.params.id);
  if (!Number.isInteger(appointmentId) || appointmentId <= 0) {
    res.status(400).json({ error: "Appointment id must be a positive integer" });
    return;
  }
  const parsed = updateAppointmentBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid appointment" });
    return;
  }
  const organizationId = req.tenant!.organization.id;
  const result = await db.transaction(async (tx) => {
    let [existing] = await tx.select().from(appointmentsTable).where(and(
      eq(appointmentsTable.id, appointmentId),
      eq(appointmentsTable.organizationId, organizationId),
    ));
    if (!existing) return { kind: "notFound" as const };
    const scope = parsed.data.scope ?? "occurrence";
    if (existing.recurrenceSeriesId) {
      await lockResources(
        tx, organizationId, [], [], undefined, [`series:${existing.recurrenceSeriesId}`],
      );
    }
    await lockResources(tx, organizationId, [], [], appointmentId);
    [existing] = await tx.select().from(appointmentsTable).where(and(
      eq(appointmentsTable.id, appointmentId),
      eq(appointmentsTable.organizationId, organizationId),
    ));
    if (!existing) return { kind: "notFound" as const };
    if (scope !== "occurrence" && !existing.recurrenceSeriesId) {
      return { kind: "notRecurring" as const };
    }
    if (scope !== "occurrence" && existing.status === "completed") {
      return { kind: "completedAnchor" as const };
    }
    if (scope !== "occurrence" && parsed.data.status === "completed") {
      return { kind: "bulkComplete" as const };
    }
    const affected = scope === "occurrence"
      ? [existing]
      : await tx.select().from(appointmentsTable).where(and(
        eq(appointmentsTable.organizationId, organizationId),
        eq(appointmentsTable.recurrenceSeriesId, existing.recurrenceSeriesId!),
        ne(appointmentsTable.status, "completed"),
        scope === "future" ? sql`${appointmentsTable.startsAt} >= ${existing.startsAt}` : undefined,
      )).orderBy(asc(appointmentsTable.startsAt), asc(appointmentsTable.id));
    const affectedIds = affected.map((appointment) => appointment.id);
    for (const id of affectedIds) {
      await lockResources(tx, organizationId, [], [], id);
    }
    const oldParticipantRows = await tx.select({
      appointmentId: appointmentParticipantsTable.appointmentId,
      userId: appointmentParticipantsTable.userId,
    })
      .from(appointmentParticipantsTable)
      .where(inArray(appointmentParticipantsTable.appointmentId, affectedIds));
    const selectedParticipantIds = oldParticipantRows
      .filter((row) => row.appointmentId === appointmentId)
      .map((row) => row.userId);
    const nextLearnerId = parsed.data.learnerId ?? existing.learnerId;
    const nextParticipantIds = parsed.data.participantIds ??
      selectedParticipantIds;
    await lockResources(
      tx,
      organizationId,
      [existing.learnerId, nextLearnerId],
      [...oldParticipantRows.map((row) => row.userId), ...nextParticipantIds],
      appointmentId,
    );
    const [learner] = await tx.select({ id: clientsTable.id }).from(clientsTable).where(and(
      eq(clientsTable.id, nextLearnerId),
      eq(clientsTable.organizationId, organizationId),
    ));
    if (!learner) return { kind: "invalidLearner" as const };
    const participants = await activeParticipants(tx, organizationId, nextParticipantIds);
    if (participants.length !== nextParticipantIds.length) {
      return { kind: "invalidParticipants" as const };
    }
    const slotResult = bulkSlots(affected, existing, parsed.data);
    if ("error" in slotResult) return { kind: "invalidTime" as const, error: slotResult.error };
    const needsConflictCheck = parsed.data.status !== "cancelled" &&
      affected.some((appointment) => appointment.status !== "cancelled");
    if (needsConflictCheck) {
      const conflicts = await findConflicts(
        tx,
        organizationId,
        nextLearnerId,
        participants,
        slotResult.slots,
        affectedIds,
      );
      if (conflicts.length > 0) return { kind: "conflicts" as const, conflicts };
    }
    const {
      participantIds: _participantIds,
      startsAt: _startsAt,
      endsAt: _endsAt,
      scope: _scope,
      ...changes
    } = parsed.data;
    for (let index = 0; index < affected.length; index += 1) {
      await cancelPendingAppointmentReminders(
        tx,
        affected[index].id,
        "Delivery cancelled because the appointment was changed",
      );
      await tx.update(appointmentsTable).set({
        ...changes,
        learnerId: nextLearnerId,
        timezone: parsed.data.timezone ?? affected[index].timezone,
        startsAt: slotResult.slots[index].startsAt,
        endsAt: slotResult.slots[index].endsAt,
        reminderRevision: sql`${appointmentsTable.reminderRevision} + 1`,
        updatedAt: new Date(),
      }).where(eq(appointmentsTable.id, affected[index].id));
    }
    if (parsed.data.participantIds !== undefined) {
      await tx.delete(appointmentParticipantsTable)
        .where(inArray(appointmentParticipantsTable.appointmentId, affectedIds));
      if (nextParticipantIds.length > 0) {
        await tx.insert(appointmentParticipantsTable).values(
          affectedIds.flatMap((id) =>
            nextParticipantIds.map((userId) => ({ appointmentId: id, userId }))),
        );
      }
    }
    return { kind: "ok" as const };
  });
  if (result.kind === "notFound") {
    res.status(404).json({ error: "Appointment not found" });
    return;
  }
  if (result.kind === "notRecurring") {
    res.status(400).json({ error: "Series scope is only available for recurring appointments" });
    return;
  }
  if (result.kind === "completedAnchor") {
    res.status(400).json({ error: "Choose a non-completed occurrence for a series action" });
    return;
  }
  if (result.kind === "bulkComplete") {
    res.status(400).json({ error: "Appointments must be completed one occurrence at a time" });
    return;
  }
  if (result.kind === "invalidLearner") {
    res.status(403).json({ error: "Access denied" });
    return;
  }
  if (result.kind === "invalidParticipants") {
    res.status(400).json({ error: "Every participant must be an active member of this organization" });
    return;
  }
  if (result.kind === "invalidTime") {
    res.status(400).json({ error: result.error });
    return;
  }
  if (result.kind === "conflicts") {
    res.status(409).json({ error: "Appointment conflicts with an existing appointment", conflicts: result.conflicts });
    return;
  }
  const [appointment] = await richAppointments([appointmentId]);
  res.json({ appointment });
});

router.delete("/appointments/:id", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const appointmentId = Number(req.params.id);
  if (!Number.isInteger(appointmentId) || appointmentId <= 0) {
    res.status(400).json({ error: "Appointment id must be a positive integer" });
    return;
  }
  const scope = typeof req.query.scope === "string" ? req.query.scope : "occurrence";
  if (scope !== "occurrence" && scope !== "future" && scope !== "series") {
    res.status(400).json({ error: "scope is invalid" });
    return;
  }
  const deleted = await db.transaction(async (tx) => {
    const organizationId = req.tenant!.organization.id;
    let [existing] = await tx.select().from(appointmentsTable).where(and(
      eq(appointmentsTable.id, appointmentId),
      eq(appointmentsTable.organizationId, organizationId),
    ));
    if (!existing) return { kind: "notFound" as const };
    if (existing.recurrenceSeriesId) {
      await lockResources(
        tx, organizationId, [], [], undefined, [`series:${existing.recurrenceSeriesId}`],
      );
    }
    await lockResources(tx, organizationId, [], [], appointmentId);
    [existing] = await tx.select().from(appointmentsTable).where(and(
      eq(appointmentsTable.id, appointmentId),
      eq(appointmentsTable.organizationId, organizationId),
    ));
    if (!existing) return { kind: "notFound" as const };
    if (scope !== "occurrence" && !existing.recurrenceSeriesId) {
      return { kind: "notRecurring" as const };
    }
    if (scope !== "occurrence" && existing.status === "completed") {
      return { kind: "completedAnchor" as const };
    }
    const targets = scope === "occurrence" ? [existing] : await tx.select().from(appointmentsTable)
      .where(and(
        eq(appointmentsTable.organizationId, organizationId),
        eq(appointmentsTable.recurrenceSeriesId, existing.recurrenceSeriesId!),
        ne(appointmentsTable.status, "completed"),
        scope === "future" ? sql`${appointmentsTable.startsAt} >= ${existing.startsAt}` : undefined,
      ));
    for (const target of targets) {
      await lockResources(tx, organizationId, [], [], target.id);
      await cancelPendingAppointmentReminders(
        tx,
        target.id,
        "Delivery cancelled because the appointment was deleted",
      );
    }
    const rows = await tx.delete(appointmentsTable)
      .where(inArray(appointmentsTable.id, targets.map((target) => target.id)))
      .returning({ id: appointmentsTable.id });
    return { kind: "ok" as const, rows };
  });
  if (deleted.kind === "notFound") {
    res.status(404).json({ error: "Appointment not found" });
    return;
  }
  if (deleted.kind === "notRecurring") {
    res.status(400).json({ error: "Series scope is only available for recurring appointments" });
    return;
  }
  if (deleted.kind === "completedAnchor") {
    res.status(400).json({ error: "Choose a non-completed occurrence for a series action" });
    return;
  }
  res.sendStatus(204);
});

export default router;
