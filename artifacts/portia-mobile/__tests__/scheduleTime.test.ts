import { describe, expect, it } from 'vitest';
import {
  zonedDateKey,
  zonedDateTimeToIso,
  zonedInputParts,
  zonedTimeLabel,
} from '../lib/scheduleTime';

describe('schedule timezone conversion', () => {
  it('round-trips appointment fields in the appointment timezone', () => {
    expect(zonedInputParts('2026-07-01T14:00:00.000Z', 'America/Chicago')).toEqual({
      day: '2026-07-01',
      time: '09:00',
    });
    expect(zonedDateTimeToIso('2026-07-01', '09:00', 'America/Chicago'))
      .toBe('2026-07-01T14:00:00.000Z');
  });

  it('uses the correct offset on both sides of daylight saving time', () => {
    expect(zonedDateTimeToIso('2026-03-01', '09:00', 'America/Chicago'))
      .toBe('2026-03-01T15:00:00.000Z');
    expect(zonedDateTimeToIso('2026-03-08', '09:00', 'America/Chicago'))
      .toBe('2026-03-08T14:00:00.000Z');
  });

  it('rejects skipped and duplicated wall-clock times', () => {
    expect(zonedDateTimeToIso('2026-03-08', '02:30', 'America/Chicago')).toBeNull();
    expect(zonedDateTimeToIso('2026-11-01', '01:30', 'America/Chicago')).toBeNull();
  });

  it('groups and labels a date-boundary appointment in its declared timezone', () => {
    const instant = '2026-07-02T00:30:00.000Z';
    expect(zonedDateKey(instant, 'America/Chicago')).toBe('2026-07-01');
    expect(zonedTimeLabel(instant, 'America/Chicago')).toBe('7:30 PM');
    expect(zonedDateKey(instant, 'Asia/Tokyo')).toBe('2026-07-02');
    expect(zonedTimeLabel(instant, 'Asia/Tokyo')).toBe('9:30 AM');
  });

  it('returns validation failure for an in-progress timezone and supports overnight bounds', () => {
    expect(zonedDateTimeToIso('2026-07-01', '09:00', 'America/')).toBeNull();
    const start = zonedDateTimeToIso('2026-07-01', '23:30', 'America/Chicago');
    const end = zonedDateTimeToIso('2026-07-02', '00:30', 'America/Chicago');
    expect(start).not.toBeNull();
    expect(end).not.toBeNull();
    expect(new Date(end!).getTime()).toBeGreaterThan(new Date(start!).getTime());
  });
});