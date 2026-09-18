import { describe, expect, it } from "vitest";
import {
  appointmentReminderDeduplicationKey,
  appointmentReminderRetryDelayMinutes,
  validAppointmentReminderPreference,
} from "./appointmentReminderDelivery";

describe("appointment reminder delivery", () => {
  it("strictly validates organization preferences", () => {
    expect(validAppointmentReminderPreference({ enabled: true, leadMinutes: 30 }))
      .toEqual({ enabled: true, leadMinutes: 30 });
    expect(validAppointmentReminderPreference({ enabled: true, leadMinutes: 4 })).toBeNull();
    expect(validAppointmentReminderPreference({ enabled: true, leadMinutes: 10081 })).toBeNull();
    expect(validAppointmentReminderPreference({ enabled: true, leadMinutes: 30.5 })).toBeNull();
    expect(validAppointmentReminderPreference({ enabled: "true", leadMinutes: 30 })).toBeNull();
    expect(validAppointmentReminderPreference({
      enabled: true,
      leadMinutes: 30,
      organizationId: 2,
    })).toBeNull();
  });

  it("uses capped exponential retry delays", () => {
    expect(appointmentReminderRetryDelayMinutes(1)).toBe(2);
    expect(appointmentReminderRetryDelayMinutes(5)).toBe(32);
    expect(appointmentReminderRetryDelayMinutes(100)).toBe(1024);
  });

  it("deduplicates one participant against one exact appointment version", () => {
    const version = 1;
    const key = appointmentReminderDeduplicationKey(42, "user-1", version);
    expect(appointmentReminderDeduplicationKey(42, "user-1", version)).toBe(key);
    expect(appointmentReminderDeduplicationKey(
      42,
      "user-2",
      version,
    )).not.toBe(key);
    expect(appointmentReminderDeduplicationKey(
      42,
      "user-1",
      2,
    )).not.toBe(key);
  });
});