import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

let tenantRole = "org_admin";
let selectQueue: unknown[][] = [];

vi.mock("@workspace/db", () => {
  const table = new Proxy({}, { get: (_target, property) => property });
  const select = () => {
    const rows = selectQueue.shift() ?? [];
    const chain: any = {
      from: () => chain,
      innerJoin: () => chain,
      where: () => {
        const result: any = Promise.resolve(rows);
        result.orderBy = () => Promise.resolve(rows);
        return result;
      },
      orderBy: () => Promise.resolve(rows),
    };
    return chain;
  };
  return {
    db: { select },
    clientsTable: table,
    organizationMembershipsTable: table,
    sessionNotesTable: table,
    usersTable: table,
  };
});

vi.mock("../../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.dbUser = { id: "caller" };
    next();
  },
  requireTenant: (req: any, _res: any, next: any) => {
    req.tenant = {
      organization: { id: 1 },
      membership: { role: tenantRole },
    };
    next();
  },
}));

const { default: router } = await import("../sessionNoteReports");
const app = express();
app.use((req: any, _res, next) => {
  req.log = { error: vi.fn() };
  next();
});
app.use(router);

const rbt = {
  id: "rbt-1",
  firstName: "Rita",
  lastName: "Tech",
  email: "rita@example.com",
};
const bcba = {
  id: "bcba-1",
  firstName: "Ben",
  lastName: "Analyst",
  email: "ben@example.com",
};
const notes = [
  {
    note: {
      id: 1, organizationId: 1, clientId: 10, therapistId: "rbt-1",
      authorRole: "rbt",
      sessionDate: "2025-01-10", content: "complete", targetsAddressed: "target",
      nextSteps: "continue", billingCodes: '[" 97153 ","97153"]', signature: " signed ",
    },
    learnerId: 10,
    learnerName: "Learner One",
    author: rbt,
    currentAuthorRole: "rbt",
    authorStatus: "active",
  },
  {
    note: {
      id: 2, organizationId: 1, clientId: 11, therapistId: "bcba-1",
      authorRole: "bcba",
      sessionDate: "2025-01-20", content: " ", targetsAddressed: null,
      nextSteps: "", billingCodes: '["97155"]', signature: " ",
    },
    learnerId: 11,
    learnerName: "Learner Two",
    author: bcba,
    currentAuthorRole: "bcba",
    authorStatus: "active",
  },
];

function queueReport(noteRows = notes) {
  selectQueue = [
    noteRows,
    [{ id: 10, name: "Learner One" }, { id: 11, name: "Learner Two" }],
  ];
}

beforeEach(() => {
  tenantRole = "org_admin";
  selectQueue = [];
});

describe("GET /reports/session-notes", () => {
  it.each(["org_admin", "admin", "bcba"])("allows %s users", async (role) => {
    tenantRole = role;
    queueReport([]);
    expect((await request(app).get("/reports/session-notes")).status).toBe(200);
  });

  it("denies RBT users", async () => {
    tenantRole = "rbt";
    const response = await request(app).get("/reports/session-notes");
    expect(response.status).toBe(403);
    expect(selectQueue).toEqual([]);
  });

  it("returns tenant-scoped rows, normalized codes, totals, and filter options", async () => {
    // The DB mock represents the result after all explicit organization
    // predicates have excluded a foreign-tenant note.
    queueReport(notes);
    const response = await request(app).get("/reports/session-notes");
    expect(response.status).toBe(200);
    expect(response.body.rows).toHaveLength(2);
    expect(response.body.rows[1].billingCodes).toEqual(["97153"]);
    expect(response.body.totals).toEqual({
      notes: 2,
      unsigned: 1,
      missingDocumentation: 1,
      distinctLearners: 2,
    });
    expect(response.body.filterOptions.rbts).toEqual([{ id: "rbt-1", name: "Rita Tech" }]);
    expect(response.body.filterOptions.bcbas).toEqual([{ id: "bcba-1", name: "Ben Analyst" }]);
    expect(JSON.stringify(response.body)).not.toContain("foreign");
  });

  it("applies inclusive dates, learner, actor-role, and note-type filters", async () => {
    queueReport(notes);
    const rbtResponse = await request(app).get(
      "/reports/session-notes?dateFrom=2025-01-10&dateTo=2025-01-10"
      + "&learnerId=10&rbtId=rbt-1&noteType=97153",
    );
    expect(rbtResponse.status).toBe(200);
    expect(rbtResponse.body.rows.map((row: { id: number }) => row.id)).toEqual([1]);

    queueReport(notes);
    const bcbaResponse = await request(app).get(
      "/reports/session-notes?bcbaId=bcba-1&noteType=97155",
    );
    expect(bcbaResponse.status).toBe(200);
    expect(bcbaResponse.body.rows.map((row: { id: number }) => row.id)).toEqual([2]);
  });

  it("classifies codes outside the supported set as other", async () => {
    const other = structuredClone(notes[0]);
    other.note.billingCodes = '["H0032"]';
    queueReport([other]);
    const response = await request(app).get("/reports/session-notes?noteType=other");
    expect(response.status).toBe(200);
    expect(response.body.rows[0].noteType).toBe("other");
  });

  it("keeps deactivated staff available for historical filtering", async () => {
    const historical = structuredClone(notes[0]);
    historical.authorStatus = "deactivated";
    selectQueue = [
      [historical],
      [{ id: 10, name: "Learner One" }],
    ];

    const response = await request(app).get(
      "/reports/session-notes?rbtId=rbt-1",
    );

    expect(response.status).toBe(200);
    expect(response.body.rows.map((row: { id: number }) => row.id)).toEqual([1]);
    expect(response.body.filterOptions.rbts).toEqual([
      { id: "rbt-1", name: "Rita Tech" },
    ]);
  });

  it("keeps a historical RBT note under RBT after the author becomes a BCBA", async () => {
    const promotedAuthorNote = structuredClone(notes[0]);
    promotedAuthorNote.note.authorRole = "rbt";
    promotedAuthorNote.currentAuthorRole = "bcba";
    queueReport([promotedAuthorNote]);

    const response = await request(app).get(
      "/reports/session-notes?rbtId=rbt-1",
    );

    expect(response.status).toBe(200);
    expect(response.body.rows[0].authorRole).toBe("rbt");
    expect(response.body.filterOptions.rbts).toEqual([
      { id: "rbt-1", name: "Rita Tech" },
    ]);
    expect(response.body.filterOptions.bcbas).toEqual([]);
  });

  it("rejects a reversed date range", async () => {
    const response = await request(app).get(
      "/reports/session-notes?dateFrom=2025-02-01&dateTo=2025-01-01",
    );
    expect(response.status).toBe(400);
    expect(selectQueue).toEqual([]);
  });
});