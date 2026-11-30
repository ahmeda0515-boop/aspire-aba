import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

let tenantRole = "bcba";
let selectQueue: unknown[][] = [];
let inserted: Record<string, unknown> | null = null;
let updateResult: unknown[] = [];

vi.mock("@workspace/db", () => {
  const table = new Proxy({}, { get: (_target, property) => property });
  const select = () => {
    const rows = selectQueue.shift() ?? [];
    const chain: any = {
      from: () => chain,
      where: () => {
        const result: any = Promise.resolve(rows);
        result.orderBy = () => Promise.resolve(rows);
        return result;
      },
    };
    return chain;
  };
  const insert = () => ({
    values: (values: Record<string, unknown>) => {
      inserted = values;
      return { returning: () => Promise.resolve([{ id: 9, userId: null, status: "active", grantedAt: "now", claimedAt: null, lastViewedAt: null, revokedAt: null, ...values }]) };
    },
  });
  const update = () => ({ set: () => ({ where: () => ({ returning: () => Promise.resolve(updateResult) }) }) });
  return { db: { select, insert, update }, clientsTable: table, guardianAccessTable: table };
});

vi.mock("../../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.dbUser = { id: "bcba-1" };
    next();
  },
  requireTenant: (req: any, _res: any, next: any) => {
    req.tenant = { organization: { id: 1 }, membership: { role: tenantRole } };
    next();
  },
}));

const { default: router } = await import("../guardianAccess");
const app = express();
app.use(express.json());
app.use(router);

beforeEach(() => {
  tenantRole = "bcba";
  selectQueue = [];
  inserted = null;
  updateResult = [];
});

describe("guardian access management", () => {
  it("denies RBTs", async () => {
    tenantRole = "rbt";
    expect((await request(app).get("/learners/10/guardian-access")).status).toBe(403);
    expect((await request(app).post("/learners/10/guardian-access").send({ email: "a@b.co" })).status).toBe(403);
    expect((await request(app).post("/guardian-access/1/revoke")).status).toBe(403);
  });

  it("is a 404 for a learner outside the organization", async () => {
    selectQueue = [[]];
    expect((await request(app).post("/learners/99/guardian-access").send({ email: "a@b.co" })).status).toBe(404);
    expect(inserted).toBeNull();
  });

  it("grants access with a normalized email and hides the bound user id", async () => {
    selectQueue = [[{ id: 10 }], []];
    const response = await request(app).post("/learners/10/guardian-access")
      .send({ email: " Parent@Example.com ", guardianName: "Amina", relationship: "Mother" });
    expect(response.status).toBe(201);
    expect(inserted).toMatchObject({ organizationId: 1, learnerId: 10, email: "parent@example.com", grantedById: "bcba-1" });
    expect(response.body.access).toMatchObject({ email: "parent@example.com", claimed: false, status: "active" });
    expect(response.body.access).not.toHaveProperty("userId");
  });

  it("rejects a duplicate active grant", async () => {
    selectQueue = [[{ id: 10 }], [{ id: 4 }]];
    expect((await request(app).post("/learners/10/guardian-access").send({ email: "parent@example.com" })).status).toBe(409);
  });

  it("rejects an invalid email", async () => {
    selectQueue = [[{ id: 10 }]];
    expect((await request(app).post("/learners/10/guardian-access").send({ email: "nope" })).status).toBe(400);
  });

  it("revokes only active access in the organization", async () => {
    expect((await request(app).post("/guardian-access/4/revoke")).status).toBe(404);
    updateResult = [{ id: 4, learnerId: 10, email: "p@e.co", status: "revoked", userId: "x", revokedAt: "now" }];
    const response = await request(app).post("/guardian-access/4/revoke");
    expect(response.status).toBe(200);
    expect(response.body.access).toMatchObject({ status: "revoked", claimed: true });
  });
});
