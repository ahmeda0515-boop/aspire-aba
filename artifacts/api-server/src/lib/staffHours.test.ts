import { describe, expect, it } from "vitest";
import { buildStaffHours, localDate, weekStart, type StaffAppointment, type StaffMember, type StaffNote } from "./staffHours";

const rita: StaffMember = { id: "rita", name: "Rita Tech", email: "rita@example.com", role: "rbt", active: true };
const bea: StaffMember = { id: "bea", name: "Bea Analyst", email: "bea@example.com", role: "bcba", active: true };
const gone: StaffMember = { id: "gone", name: "Gone Person", email: null, role: "rbt", active: false };

function note(overrides: Partial<StaffNote> = {}): StaffNote {
  return { id: 1, therapistId: "rita", sessionDate: "2026-11-03", durationMinutes: 120, billingCodes: '["97153"]', status: "submitted", ...overrides };
}

function appointment(overrides: Partial<StaffAppointment> = {}): StaffAppointment {
  return {
    id: 1, localDate: "2026-11-04", minutes: 60, serviceType: "team_meeting", learnerId: null,
    status: "scheduled", participantIds: ["rita", "bea"], notedByIds: [], ...overrides,
  };
}

describe("weekStart and localDate", () => {
  it("starts weeks on Monday", () => {
    expect(weekStart("2026-11-02")).toBe("2026-11-02"); // Monday
    expect(weekStart("2026-11-08")).toBe("2026-11-02"); // Sunday
    expect(weekStart("2026-11-09")).toBe("2026-11-09");
  });

  it("uses the appointment's timezone for its date", () => {
    // 03:30 UTC on Nov 5 is still Nov 4 in Minnesota.
    expect(localDate(new Date("2026-11-05T03:30:00Z"), "America/Chicago")).toBe("2026-11-04");
    expect(localDate(new Date("2026-11-05T03:30:00Z"), "Not/AZone")).toBe("2026-11-05");
  });
});

describe("buildStaffHours", () => {
  it("counts submitted and legacy notes as session time, by code and week", () => {
    const [row] = buildStaffHours([rita], [
      note({ id: 1, durationMinutes: 120 }),
      note({ id: 2, durationMinutes: 60, status: null, billingCodes: '["97155","97153"]' }),
      note({ id: 3, durationMinutes: 90, sessionDate: "2026-11-10", billingCodes: null }),
    ], [], []);
    expect(row).toMatchObject({ sessionMinutes: 270, sessionCount: 3, payableMinutes: 270 });
    expect(row.minutesByCode).toEqual([
      { code: "97153", minutes: 120 },
      { code: "97155 + 97153", minutes: 60 },
      { code: "No code", minutes: 90 },
    ]);
    expect(row.weeks).toEqual([
      { weekStart: "2026-11-02", payableMinutes: 180, overtime: false },
      { weekStart: "2026-11-09", payableMinutes: 90, overtime: false },
    ]);
  });

  it("keeps drafts and notes without a duration out of the total", () => {
    const [row] = buildStaffHours([rita], [
      note({ status: "draft", durationMinutes: 45 }),
      note({ id: 2, durationMinutes: null }),
      note({ id: 3, status: "draft", durationMinutes: null }),
    ], [], []);
    expect(row).toMatchObject({ payableMinutes: 0, draftNoteMinutes: 45, missingDurationNoteCount: 1 });
  });

  it("adds meetings for every attendee and skips cancelled appointments", () => {
    const rows = buildStaffHours([bea, rita], [], [
      appointment({ id: 1 }),
      appointment({ id: 2, status: "cancelled" }),
      appointment({ id: 3, serviceType: "other", learnerId: null, participantIds: ["bea"], minutes: 30 }),
    ], []);
    expect(rows.map((row) => [row.staffId, row.meetingMinutes, row.payableMinutes])).toEqual([
      ["bea", 90, 90],
      ["rita", 60, 60],
    ]);
  });

  it("reports client appointments with no note from that staff member, without paying them", () => {
    const [beaRow, ritaRow] = buildStaffHours([bea, rita], [], [
      appointment({ serviceType: "direct_therapy", learnerId: 10, notedByIds: ["rita"], minutes: 120 }),
    ], []);
    expect(ritaRow).toMatchObject({ undocumentedAppointmentMinutes: 0, payableMinutes: 0 });
    expect(beaRow).toMatchObject({ undocumentedAppointmentMinutes: 120, undocumentedAppointmentCount: 1, payableMinutes: 0 });
  });

  it("shows supervision as information only", () => {
    const [beaRow, ritaRow] = buildStaffHours([bea, rita], [], [], [
      { supervisorId: "bea", superviseeId: "rita", durationMinutes: 60 },
    ]);
    expect(beaRow).toMatchObject({ supervisionGivenMinutes: 60, payableMinutes: 0 });
    expect(ritaRow).toMatchObject({ supervisionReceivedMinutes: 60, payableMinutes: 0 });
  });

  it("flags weeks over 40 payable hours", () => {
    const notes = [0, 1, 2, 3, 4].map((day) => note({ id: day, sessionDate: `2026-11-0${2 + day}`, durationMinutes: 8 * 60 + 30 }));
    const [row] = buildStaffHours([rita], notes, [], []);
    expect(row.weeks).toEqual([{ weekStart: "2026-11-02", payableMinutes: 2550, overtime: true }]);
  });

  it("lists active staff with no time, hides inactive staff with no time, and keeps unknown staff with time", () => {
    const rows = buildStaffHours([rita, gone], [note({ therapistId: "unknown" })], [], []);
    expect(rows.map((row) => [row.staffId, row.role])).toEqual([["rita", "rbt"], ["unknown", "former"]]);
  });
});
