import { describe, expect, it } from "vitest";
import {
  billableUnits,
  buildBillingWorksheet,
  type WorksheetAuthorization,
  type WorksheetNote,
} from "./billingWorksheet";

function note(overrides: Partial<WorksheetNote> = {}): WorksheetNote {
  return {
    id: 1,
    sessionDate: "2026-11-03",
    learnerId: 10,
    learnerName: "Learner A",
    learnerDateOfBirth: "2021-04-02",
    learnerDiagnosis: "F84.0",
    learnerMemberId: "00123456",
    learnerPayer: "MN Medical Assistance",
    providerId: "u1",
    providerName: "Rita RBT",
    providerRole: "rbt",
    billingCodes: '["97153"]',
    durationMinutes: 120,
    status: "submitted",
    signature: "data:image/png;base64,abc",
    content: "Worked on manding",
    targetsAddressed: "Mands",
    nextSteps: "Continue",
    ...overrides,
  };
}

function auth(overrides: Partial<WorksheetAuthorization> = {}): WorksheetAuthorization {
  return {
    id: 100,
    learnerId: 10,
    startDate: "2026-10-01",
    endDate: "2027-03-31",
    serviceCode: "97153",
    approvedUnits: 400,
    unitMinutes: 15,
    remainingUnitWarningThreshold: 0,
    expirationDaysWarningThreshold: 0,
    status: "active",
    payerReference: "PA-123",
    ...overrides,
  };
}

describe("billableUnits", () => {
  it("bills a partial unit once half of it is delivered", () => {
    expect(billableUnits(60, 15)).toBe(4);
    expect(billableUnits(67, 15)).toBe(4);
    expect(billableUnits(68, 15)).toBe(5);
    expect(billableUnits(7, 15)).toBe(0);
    expect(billableUnits(8, 15)).toBe(1);
  });

  it("returns 0 for empty or invalid input", () => {
    expect(billableUnits(0, 15)).toBe(0);
    expect(billableUnits(30, 0)).toBe(0);
  });
});

describe("buildBillingWorksheet", () => {
  it("marks a complete, authorized note as ready with units and payer reference", () => {
    const sheet = buildBillingWorksheet([note()], [auth()], new Map([[100, 600]]));
    expect(sheet.lines[0]).toMatchObject({
      billingCode: "97153",
      minutes: 120,
      units: 8,
      authorizationId: 100,
      payerReference: "PA-123",
      authorizationRemainingUnits: 360,
      issues: [],
      ready: true,
    });
    expect(sheet.totals).toMatchObject({ lines: 1, readyLines: 1, blockedLines: 0, units: 8, readyUnits: 8 });
    expect(sheet.totals.byCode).toEqual([
      { billingCode: "97153", lines: 1, readyLines: 1, minutes: 120, units: 8, readyUnits: 8 },
    ]);
  });

  it("flags every documentation problem on a draft note", () => {
    const sheet = buildBillingWorksheet(
      [note({ status: "draft", signature: " ", nextSteps: null, durationMinutes: null })],
      [auth()],
      new Map(),
    );
    expect(sheet.lines[0].issues).toEqual([
      "not_submitted", "unsigned", "missing_documentation", "missing_duration",
    ]);
    expect(sheet.lines[0].units).toBeNull();
    expect(sheet.lines[0].ready).toBe(false);
  });

  it("flags a learner with no MA member ID and carries payer details", () => {
    const ready = buildBillingWorksheet([note()], [auth()], new Map());
    expect(ready.lines[0]).toMatchObject({ learnerMemberId: "00123456", learnerPayer: "MN Medical Assistance" });
    const missing = buildBillingWorksheet([note({ learnerMemberId: " " })], [auth()], new Map());
    expect(missing.lines[0].issues).toEqual(["missing_member_id"]);
  });

  it("treats legacy notes without a workflow status as not submitted", () => {
    const sheet = buildBillingWorksheet([note({ status: null })], [auth()], new Map());
    expect(sheet.lines[0].issues).toContain("not_submitted");
  });

  it("flags notes with no code or several codes", () => {
    const sheet = buildBillingWorksheet(
      [note({ id: 1, billingCodes: null }), note({ id: 2, billingCodes: '["97153","97155"]' })],
      [auth()],
      new Map(),
    );
    expect(sheet.lines[0].issues).toEqual(["no_billing_code"]);
    expect(sheet.lines[1].issues).toEqual(["multiple_billing_codes"]);
    expect(sheet.lines[1].billingCode).toBe("97153, 97155");
    expect(sheet.lines[1].units).toBeNull();
    expect(sheet.totals.byCode).toEqual([]);
  });

  it("requires an active authorization for the same learner, code and date", () => {
    const authorizations = [
      auth({ id: 1, serviceCode: "97155" }),
      auth({ id: 2, learnerId: 99 }),
      auth({ id: 3, endDate: "2026-11-01" }),
      auth({ id: 4, status: "archived" }),
    ];
    const sheet = buildBillingWorksheet([note()], authorizations, new Map());
    expect(sheet.lines[0].issues).toEqual(["no_authorization"]);
    expect(sheet.lines[0].authorizationId).toBeNull();
    // Without a matched authorization, default 15-minute units still show.
    expect(sheet.lines[0].units).toBe(8);
  });

  it("prefers the most recent matching authorization", () => {
    const sheet = buildBillingWorksheet(
      [note()],
      [auth({ id: 1, startDate: "2026-09-01" }), auth({ id: 2, startDate: "2026-11-01" })],
      new Map(),
    );
    expect(sheet.lines[0].authorizationId).toBe(2);
  });

  it("flags an authorization that has been used past its approved units", () => {
    const sheet = buildBillingWorksheet([note()], [auth({ approvedUnits: 10 })], new Map([[100, 160]]));
    expect(sheet.lines[0].issues).toEqual(["authorization_exhausted"]);
    expect(sheet.lines[0].authorizationRemainingUnits).toBe(0);
  });

  it("does not flag an authorization used exactly to its limit", () => {
    const sheet = buildBillingWorksheet([note()], [auth({ approvedUnits: 10 })], new Map([[100, 150]]));
    expect(sheet.lines[0].ready).toBe(true);
  });

  it("uses the authorization's unit length", () => {
    const sheet = buildBillingWorksheet([note({ durationMinutes: 60 })], [auth({ unitMinutes: 60 })], new Map());
    expect(sheet.lines[0].units).toBe(1);
  });

  it("sorts lines by date then learner and counts issues", () => {
    const sheet = buildBillingWorksheet(
      [
        note({ id: 3, sessionDate: "2026-11-05", learnerName: "B" }),
        note({ id: 2, sessionDate: "2026-11-05", learnerName: "A", signature: null }),
        note({ id: 1, sessionDate: "2026-11-04", signature: null }),
      ],
      [auth()],
      new Map(),
    );
    expect(sheet.lines.map((line) => line.noteId)).toEqual([1, 2, 3]);
    expect(sheet.totals.byIssue).toEqual([{ issue: "unsigned", label: "Note not signed", lines: 2 }]);
    expect(sheet.totals).toMatchObject({ readyLines: 1, blockedLines: 2 });
  });
});
