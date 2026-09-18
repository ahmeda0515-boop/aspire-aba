import { addDays, endOfDay, endOfWeek, startOfDay, startOfWeek } from "date-fns";

export type ScheduleView = "day" | "week" | "upcoming";

export function scheduleRange(view: ScheduleView, anchor: Date) {
  if (view === "day") {
    return { from: startOfDay(anchor), to: endOfDay(anchor) };
  }
  if (view === "week") {
    return {
      from: startOfWeek(anchor, { weekStartsOn: 1 }),
      to: endOfWeek(anchor, { weekStartsOn: 1 }),
    };
  }
  return { from: new Date(), to: endOfDay(addDays(new Date(), 90)) };
}

export function moveScheduleDate(view: ScheduleView, anchor: Date, direction: -1 | 1) {
  return addDays(anchor, direction * (view === "week" ? 7 : 1));
}

export function dateInputValue(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function timeInputValue(date: Date) {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

type WallClock = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

const formatterFor = (timezone: string) => new Intl.DateTimeFormat("en-US", {
  timeZone: timezone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function wallClockParts(date: Date, timezone: string): WallClock {
  const parts = Object.fromEntries(
    formatterFor(timezone).formatToParts(date).map((part) => [part.type, part.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

function wallClockValue(parts: WallClock) {
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
}

export function zonedInputParts(iso: string, timezone: string) {
  const parts = wallClockParts(new Date(iso), timezone);
  return {
    date: `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`,
    time: `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`,
  };
}

export function zonedDateKey(iso: string, timezone: string) {
  return zonedInputParts(iso, timezone).date;
}

export function zonedTimeLabel(iso: string, timezone: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function zonedDateTimeLabel(iso: string, timezone: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

/** Converts a wall-clock value in an IANA timezone to an ISO instant. */
export function zonedDateTimeToIso(date: string, time: string, timezone: string) {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const desiredParts = { year, month, day, hour, minute };
  const desired = wallClockValue(desiredParts);
  const offsets = new Set<number>();
  for (const hours of [-36, -24, -12, 0, 12, 24, 36]) {
    const sample = new Date(desired + hours * 60 * 60 * 1000);
    offsets.add(wallClockValue(wallClockParts(sample, timezone)) - sample.getTime());
  }
  const matches = [...offsets]
    .map((offset) => new Date(desired - offset))
    .filter((candidate) => wallClockValue(wallClockParts(candidate, timezone)) === desired)
    .filter((candidate, index, values) =>
      values.findIndex((value) => value.getTime() === candidate.getTime()) === index);
  if (matches.length !== 1) {
    throw new Error("Choose a local time that is not skipped or repeated by daylight saving time.");
  }
  return matches[0].toISOString();
}