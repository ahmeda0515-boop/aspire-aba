import { beforeEach, describe, expect, it, vi } from "vitest";

type Op = { kind: string; table: string; values?: any };
let ops: Op[] = [];
let selectQueue: unknown[][] = [];
let nextId = 100;

vi.mock("@workspace/db", () => {
  const table = (name: string) => new Proxy({ __name: name }, { get: (target, property) => property === "__name" ? name : `${name}.${String(property)}` });
  const tables = Object.fromEntries([
    "airtableLinksTable", "clientsTable", "eidbiSupervisionLogsTable", "learnerAssignmentAuditTable",
    "learnerAssignmentsTable", "organizationMembershipsTable", "serviceAuthorizationsTable", "staffRosterTable", "usersTable",
  ].map((name) => [name, table(name)]));
  const tx = {
    insert: (t: any) => ({
      values: (values: any) => {
        ops.push({ kind: "insert", table: t.__name, values });
        const id = nextId++;
        const done: any = Promise.resolve();
        done.returning = () => Promise.resolve([{ id }]);
        done.onConflictDoUpdate = (config: any) => { ops.push({ kind: "upsert", table: t.__name, values: config.set }); return Promise.resolve(); };
        done.onConflictDoNothing = () => Promise.resolve();
        return done;
      },
    }),
    update: (t: any) => ({
      set: (values: any) => ({
        where: () => {
          ops.push({ kind: "update", table: t.__name, values });
          const done: any = Promise.resolve();
          done.returning = () => Promise.resolve([{ id: values.__id ?? 1 }]);
          return done;
        },
      }),
    }),
    delete: () => { throw new Error("sync must never delete"); },
    select: () => {
      const rows = selectQueue.shift() ?? [];
      const chain: any = { from: () => chain, where: () => Promise.resolve(rows) };
      return chain;
    },
    execute: async () => ({ rows: [] }),
  };
  return { db: { transaction: async (fn: any) => fn(tx) }, ...tables };
});

const { applySyncPlan } = await import("./sync");
const { buildSyncPlan } = await import("./plan");

const R = (s: string) => `rec${s.padEnd(14, "0")}`;
const baseClient = {
  airtableId: R("C1"), code: "IsHur", status: "on_hold", payer: "MN Medical Assistance (MA)", startDate: "2026-01-05",
  serviceSetting: "center", staffIds: [R("S1")], transportationNeeded: true, dietaryFormOnFile: false,
};
const rita = {
  airtableId: R("S1"), name: "Rita Tech", email: "rita@example.com", role: "Level II", status: "Active", hireDate: "2025-01-01",
  backgroundStudyStatus: "Cleared", backgroundStudyDate: null, cprExpiresOn: "2027-01-01", firstAidExpiresOn: null,
  annualTrainingHours: 12, providesObservationDirection: false,
};
const bea = { ...rita, airtableId: R("S2"), name: "Bea", email: "bea@example.com", role: "BCBA" };
const members = [
  { userId: "u-rita", email: "rita@example.com", role: "rbt", status: "active" },
  { userId: "u-bea", email: "bea@example.com", role: "bcba", status: "active" },
];

function plan(overrides: { decisions?: any; links?: Map<string, any>; supervisionLinks?: Map<string, number> } = {}) {
  return buildSyncPlan(
    {
      clients: [baseClient, { ...baseClient, airtableId: R("C2"), code: "Zz", staffIds: [] }],
      staff: [rita, bea],
      authorizations: [{ airtableId: R("A1"), authNumber: "PA-1", clientId: R("C1"), payer: "MA", startDate: "2026-01-01", endDate: "2026-06-30", unitsApproved: 400, status: "Active" }],
      assessmentDates: new Map([[R("C1"), { cmdeDate: "2025-02-01", itpDate: null }]]),
      supervision: [{ airtableId: R("L1"), superviseeStaffId: R("S1"), supervisorStaffId: R("S2"), date: "2026-10-02", minutes: 90, type: "individual", notes: null }],
    },
    {
      learners: [{ id: 1, name: "Ismail Hurre" }],
      learnerLinks: overrides.links ?? new Map(),
      authorizationLinks: new Map(),
      supervisionLinks: overrides.supervisionLinks ?? new Map(),
      members,
    },
    overrides.decisions ?? {
      clients: { [R("C1")]: { action: "link", learnerId: 1 }, [R("C2")]: { action: "ignore" } },
      authorizationCodes: { [R("A1")]: "97153" },
    },
  );
}

beforeEach(() => {
  ops = [];
  selectQueue = [];
  nextId = 100;
});

describe("applySyncPlan", () => {
  it("updates the linked learner with Airtable fields and the CMDE date, keeping Portia's ITP date", async () => {
    selectQueue = [[]]; // no existing assignments
    const result = await applySyncPlan(plan(), 1, "admin-1");
    const learnerUpdate = ops.find((op) => op.kind === "update" && op.table === "clientsTable")!;
    expect(learnerUpdate.values).toEqual({
      clientStatus: "on_hold", primaryPayer: "MN Medical Assistance (MA)", serviceStartDate: "2026-01-05",
      serviceSetting: "center", transportationNeeded: true, dietaryFormOnFile: false, cmdeDate: "2025-02-01",
    });
    expect(result).toMatchObject({ learnersUpdated: 1, clientsIgnored: 1, learnersCreated: 0 });
  });

  it("adds a missing RBT assignment with an audit entry, and skips existing ones", async () => {
    selectQueue = [[]];
    expect((await applySyncPlan(plan(), 1, "admin-1")).assignmentsAdded).toBe(1);
    expect(ops.filter((op) => op.table === "learnerAssignmentsTable")).toEqual([
      { kind: "insert", table: "learnerAssignmentsTable", values: { learnerId: 1, therapistId: "u-rita" } },
    ]);
    expect(ops.find((op) => op.table === "learnerAssignmentAuditTable")!.values).toMatchObject({
      actorUserId: "admin-1", afterState: { therapistId: "u-rita", source: "airtable_sync" },
    });

    ops = [];
    selectQueue = [[{ therapistId: "u-rita" }]];
    expect((await applySyncPlan(plan(), 1, "admin-1")).assignmentsAdded).toBe(0);
  });

  it("creates a learner when asked, owned by the admin running the sync", async () => {
    selectQueue = [[]];
    const result = await applySyncPlan(plan({ decisions: { clients: { [R("C1")]: { action: "create", name: "New Learner" } } } }), 1, "admin-1");
    const created = ops.find((op) => op.kind === "insert" && op.table === "clientsTable")!;
    expect(created.values).toMatchObject({ organizationId: 1, therapistId: "admin-1", name: "New Learner", clientStatus: "on_hold" });
    expect(result.learnersCreated).toBe(1);
    // The unmatched second client is skipped, not created.
    expect(result.skipped.clientsUnmatched).toBe(1);
  });

  it("writes the staff roster, the authorization with its code, and supervision", async () => {
    selectQueue = [[]];
    const result = await applySyncPlan(plan(), 1, "admin-1");
    expect(ops.filter((op) => op.table === "staffRosterTable" && op.kind === "insert")).toHaveLength(2);
    expect(ops.find((op) => op.kind === "insert" && op.table === "serviceAuthorizationsTable")!.values).toEqual({
      organizationId: 1, learnerId: 1, startDate: "2026-01-01", endDate: "2026-06-30", serviceCode: "97153",
      approvedUnits: 400, payerReference: "PA-1", status: "active",
    });
    expect(ops.find((op) => op.kind === "insert" && op.table === "eidbiSupervisionLogsTable")!.values).toMatchObject({
      organizationId: 1, supervisorId: "u-bea", superviseeId: "u-rita", durationMinutes: 90, supervisionDate: "2026-10-02",
    });
    expect(result).toMatchObject({ staffSynced: 2, authorizationsCreated: 1, supervisionCreated: 1 });
    // Every synced record is linked so the next sync updates instead of duplicating.
    const links = ops.filter((op) => op.table === "airtableLinksTable" && op.kind === "insert").map((op) => [op.values.entityType, op.values.airtableRecordId, op.values.localId, op.values.ignored]);
    expect(links).toEqual(expect.arrayContaining([
      ["learner", R("C1"), "1", false],
      ["learner", R("C2"), null, true],
      ["authorization", R("A1"), expect.any(String), false],
      ["supervision", R("L1"), expect.any(String), false],
    ]));
  });

  it("updates a supervision entry already imported instead of duplicating it", async () => {
    selectQueue = [[], [{ id: 7 }]];
    const result = await applySyncPlan(plan({ supervisionLinks: new Map([[R("L1"), 7]]) }), 1, "admin-1");
    expect(result).toMatchObject({ supervisionCreated: 0, supervisionUpdated: 1 });
    expect(ops.some((op) => op.kind === "insert" && op.table === "eidbiSupervisionLogsTable")).toBe(false);
  });

  it("refuses to apply when a learner is matched twice", async () => {
    const conflicted = plan({ decisions: { clients: { [R("C1")]: { action: "link", learnerId: 1 }, [R("C2")]: { action: "link", learnerId: 1 } } } });
    await expect(applySyncPlan(conflicted, 1, "admin-1")).rejects.toThrow("more than one Airtable client");
    expect(ops).toEqual([]);
  });
});
