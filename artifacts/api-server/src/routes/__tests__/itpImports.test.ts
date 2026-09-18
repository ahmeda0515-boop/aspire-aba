import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const tables = {
  clients: { table: "clients" },
  programs: { table: "programs" },
  memberships: { table: "memberships" },
  batches: { table: "batches", organizationId: {}, idempotencyKey: {}, id: {} },
  audit: { table: "audit" },
};

let rowsByTable = new Map<object, unknown[]>();
let inserted: Array<{ table: object; values: unknown }> = [];
let nextBatchId = 41;
let nextLearnerId = 70;

function selectChain() {
  let table: object;
  const chain: any = {
    from(value: object) { table = value; return chain; },
    where() { return Promise.resolve(rowsByTable.get(table) ?? []); },
  };
  return chain;
}

function insertChain(table: object) {
  let values: any;
  const chain: any = {
    values(value: unknown) {
      values = value;
      inserted.push({ table, values: value });
      return chain;
    },
    onConflictDoNothing() { return chain; },
    returning() {
      if (table === tables.batches) return Promise.resolve([{ id: nextBatchId, ...values }]);
      if (table === tables.clients) return Promise.resolve([{ id: nextLearnerId, ...values }]);
      if (table === tables.programs) {
        return Promise.resolve((values as unknown[]).map((_value, index) => ({ id: 100 + index })));
      }
      return Promise.resolve([{ id: 1, ...values }]);
    },
    then(resolve: (value: unknown) => unknown) { return Promise.resolve(undefined).then(resolve); },
  };
  return chain;
}

vi.mock("@workspace/db", () => {
  const db: any = {
    select: () => selectChain(),
    insert: (table: object) => insertChain(table),
    update: () => ({ set: () => ({ where: () => Promise.resolve([]) }) }),
    transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  };
  return {
    db,
    clientsTable: tables.clients,
    programsTable: tables.programs,
    organizationMembershipsTable: tables.memberships,
    itpImportBatchesTable: tables.batches,
    organizationAuditTable: tables.audit,
  };
});

vi.mock("../../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: unknown, next: () => void) => {
    req.dbUser = {
      id: "actor-1", role: "bcba", firstName: "Test", lastName: "BCBA", email: "bcba@example.test",
    };
    next();
  },
  requireTenant: (req: any, _res: unknown, next: () => void) => {
    req.tenant = {
      organization: { id: 1, name: "Org A", status: "active" },
      membership: { role: "bcba", status: "active" },
    };
    next();
  },
}));

vi.mock("../../lib/rbac", () => ({
  requireTenantBcbaOrAdmin: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

const { default: router } = await import("../itpImports");
const app = express();
app.use(express.json());
app.use(router);

function draft() {
  return {
    learner: {
      mode: "new",
      name: "Learner One",
      dateOfBirth: "2018-02-03",
      diagnosis: "Confirmed diagnosis",
      assignedBcbaUserId: "bcba-1",
      confirmations: {
        identity: true,
        dateOfBirth: true,
        diagnosis: true,
        assignedBcba: true,
      },
    },
    programs: [
      {
        sourceObjective: "de-identified source objective",
        baseline: "baseline source",
        currentProgress: "progress source",
        phase: "source phase",
        masteryCriteria: "source criteria",
        confidenceWarnings: ["Review wording"],
        proposed: {
          name: "Requesting help",
          masteryCriteria: "80% for 3 sessions",
          masteryPct: 80,
          masterySessions: 3,
          phase: "acquisition",
          status: "active",
        },
        decision: "approve",
      },
      {
        sourceObjective: "other source objective",
        baseline: "other baseline",
        currentProgress: "other progress",
        phase: "source phase",
        masteryCriteria: "source criteria",
        confidenceWarnings: [],
        proposed: {
          name: "Deferred target",
          masteryCriteria: "90% for 2 sessions",
          masteryPct: 90,
          masterySessions: 2,
          phase: "fluency",
        },
        decision: "defer",
      },
    ],
  };
}

beforeEach(() => {
  inserted = [];
  rowsByTable = new Map([
    [tables.memberships, [{ userId: "bcba-1" }]],
    [tables.clients, []],
    [tables.programs, []],
    [tables.batches, []],
  ]);
});

describe("structured ITP import routes", () => {
  it("rejects malformed input before any write", async () => {
    const body: any = draft();
    body.unexpectedRawDraft = "must not be accepted";
    const response = await request(app).post("/itp-imports/preview").send(body);
    expect(response.status).toBe(400);
    expect(inserted).toHaveLength(0);
  });

  it("rejects learnerId when the learner mode is new", async () => {
    const body: any = draft();
    body.learner.learnerId = 70;
    const response = await request(app).post("/itp-imports/preview").send(body);
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/learnerId.*omitted/i);
    expect(inserted).toHaveLength(0);
  });

  it("rejects cross-tenant existing learner references", async () => {
    const body: any = draft();
    body.learner.mode = "existing";
    body.learner.learnerId = 999;
    rowsByTable.set(tables.clients, []);
    const response = await request(app).post("/itp-imports/preview").send(body);
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/organization/i);
    expect(inserted).toHaveLength(0);
  });

  it("returns the original sanitized result for an idempotent retry", async () => {
    rowsByTable.set(tables.batches, [{
      id: 41,
      resultMetadata: {
        batchId: 41, learnerId: 70, createdLearner: true, programIds: [100],
        approvedCount: 1, rejectedCount: 0, deferredCount: 1, duplicate: false,
      },
    }]);
    const response = await request(app).post("/itp-imports/commit")
      .send({ ...draft(), idempotencyKey: "retry-key" });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ batchId: 41, learnerId: 70, programIds: [100], duplicate: true });
    expect(inserted).toHaveLength(0);
  });

  it("previews duplicate learner and program warnings without writes", async () => {
    const body: any = draft();
    body.learner.mode = "existing";
    body.learner.learnerId = 70;
    body.programs[1].proposed.name = " requesting HELP ";
    rowsByTable.set(tables.clients, [{
      id: 70,
      learnerId: 70,
      organizationId: 1,
      name: "Learner One",
      dateOfBirth: "2018-02-03",
      diagnosis: "Confirmed diagnosis",
      therapistId: "bcba-1",
    }]);
    rowsByTable.set(tables.programs, [{ name: "Requesting Help" }]);
    const response = await request(app).post("/itp-imports/preview").send(body);
    expect(response.status).toBe(200);
    expect(response.body.learnerWarnings).toEqual([{ learnerId: 70, code: "exact_identity_match" }]);
    expect(response.body.programs[0].warnings).toContain("duplicate_existing_program");
    expect(response.body.programs[0].warnings).toContain("duplicate_draft_program");
    expect(inserted).toHaveLength(0);
  });

  it("commits only approved proposed fields and records metadata-only audit", async () => {
    const response = await request(app).post("/itp-imports/commit")
      .send({ ...draft(), idempotencyKey: "partial-approval" });
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      learnerId: 70, programIds: [100], approvedCount: 1, deferredCount: 1, duplicate: false,
    });
    const programInsert = inserted.find((call) => call.table === tables.programs)!;
    const programValues = programInsert.values as Array<Record<string, unknown>>;
    expect(programValues).toHaveLength(1);
    expect(programValues[0]).toMatchObject({ name: "Requesting help", learnerId: 70 });
    expect(programValues[0]).not.toHaveProperty("sourceObjective");
    expect(JSON.stringify(inserted.find((call) => call.table === tables.audit)?.values))
      .not.toContain("de-identified source objective");
    expect(JSON.stringify(inserted.find((call) => call.table === tables.batches)?.values))
      .not.toContain("de-identified source objective");
  });
});