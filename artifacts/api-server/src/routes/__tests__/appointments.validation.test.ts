import { describe, expect, it, vi } from "vitest";

vi.mock("@workspace/db", () => ({
  db: {},
  appointmentServiceTypes: [
    "direct_therapy",
    "bcba_supervision",
    "caregiver_training",
    "assessment",
    "treatment_planning",
    "team_meeting",
    "observation",
    "direction",
    "other",
  ],
  appointmentParticipantsTable: {},
  appointmentsTable: {},
  clientsTable: {},
  learnerAssignmentsTable: {},
  organizationMembershipsTable: {},
  usersTable: {},
}));

const {
  buildWeeklySlots,
  bulkSlots,
  createAppointmentBodySchema,
  parseAppointmentRange,
  resolveZonedWallClock,
  updateAppointmentBodySchema,
} = await import("../appointments");

const validCreate = {
  learnerId: 12,
  serviceType: "direct_therapy",
  title: "Direct treatment",
  startsAt: "2026-06-01T09:00:00-05:00",
  endsAt: "2026-06-01T10:00:00-05:00",
  timezone: "America/Chicago",
  participantIds: ["user-1"],
  recurrence: "none" as const,
};

describe("appointment request validation", () => {
  it("accepts the documented create shape", () => {
    expect(createAppointmentBodySchema.safeParse(validCreate).success).toBe(true);
  });

  it.each([
    ["timestamp without an offset", { startsAt: "2026-06-01T09:00:00" }],
    ["invalid calendar timestamp", { startsAt: "not-a-date" }],
    ["normalized nonexistent calendar day", { startsAt: "2026-02-30T09:00:00Z" }],
    ["invalid timezone", { timezone: "Central Time" }],
    ["missing service type", { serviceType: undefined }],
    ["unsupported service type", { serviceType: "speech_therapy" }],
    ["duplicate participant", { participantIds: ["user-1", "user-1"] }],
    ["missing participant", { participantIds: [] }],
    ["invalid recurrence end date", { recurrence: "weekly", recurrenceUntil: "2026-02-30" }],
    ["unknown input", { organizationId: 99 }],
  ])("rejects %s", (_label, patch) => {
    expect(createAppointmentBodySchema.safeParse({ ...validCreate, ...patch }).success).toBe(false);
  });

  it("allows nullable optional text values", () => {
    expect(createAppointmentBodySchema.safeParse({
      ...validCreate,
      location: null,
      notes: null,
    }).success).toBe(true);
  });

  it("accepts and normalizes multiple service-type filters", () => {
    expect(parseAppointmentRange({ query: {
      from: "2026-06-01T00:00:00Z",
      to: "2026-06-08T00:00:00Z",
      learnerId: "12",
      serviceTypes: "direct_therapy,assessment,direct_therapy",
    } })).toEqual({
      from: new Date("2026-06-01T00:00:00Z"),
      to: new Date("2026-06-08T00:00:00Z"),
      learnerId: 12,
      serviceTypes: ["direct_therapy", "assessment"],
    });
  });

  it.each(["observation", "direction"])("accepts the %s service type", (serviceType) => {
    expect(createAppointmentBodySchema.safeParse({
      ...validCreate,
      serviceType,
    }).success).toBe(true);
  });

  it("accepts explicit weekly weekdays and rejects invalid weekday lists", () => {
    expect(createAppointmentBodySchema.safeParse({
      ...validCreate,
      recurrence: "weekly",
      recurrenceUntil: "2026-06-15",
      recurrenceWeekdays: [1, 3, 5],
    }).success).toBe(true);
    expect(createAppointmentBodySchema.safeParse({
      ...validCreate,
      recurrenceWeekdays: [1, 1],
    }).success).toBe(false);
    expect(createAppointmentBodySchema.safeParse({
      ...validCreate,
      recurrenceWeekdays: [7],
    }).success).toBe(false);
  });

  it.each(["", "direct_therapy,speech_therapy"])(
    "rejects an invalid service-type filter list: %s",
    (serviceTypes) => {
      expect(parseAppointmentRange({ query: {
        from: "2026-06-01T00:00:00Z",
        to: "2026-06-08T00:00:00Z",
        serviceTypes,
      } })).toEqual({
        error: "serviceTypes must contain supported ABA service types",
      });
    },
  );

  it("accepts explicit recurring-series scopes without exposing series ids", () => {
    expect(updateAppointmentBodySchema.safeParse({ status: "cancelled" }).success).toBe(true);
    expect(updateAppointmentBodySchema.safeParse({ title: "Updated", scope: "future" }).success).toBe(true);
    expect(updateAppointmentBodySchema.safeParse({ serviceType: "bcba_supervision" }).success).toBe(true);
    expect(updateAppointmentBodySchema.safeParse({ serviceType: "unknown" }).success).toBe(false);
    expect(updateAppointmentBodySchema.safeParse({ status: "cancelled", scope: "series" }).success).toBe(true);
    expect(updateAppointmentBodySchema.safeParse({ scope: "unsafe" }).success).toBe(false);
    expect(updateAppointmentBodySchema.safeParse({ recurrenceSeriesId: "series" }).success).toBe(false);
    expect(updateAppointmentBodySchema.safeParse({}).success).toBe(false);
  });

  it("preserves weekly wall-clock time across daylight saving changes", () => {
    const before = resolveZonedWallClock({
      year: 2026, month: 3, day: 1, hour: 9, minute: 0, second: 0,
    }, "America/Chicago");
    const after = resolveZonedWallClock({
      year: 2026, month: 3, day: 8, hour: 9, minute: 0, second: 0,
    }, "America/Chicago");

    expect(before?.toISOString()).toBe("2026-03-01T15:00:00.000Z");
    expect(after?.toISOString()).toBe("2026-03-08T14:00:00.000Z");
  });

  it("rejects ambiguous and nonexistent daylight-saving wall-clock times", () => {
    expect(resolveZonedWallClock({
      year: 2026, month: 3, day: 8, hour: 2, minute: 30, second: 0,
    }, "America/Chicago")).toBeNull();
    expect(resolveZonedWallClock({
      year: 2026, month: 11, day: 1, hour: 1, minute: 30, second: 0,
    }, "America/Chicago")).toBeNull();
  });

  it("preserves both local boundaries when a weekly visit crosses spring-forward", () => {
    const result = buildWeeklySlots(
      new Date("2026-03-01T07:30:00.000Z"),
      new Date("2026-03-01T09:30:00.000Z"),
      "America/Chicago",
      "2026-03-08",
    );
    expect("error" in result).toBe(false);
    if ("error" in result) return;
    expect(result.slots.map((slot) => ({
      startsAt: slot.startsAt.toISOString(),
      endsAt: slot.endsAt.toISOString(),
    }))).toEqual([
      {
        startsAt: "2026-03-01T07:30:00.000Z",
        endsAt: "2026-03-01T09:30:00.000Z",
      },
      {
        startsAt: "2026-03-08T07:30:00.000Z",
        endsAt: "2026-03-08T08:30:00.000Z",
      },
    ]);
  });

  it("generates each selected weekday and preserves local time across DST", () => {
    const result = buildWeeklySlots(
      new Date("2026-03-01T15:00:00.000Z"),
      new Date("2026-03-01T16:00:00.000Z"),
      "America/Chicago",
      "2026-03-09",
      [0, 1],
    );
    expect("error" in result).toBe(false);
    if ("error" in result) return;
    expect(result.slots.map((slot) => slot.startsAt.toISOString())).toEqual([
      "2026-03-01T15:00:00.000Z",
      "2026-03-02T15:00:00.000Z",
      "2026-03-08T14:00:00.000Z",
      "2026-03-09T14:00:00.000Z",
    ]);
  });

  it("rejects a weekly boundary that becomes ambiguous at fall-back", () => {
    const result = buildWeeklySlots(
      new Date("2026-10-25T05:30:00.000Z"),
      new Date("2026-10-25T06:30:00.000Z"),
      "America/Chicago",
      "2026-11-01",
    );
    expect(result).toEqual({
      error: "A weekly occurrence falls in an ambiguous or nonexistent local time",
    });
  });

  it("preserves occurrence-specific times for metadata-only series edits", () => {
    const first = {
      startsAt: new Date("2026-06-01T14:00:00.000Z"),
      endsAt: new Date("2026-06-01T15:00:00.000Z"),
      timezone: "America/Chicago",
    };
    const adjusted = {
      startsAt: new Date("2026-06-08T16:00:00.000Z"),
      endsAt: new Date("2026-06-08T17:30:00.000Z"),
      timezone: "America/Chicago",
    };
    expect(bulkSlots([first, adjusted], first, { title: "Renamed", scope: "series" }))
      .toEqual({ slots: [
        { startsAt: first.startsAt, endsAt: first.endsAt },
        { startsAt: adjusted.startsAt, endsAt: adjusted.endsAt },
      ] });
  });

  it("rebuilds every edited occurrence from local boundaries across DST", () => {
    const selected = {
      startsAt: new Date("2026-03-01T15:00:00.000Z"),
      endsAt: new Date("2026-03-01T16:00:00.000Z"),
      timezone: "America/Chicago",
    };
    const following = {
      startsAt: new Date("2026-03-08T14:00:00.000Z"),
      endsAt: new Date("2026-03-08T15:00:00.000Z"),
      timezone: "America/Chicago",
    };
    const result = bulkSlots([selected, following], selected, {
      startsAt: "2026-03-01T10:00:00-06:00",
      endsAt: "2026-03-01T11:30:00-06:00",
      scope: "future",
    });
    expect("error" in result).toBe(false);
    if ("error" in result) return;
    expect(result.slots.map((slot) => [slot.startsAt.toISOString(), slot.endsAt.toISOString()]))
      .toEqual([
        ["2026-03-01T16:00:00.000Z", "2026-03-01T17:30:00.000Z"],
        ["2026-03-08T15:00:00.000Z", "2026-03-08T16:30:00.000Z"],
      ]);
  });

  it("keeps an omitted boundary unchanged during a partial bulk time edit", () => {
    const selected = {
      startsAt: new Date("2026-06-01T14:00:00.000Z"),
      endsAt: new Date("2026-06-01T15:00:00.000Z"),
      timezone: "America/Chicago",
    };
    const following = {
      startsAt: new Date("2026-06-08T14:00:00.000Z"),
      endsAt: new Date("2026-06-08T15:00:00.000Z"),
      timezone: "America/Chicago",
    };
    const result = bulkSlots([selected, following], selected, {
      startsAt: "2026-06-01T08:30:00-05:00",
      scope: "future",
    });
    expect("error" in result).toBe(false);
    if ("error" in result) return;
    expect(result.slots.map((slot) => [slot.startsAt.toISOString(), slot.endsAt.toISOString()]))
      .toEqual([
        ["2026-06-01T13:30:00.000Z", "2026-06-01T15:00:00.000Z"],
        ["2026-06-08T13:30:00.000Z", "2026-06-08T15:00:00.000Z"],
      ]);
  });
});
