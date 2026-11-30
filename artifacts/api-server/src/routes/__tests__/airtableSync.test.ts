import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

let tenantRole = "org_admin";
let configured = true;
let snapshotError: Error | null = null;
const applied: unknown[] = [];
let planConflicts: number[] = [];

vi.mock("@workspace/db", () => {
  const table = new Proxy({}, { get: (_target, property) => property });
  const chain: any = { from: () => chain, where: () => { const r: any = Promise.resolve([{ lastSyncedAt: null }]); r.orderBy = () => Promise.resolve([]); return r; } };
  return { db: { select: () => chain }, airtableLinksTable: table, staffRosterTable: table };
});

vi.mock("../../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: any, next: any) => { req.dbUser = { id: "admin-1" }; next(); },
  requireTenant: (req: any, _res: any, next: any) => {
    req.tenant = { organization: { id: 1 }, membership: { role: tenantRole } };
    next();
  },
}));

vi.mock("../../lib/airtable/client", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../lib/airtable/client")>();
  return { ...original, airtableConfig: () => (configured ? { token: "pat", baseId: "appX" } : null) };
});

vi.mock("../../lib/airtable/plan", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../lib/airtable/plan")>();
  return {
    ...original,
    buildSyncPlan: (...args: Parameters<typeof original.buildSyncPlan>) => {
      const plan = original.buildSyncPlan(...args);
      return { ...plan, conflicts: { learnersLinkedTwice: planConflicts } };
    },
  };
});

vi.mock("../../lib/airtable/sync", async () => {
  const { AirtableError } = await import("../../lib/airtable/client");
  return {
    loadAirtableSnapshot: async () => {
      if (snapshotError) throw snapshotError;
      return { clients: [{ airtableId: "recC1000000000000", code: "IsHur", status: "active", payer: null, startDate: null, serviceSetting: null, staffIds: [], transportationNeeded: false, dietaryFormOnFile: false }], staff: [], authorizations: [], assessmentDates: new Map(), supervision: [] };
    },
    loadPortiaState: async () => ({
      learners: [{ id: 1, name: "Ismail Hurre" }], learnerLinks: new Map(), authorizationLinks: new Map(),
      supervisionLinks: new Map(), members: [],
    }),
    applySyncPlan: async (plan: unknown, orgId: number, actor: string) => {
      applied.push({ plan, orgId, actor });
      return { learnersCreated: 0, learnersUpdated: 1 };
    },
    AirtableError,
  };
});

const { default: router } = await import("../airtableSync");
const app = express();
app.use(express.json());
app.use(router);

beforeEach(() => {
  tenantRole = "org_admin";
  configured = true;
  snapshotError = null;
  applied.length = 0;
  planConflicts = [];
});

describe("Airtable sync routes", () => {
  it.each(["bcba", "rbt"])("are restricted to organization administrators (%s denied)", async (role) => {
    tenantRole = role;
    expect((await request(app).get("/integrations/airtable")).status).toBe(403);
    expect((await request(app).post("/integrations/airtable/sync").send({})).status).toBe(403);
    expect((await request(app).get("/staff-roster")).status).toBe(403);
    expect(applied).toEqual([]);
  });

  it("reports whether Airtable is connected", async () => {
    expect((await request(app).get("/integrations/airtable")).body).toMatchObject({ configured: true, baseId: "appX" });
    configured = false;
    expect((await request(app).get("/integrations/airtable")).body).toMatchObject({ configured: false, baseId: null });
  });

  it("asks for the token when not connected", async () => {
    configured = false;
    const response = await request(app).post("/integrations/airtable/preview").send({});
    expect(response.status).toBe(409);
    expect(response.body.error).toContain("AIRTABLE_TOKEN");
  });

  it("previews without writing, with a learner suggestion", async () => {
    const response = await request(app).post("/integrations/airtable/preview").send({});
    expect(response.status).toBe(200);
    expect(response.body.plan.clients[0].resolution).toEqual({ type: "unmatched", suggestedLearnerId: 1 });
    expect(response.body.learners).toEqual([{ id: 1, name: "Ismail Hurre" }]);
    expect(applied).toEqual([]);
  });

  it("applies the decisions on sync", async () => {
    const response = await request(app).post("/integrations/airtable/sync")
      .send({ decisions: { clients: { recC1000000000000: { action: "link", learnerId: 1 } } } });
    expect(response.status).toBe(200);
    expect(applied).toHaveLength(1);
    expect((applied[0] as any).plan.clients[0].resolution).toMatchObject({ type: "linked", learnerId: 1 });
    expect(applied[0]).toMatchObject({ orgId: 1, actor: "admin-1" });
  });

  it("rejects invalid decisions and duplicate matches without writing", async () => {
    expect((await request(app).post("/integrations/airtable/sync").send({ decisions: { clients: { bad: {} } } })).status).toBe(400);
    planConflicts = [1];
    expect((await request(app).post("/integrations/airtable/sync").send({})).status).toBe(400);
    expect(applied).toEqual([]);
  });

  it("turns Airtable failures into a 502 with a safe message", async () => {
    const { AirtableError } = await import("../../lib/airtable/client");
    snapshotError = new AirtableError("Airtable rejected the token. Check AIRTABLE_TOKEN and its access to the base.", 401);
    const response = await request(app).post("/integrations/airtable/preview").send({});
    expect(response.status).toBe(502);
    expect(response.body.error).toContain("rejected the token");
  });
});
