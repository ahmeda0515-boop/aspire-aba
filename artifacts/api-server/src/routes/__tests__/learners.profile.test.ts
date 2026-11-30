import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

let tenantRole = "bcba";
let selectQueue: unknown[][] = [];
let updateSet: Record<string, unknown> | null = null;
let insertValues: Record<string, unknown> | null = null;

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
  const update = () => ({
    set: (values: Record<string, unknown>) => {
      updateSet = values;
      return { where: () => ({ returning: () => Promise.resolve([{ id: 1, name: "A", ...values }]) }) };
    },
  });
  const insert = () => ({
    values: (values: Record<string, unknown>) => {
      insertValues = values;
      return { returning: () => Promise.resolve([{ id: 2, ...values }]) };
    },
  });
  return { db: { select, update, insert }, clientsTable: table, learnerAssignmentsTable: table };
});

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

const { default: router } = await import("../learners");
const app = express();
app.use(express.json());
app.use(router);

const learner = {
  id: 1, organizationId: 1, therapistId: "bcba-1", name: "Learner One",
  dateOfBirth: "2021-04-02", diagnosis: "F84.0", notes: null,
  maMemberId: "00123456", primaryPayer: "MN Medical Assistance", secondaryPayer: null, secondaryMemberId: null,
  guardianName: "Parent", guardianRelationship: "Mother", guardianPhone: "555-0100", guardianEmail: null,
  preferredLanguage: "somali", cmdeDate: null, cmdeProvider: null, itpEffectiveDate: null, consentSignedDate: null,
};

beforeEach(() => {
  tenantRole = "bcba";
  selectQueue = [];
  updateSet = null;
  insertValues = null;
});

describe("learner profile fields", () => {
  it("returns payer fields and compliance items to a BCBA", async () => {
    selectQueue = [[learner]];
    const response = await request(app).get("/learners/1");
    expect(response.status).toBe(200);
    expect(response.body.learner.maMemberId).toBe("00123456");
    expect(response.body.compliance.map((item: any) => item.item)).toEqual(["cmde", "itp_review", "consent", "ma_member_id"]);
  });

  it("hides payer fields and compliance from an assigned RBT but keeps guardian contact", async () => {
    tenantRole = "rbt";
    selectQueue = [[learner], [{ learnerId: 1 }]];
    const response = await request(app).get("/learners/1");
    expect(response.status).toBe(200);
    expect(response.body.learner).not.toHaveProperty("maMemberId");
    expect(response.body.learner).not.toHaveProperty("primaryPayer");
    expect(response.body.learner.guardianPhone).toBe("555-0100");
    expect(response.body).not.toHaveProperty("compliance");
  });

  it("hides payer fields in the RBT learner list", async () => {
    tenantRole = "rbt";
    selectQueue = [[{ learnerId: 1 }], [learner]];
    const response = await request(app).get("/learners");
    expect(response.body.learners[0]).not.toHaveProperty("maMemberId");
  });

  it("saves validated profile fields on update", async () => {
    const response = await request(app).patch("/learners/1").send({
      maMemberId: " 0099 ", preferredLanguage: "spanish", cmdeDate: "2025-01-15", guardianEmail: "",
    });
    expect(response.status).toBe(200);
    expect(updateSet).toMatchObject({
      maMemberId: "0099", preferredLanguage: "spanish", cmdeDate: "2025-01-15", guardianEmail: null,
    });
  });

  it("rejects an invalid profile field without writing", async () => {
    const response = await request(app).patch("/learners/1").send({ preferredLanguage: "klingon" });
    expect(response.status).toBe(400);
    expect(updateSet).toBeNull();
  });

  it("accepts profile fields on create", async () => {
    const response = await request(app).post("/learners").send({ name: "New", guardianName: "Dad" });
    expect(response.status).toBe(201);
    expect(insertValues).toMatchObject({ name: "New", guardianName: "Dad" });
  });

  it("rejects an RBT creating or editing a learner", async () => {
    tenantRole = "rbt";
    expect((await request(app).patch("/learners/1").send({ guardianName: "x" })).status).toBe(403);
  });
});

describe("GET /learners/compliance", () => {
  it("lists only learners with items needing attention, most urgent first", async () => {
    const current = {
      ...learner, id: 2, name: "Current", cmdeDate: "2025-06-01",
      itpEffectiveDate: new Date().toISOString().slice(0, 10), consentSignedDate: "2025-06-01",
    };
    selectQueue = [[learner, current]];
    const response = await request(app).get("/learners/compliance");
    expect(response.status).toBe(200);
    expect(response.body.learners).toHaveLength(1);
    expect(response.body.learners[0]).toMatchObject({ learnerId: 1, learnerName: "Learner One" });
    expect(response.body.learners[0].items.map((item: any) => item.item)).toEqual(["cmde", "itp_review", "consent"]);
  });

  it("is not available to RBTs", async () => {
    tenantRole = "rbt";
    expect((await request(app).get("/learners/compliance")).status).toBe(403);
  });
});
