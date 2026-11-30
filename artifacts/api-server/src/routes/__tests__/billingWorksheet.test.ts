import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

let tenantRole = "org_admin";
let selectQueue: unknown[][] = [];
let usage = new Map<number, number>();
const usageCalls: unknown[][] = [];

vi.mock("@workspace/db", () => {
  const table = new Proxy({}, { get: (_target, property) => property });
  const select = () => {
    const rows = selectQueue.shift() ?? [];
    const chain: any = {
      from: () => chain,
      innerJoin: () => chain,
      where: () => Promise.resolve(rows),
    };
    return chain;
  };
  return {
    db: { select },
    clientsTable: table,
    organizationMembershipsTable: table,
    serviceAuthorizationsTable: table,
    sessionNotesTable: table,
    usersTable: table,
  };
});

vi.mock("../../lib/authorizationUtilizationRepository", () => ({
  loadAuthorizationUsageMinutes: async (...args: unknown[]) => {
    usageCalls.push(args);
    return usage;
  },
}));

vi.mock("../../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.dbUser = { id: "caller" };
    next();
  },
  requireTenant: (req: any, _res: any, next: any) => {
    req.tenant = { organization: { id: 1 }, membership: { role: tenantRole } };
    next();
  },
}));

const { default: router } = await import("../billingWorksheet");
const app = express();
app.use((req: any, _res, next) => {
  req.log = { error: vi.fn() };
  next();
});
app.use(router);

const rbt = { id: "rbt-1", firstName: "Rita", lastName: "Tech", email: "rita@example.com" };
const learner = { id: 10, name: "Learner One", dateOfBirth: "2021-04-02", diagnosis: "F84.0", maMemberId: "00123456", primaryPayer: "MN Medical Assistance" };

function noteRow(overrides: Record<string, unknown> = {}) {
  return {
    note: {
      id: 1, organizationId: 1, clientId: 10, therapistId: "rbt-1", authorRole: "rbt",
      sessionDate: "2026-11-03", content: "complete", targetsAddressed: "target", nextSteps: "continue",
      billingCodes: '["97153"]', durationMinutes: 90, signature: "signed", status: "submitted",
      ...overrides,
    },
    learner,
    author: rbt,
    currentAuthorRole: "rbt",
  };
}

const authorization = {
  id: 100, organizationId: 1, learnerId: 10, startDate: "2026-10-01", endDate: "2027-03-31",
  serviceCode: "97153", approvedUnits: 400, unitMinutes: 15, payerReference: "PA-1",
  remainingUnitWarningThreshold: 0, expirationDaysWarningThreshold: 0, status: "active",
};

const range = "/reports/billing-worksheet?dateFrom=2026-11-01&dateTo=2026-11-30";

beforeEach(() => {
  tenantRole = "org_admin";
  selectQueue = [];
  usage = new Map();
  usageCalls.length = 0;
});

describe("GET /reports/billing-worksheet", () => {
  it.each(["org_admin", "admin", "bcba"])("allows %s users", async (role) => {
    tenantRole = role;
    selectQueue = [[]];
    const response = await request(app).get(range);
    expect(response.status).toBe(200);
    expect(response.body.totals.lines).toBe(0);
  });

  it("denies RBT users without querying", async () => {
    tenantRole = "rbt";
    selectQueue = [[noteRow()]];
    expect((await request(app).get(range)).status).toBe(403);
    expect(selectQueue).toHaveLength(1);
  });

  it.each([
    ["missing dates", "/reports/billing-worksheet"],
    ["an invalid date", "/reports/billing-worksheet?dateFrom=2026-02-30&dateTo=2026-03-01"],
    ["a reversed range", "/reports/billing-worksheet?dateFrom=2026-12-01&dateTo=2026-11-01"],
    ["a range over 93 days", "/reports/billing-worksheet?dateFrom=2026-01-01&dateTo=2026-04-30"],
    ["a bad learner id", `${range}&learnerId=abc`],
  ])("rejects %s", async (_label, url) => {
    const response = await request(app).get(url);
    expect(response.status).toBe(400);
    expect(response.body.error).toEqual(expect.any(String));
  });

  it("builds lines matched to authorizations with tenant-scoped usage", async () => {
    selectQueue = [[noteRow(), noteRow({ id: 2, signature: null })], [authorization]];
    usage = new Map([[100, 300]]);
    const response = await request(app).get(range);
    expect(response.status).toBe(200);
    expect(usageCalls).toEqual([[1, [10]]]);
    expect(response.body.lines[0]).toMatchObject({
      noteId: 1,
      learnerName: "Learner One",
      learnerDiagnosis: "F84.0",
      learnerMemberId: "00123456",
      providerName: "Rita Tech",
      providerRole: "rbt",
      billingCode: "97153",
      minutes: 90,
      units: 6,
      payerReference: "PA-1",
      authorizationRemainingUnits: 380,
      ready: true,
    });
    expect(response.body.lines[1]).toMatchObject({ noteId: 2, issues: ["unsigned"], ready: false });
    expect(response.body.totals).toMatchObject({ lines: 2, readyLines: 1, readyUnits: 6, units: 12 });
  });

  it("skips the authorization lookups when there are no notes", async () => {
    selectQueue = [[]];
    await request(app).get(range);
    expect(usageCalls).toEqual([]);
  });
});
