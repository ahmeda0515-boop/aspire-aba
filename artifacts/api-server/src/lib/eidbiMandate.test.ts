import { describe, expect, it } from "vitest";
import { buildMandateSummary, directHoursFromNotes, isDirectServiceNote } from "./eidbiMandate";

const rita = { id: "rita", email: "rita@example.com", firstName: "Rita", lastName: "Tech" };
const sam = { id: "sam", email: null, firstName: "Sam", lastName: null };

describe("isDirectServiceNote", () => {
  it.each([
    ['["97153"]', 60, true],
    ['["97154"]', 60, true],
    ['["97155","97153"]', 60, true],
    ['[" 97153 "]', 60, true],
    ['["97155"]', 60, false],
    ['["97156"]', 60, false],
    [null, 60, false],
    ['["97153"]', null, false],
    ['["97153"]', 0, false],
  ])("codes %s for %s minutes → %s", (billingCodes, durationMinutes, expected) => {
    expect(isDirectServiceNote({ billingCodes, durationMinutes })).toBe(expected);
  });
});

describe("directHoursFromNotes", () => {
  it("sums submitted and legacy direct-service minutes, keeping drafts separate", () => {
    const hours = directHoursFromNotes([
      { therapistId: "rita", durationMinutes: 120, billingCodes: '["97153"]', status: "submitted" },
      { therapistId: "rita", durationMinutes: 90, billingCodes: '["97153"]', status: null },
      { therapistId: "rita", durationMinutes: 45, billingCodes: '["97153"]', status: "draft" },
      { therapistId: "rita", durationMinutes: 60, billingCodes: '["97156"]', status: "submitted" },
      { therapistId: "sam", durationMinutes: 20, billingCodes: '["97154"]', status: "submitted" },
    ]);
    expect(hours.get("rita")).toEqual({ submitted: 3.5, draft: 0.75 });
    expect(hours.get("sam")).toEqual({ submitted: 0.33, draft: 0 });
  });
});

describe("buildMandateSummary", () => {
  it("uses note hours and computes the 1:16 requirement", () => {
    const [row] = buildMandateSummary(
      [rita],
      new Map([["rita", { submitted: 40, draft: 2 }]]),
      new Map(),
      new Map([["rita", 2]]),
    );
    expect(row).toMatchObject({
      directHours: 40,
      directHoursSource: "notes",
      noteHours: 40,
      draftNoteHours: 2,
      manualHours: null,
      supHours: 2,
      requiredSupHours: 2.5,
      compliant: false,
      shortfallHours: 0.5,
      ratio: 20,
    });
  });

  it("lets a manual entry replace the note total, while still showing note hours", () => {
    const [row] = buildMandateSummary(
      [rita],
      new Map([["rita", { submitted: 40, draft: 0 }]]),
      new Map([["rita", 32]]),
      new Map([["rita", 2]]),
    );
    expect(row).toMatchObject({
      directHours: 32, directHoursSource: "manual", noteHours: 40, manualHours: 32,
      requiredSupHours: 2, compliant: true, shortfallHours: 0,
    });
  });

  it("reports a practitioner with no hours as compliant with no requirement", () => {
    const [row] = buildMandateSummary([sam], new Map(), new Map(), new Map());
    expect(row).toMatchObject({ directHours: 0, requiredSupHours: 0, compliant: true, ratio: 0, directHoursSource: "notes" });
  });
});
