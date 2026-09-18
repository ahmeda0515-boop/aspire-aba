type WallClock = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

function pad(value: number) {
  return String(value).padStart(2, '0');
}

function formatterFor(timezone: string) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}

function wallClockParts(date: Date, timezone: string): WallClock {
  const parts = Object.fromEntries(
    formatterFor(timezone).formatToParts(date).map(part => [part.type, part.value]),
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
    day: `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`,
    time: `${pad(parts.hour)}:${pad(parts.minute)}`,
  };
}

export function zonedDateKey(iso: string, timezone: string) {
  return zonedInputParts(iso, timezone).day;
}

export function zonedTimeLabel(iso: string, timezone: string) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

export function zonedDateTimeLabel(iso: string, timezone: string) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

export function zonedDateTimeToIso(day: string, time: string, timezone: string): string | null {
  try {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const [year, month, datePart] = day.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const calendar = new Date(Date.UTC(year, month - 1, datePart));
  if (
    calendar.getUTCFullYear() !== year ||
    calendar.getUTCMonth() + 1 !== month ||
    calendar.getUTCDate() !== datePart ||
    hour > 23 ||
    minute > 59
  ) return null;

  const desiredParts = { year, month, day: datePart, hour, minute };
  const desired = wallClockValue(desiredParts);
  const offsets = new Set<number>();
  for (const hours of [-36, -24, -12, 0, 12, 24, 36]) {
    const sample = new Date(desired + hours * 60 * 60 * 1000);
    offsets.add(wallClockValue(wallClockParts(sample, timezone)) - sample.getTime());
  }
  const matches = [...offsets]
    .map(offset => new Date(desired - offset))
    .filter(candidate => wallClockValue(wallClockParts(candidate, timezone)) === desired)
    .filter((candidate, index, values) =>
      values.findIndex(value => value.getTime() === candidate.getTime()) === index);
  return matches.length === 1 ? matches[0].toISOString() : null;
  } catch {
    return null;
  }
}