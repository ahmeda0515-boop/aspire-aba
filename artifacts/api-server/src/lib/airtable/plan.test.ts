import { describe, expect, it } from "vitest";
import { buildSyncPlan, codeParts, parseSyncDecisions, suggestLearner, type AirtableSnapshot, type PortiaState } from "./plan";
import type { AirtableClient, AirtableStaff } from "./mapping";

const R = (suffix: string) => `rec${suffix.padEnd(14, "0")}`;

function client(overrides: Partial<AirtableClient> = {}): AirtableClient {
  return {
    airtableId: R("C1"), code: "IsHur", status: "active", payer: "MN Medical Assistance (MA)", startDate: "2026-01-05",
    serviceSetting: "center", staffIds: [], transportationNeeded: false, dietaryFormOnFile: true, ...overrides,
  };
}

function staff(overrides: Partial<AirtableStaff> = {}): AirtableStaff {
  return {
    airtableId: R("S1"), name: "Rita Tech", email: "rita@example.com", role: "Level II", status: "Active",
    hireDate: null, backgroundStudyStatus: "Cleared", backgroundStudyDate: null, cprExpiresOn: null,
    firstAidExpiresOn: null, annualTrainingHours: null, providesObservationDirection: false, ...overrides,
  };
}

function snapshot(overrides: Partial<AirtableSnapshot> = {}): AirtableSnapshot {
  return { clients: [], staff: [], authorizations: [], assessmentDates: new Map(), supervision: [], ...overrides };
}

function portia(overrides: Partial<PortiaState> = {}): PortiaState {
  return {
    learners: [{ id: 1, name: "Ismail Hurre" }, { id: 2, name: "Maryan Hodan" }],
    learnerLinks: new Map(), authorizationLinks: new Map(), supervisionLinks: new Map(),
    members: [
      { userId: "u-rita", email: "rita@example.com", role: "rbt", status: "active" },
      { userId: "u-bea", email: "bea@example.com", role: "bcba", status: "active" },
      { userId: "u-old", email: "old@example.com", role: "rbt", status: "deactivated" },
    ],
    ...overrides,
  };
}

describe("codeParts and suggestLearner", () => {
  it("splits codes on capitals", () => {
    expect(codeParts("IsHur")).toEqual(["Is", "Hur"]);
    expect(codeParts("Maho")).toEqual(["Maho"]);
  });

  it("suggests only a unique fit", () => {
    const learners = [{ id: 1, name: "Ismail Hurre" }, { id: 2, name: "Isha Shire" }, { id: 3, name: "Isak Shimbir" }];
    expect(suggestLearner("IsHur", learners)).toBe(1);
    expect(suggestLearner("IsSh", learners)).toBeNull(); // two fit
    expect(suggestLearner("Zz", learners)).toBeNull();
    expect(suggestLearner(null, learners)).toBeNull();
  });
});

describe("buildSyncPlan clients", () => {
  it("leaves new clients unmatched with a suggestion", () => {
    const plan = buildSyncPlan(snapshot({ clients: [client()] }), portia());
    expect(plan.clients[0].resolution).toEqual({ type: "unmatched", suggestedLearnerId: 1 });
    expect(plan.summary.clients.unmatched).toBe(1);
  });

  it("reuses saved links and ignores, and lets decisions override them", () => {
    const links = new Map([[R("C1"), { learnerId: 2, ignored: false }], [R("C2"), { learnerId: null, ignored: true }]]);
    const plan = buildSyncPlan(snapshot({ clients: [client(), client({ airtableId: R("C2"), code: "Maho" })] }), portia({ learnerLinks: links }));
    expect(plan.clients.map((c) => c.resolution.type)).toEqual(["linked", "ignored"]);

    const overridden = buildSyncPlan(snapshot({ clients: [client()] }), portia({ learnerLinks: links }), {
      clients: { [R("C1")]: { action: "create", name: "  New Learner " } },
    });
    expect(overridden.clients[0].resolution).toEqual({ type: "create", name: "New Learner" });
  });

  it("does not link to a learner outside the organization", () => {
    const plan = buildSyncPlan(snapshot({ clients: [client()] }), portia(), { clients: { [R("C1")]: { action: "link", learnerId: 999 } } });
    expect(plan.clients[0].resolution.type).toBe("unmatched");
  });

  it("flags a learner linked to two Airtable clients", () => {
    const plan = buildSyncPlan(snapshot({ clients: [client(), client({ airtableId: R("C2") })] }), portia(), {
      clients: { [R("C1")]: { action: "link", learnerId: 1 }, [R("C2")]: { action: "link", learnerId: 1 } },
    });
    expect(plan.conflicts.learnersLinkedTwice).toEqual([1]);
  });

  it("carries CMDE/ITP dates and assigns only active RBT members", () => {
    const plan = buildSyncPlan(
      snapshot({
        clients: [client({ staffIds: [R("S1"), R("S2"), R("S3")] })],
        staff: [staff(), staff({ airtableId: R("S2"), email: "bea@example.com", role: "BCBA" }), staff({ airtableId: R("S3"), email: "old@example.com" })],
        assessmentDates: new Map([[R("C1"), { cmdeDate: "2025-02-01", itpDate: "2026-09-01" }]]),
      }),
      portia(),
    );
    expect(plan.clients[0]).toMatchObject({ cmdeDate: "2025-02-01", itpDate: "2026-09-01", assignTherapistIds: ["u-rita"] });
  });
});

describe("buildSyncPlan staff", () => {
  it("matches members by email and offers invitations for the rest", () => {
    const plan = buildSyncPlan(snapshot({ staff: [
      staff(),
      staff({ airtableId: R("S2"), email: "new@example.com", role: "QSP" }),
      staff({ airtableId: R("S3"), email: "gone@example.com", status: "Inactive" }),
      staff({ airtableId: R("S4"), email: null }),
      staff({ airtableId: R("S5"), email: "admin@example.com", role: "Admin" }),
    ] }), portia());
    expect(plan.staff.map((s) => [s.memberUserId, s.invitation])).toEqual([
      ["u-rita", null],
      [null, { role: "bcba" }],
      [null, null],
      [null, null],
      [null, null],
    ]);
    expect(plan.summary.staff).toEqual({ total: 5, inPortia: 1, canInvite: 1 });
  });
});

describe("buildSyncPlan authorizations", () => {
  const auth = {
    airtableId: R("A1"), authNumber: "PA-1", clientId: R("C1"), payer: "MA",
    startDate: "2026-01-01", endDate: "2026-06-30", unitsApproved: 400, status: "Active",
  };

  it("needs a matched client and a service code", () => {
    expect(buildSyncPlan(snapshot({ clients: [client()], authorizations: [auth] }), portia()).authorizations[0].blocked)
      .toBe("client_not_matched");
    const linked = portia({ learnerLinks: new Map([[R("C1"), { learnerId: 1, ignored: false }]]) });
    expect(buildSyncPlan(snapshot({ clients: [client()], authorizations: [auth] }), linked).authorizations[0].blocked)
      .toBe("needs_service_code");
    const ready = buildSyncPlan(snapshot({ clients: [client()], authorizations: [auth] }), linked, { authorizationCodes: { [R("A1")]: " 97153 " } });
    expect(ready.authorizations[0]).toMatchObject({ blocked: null, serviceCode: "97153", clientCode: "IsHur" });
  });

  it("remembers a saved service code and existing authorization", () => {
    const state = portia({
      learnerLinks: new Map([[R("C1"), { learnerId: 1, ignored: false }]]),
      authorizationLinks: new Map([[R("A1"), { authorizationId: 55, serviceCode: "97155" }]]),
    });
    expect(buildSyncPlan(snapshot({ clients: [client()], authorizations: [auth] }), state).authorizations[0])
      .toMatchObject({ blocked: null, serviceCode: "97155", existingAuthorizationId: 55 });
  });

  it("blocks incomplete Airtable records", () => {
    const plan = buildSyncPlan(snapshot({ authorizations: [{ ...auth, unitsApproved: null }, { ...auth, airtableId: R("A2"), endDate: "2025-01-01" }] }), portia());
    expect(plan.authorizations.map((a) => a.blocked)).toEqual(["incomplete_in_airtable", "incomplete_in_airtable"]);
  });
});

describe("buildSyncPlan supervision", () => {
  it("imports only entries whose supervisor and supervisee are active members", () => {
    const entry = {
      airtableId: R("L1"), superviseeStaffId: R("S1"), supervisorStaffId: R("S2"), date: "2026-10-02",
      minutes: 90, type: "individual", notes: null,
    };
    const plan = buildSyncPlan(snapshot({
      staff: [staff(), staff({ airtableId: R("S2"), email: "bea@example.com" }), staff({ airtableId: R("S3"), email: "nobody@example.com" })],
      supervision: [entry, { ...entry, airtableId: R("L2"), supervisorStaffId: R("S3") }, { ...entry, airtableId: R("L3"), minutes: null }],
    }), portia({ supervisionLinks: new Map([[R("L1"), 7]]) }));
    expect(plan.supervision.map((s) => [s.blocked, s.supervisorUserId, s.superviseeUserId, s.existingLogId])).toEqual([
      [null, "u-bea", "u-rita", 7],
      ["staff_not_in_portia", null, "u-rita", null],
      ["incomplete_in_airtable", "u-bea", "u-rita", null],
    ]);
  });
});

describe("parseSyncDecisions", () => {
  it("accepts valid decisions", () => {
    expect(parseSyncDecisions({
      clients: { [R("C1")]: { action: "link", learnerId: 3 }, [R("C2")]: { action: "ignore" } },
      authorizationCodes: { [R("A1")]: "h2031" },
    })).toEqual({ ok: true, decisions: {
      clients: { [R("C1")]: { action: "link", learnerId: 3 }, [R("C2")]: { action: "ignore" } },
      authorizationCodes: { [R("A1")]: "H2031" },
    } });
  });

  it.each([
    [{ clients: { bad: { action: "ignore" } } }, "Invalid Airtable record id"],
    [{ clients: { [R("C1")]: { action: "link", learnerId: "3" } } }, "Each client decision must be link (with learnerId), create (with name), or ignore"],
    [{ authorizationCodes: { [R("A1")]: "9715; DROP" } }, "Service codes must be 4–6 letters or digits, e.g. 97153"],
  ])("rejects %o", (body, error) => {
    expect(parseSyncDecisions(body)).toEqual({ ok: false, error });
  });
});
