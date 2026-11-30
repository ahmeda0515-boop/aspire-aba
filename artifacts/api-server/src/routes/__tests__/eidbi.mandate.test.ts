import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

let tenantRole = "bcba";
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
        result.groupBy = () => Promise.resolve(rows);
        result.orderBy = () => Promise.resolve(rows);
        return result;
      },
    };
    return chain;
  };
  return {
    db: { select },
    usersTable: table,
    organizationMembershipsTable: table,
    eidbiDirectHoursTable: table,
    eidbiSupervisionLogsTable: table,
    sessionNotesTable: table,
    clientsTable: table,
  };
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

const { default: router } = await import("../eidbi");
const app = express();
app.use(express.json());
app.use(router);

const members = [
  { id: "rita", email: "rita@example.com", firstName: "Rita", lastName: "Tech", role: "rbt" },
  { id: "sam", email: "sam@example.com", firstName: "Sam", lastName: "Tech", role: "rbt" },
  { id: "bea", email: "bea@example.com", firstName: "Bea", lastName: "BCBA", role: "bcba" },
];

beforeEach(() => {
  tenantRole = "bcba";
  selectQueue = [];
});

describe("GET /eidbi/summary", () => {
  it("derives direct hours from session notes, with manual entries taking precedence", async () => {
    selectQueue = [
      members,
      [
        { therapistId: "rita", durationMinutes: 960, billingCodes: '["97153"]', status: "submitted" },
        { therapistId: "rita", durationMinutes: 60, billingCodes: '["97153"]', status: "draft" },
        { therapistId: "sam", durationMinutes: 600, billingCodes: '["97153"]', status: "submitted" },
      ],
      [{ therapistId: "sam", total: "8.00" }],
      [{ superviseeId: "rita", totalMinutes: "60" }],
    ];
    const response = await request(app).get("/eidbi/summary?start=2026-11-01&end=2026-11-30");
    expect(response.status).toBe(200);
    expect(response.body.directServiceCodes).toEqual(["97153", "97154"]);
    expect(response.body.summary.map((row: any) => row.therapist.id)).toEqual(["rita", "sam"]);
    expect(response.body.summary[0]).toMatchObject({
      directHours: 16, directHoursSource: "notes", draftNoteHours: 1,
      supHours: 1, requiredSupHours: 1, compliant: true,
    });
    expect(response.body.summary[1]).toMatchObject({
      directHours: 8, directHoursSource: "manual", noteHours: 10, manualHours: 8,
      requiredSupHours: 0.5, compliant: false, shortfallHours: 0.5,
    });
  });

  it("returns an empty summary without querying hours when there are no RBTs", async () => {
    selectQueue = [[members[2]], [{ unexpected: true }]];
    const response = await request(app).get("/eidbi/summary?start=2026-11-01&end=2026-11-30");
    expect(response.body.summary).toEqual([]);
    expect(selectQueue).toHaveLength(1);
  });

  it.each([
    ["an invalid date", "start=2026-02-30&end=2026-03-01"],
    ["a reversed range", "start=2026-12-01&end=2026-11-01"],
    ["a range over a year", "start=2025-01-01&end=2026-06-01"],
  ])("rejects %s", async (_label, query) => {
    expect((await request(app).get(`/eidbi/summary?${query}`)).status).toBe(400);
  });

  it("is not available to RBTs", async () => {
    tenantRole = "rbt";
    expect((await request(app).get("/eidbi/summary")).status).toBe(403);
  });
});

describe("GET /eidbi/therapist/:id", () => {
  it("lists the direct-service sessions behind the hours", async () => {
    selectQueue = [
      [],
      [],
      [
        { id: 1, sessionDate: "2026-11-03", learnerId: 10, learnerName: "A", durationMinutes: 120, billingCodes: '["97153"]', status: "submitted" },
        { id: 2, sessionDate: "2026-11-04", learnerId: 10, learnerName: "A", durationMinutes: 60, billingCodes: '["97156"]', status: "submitted" },
        { id: 3, sessionDate: "2026-11-05", learnerId: 11, learnerName: "B", durationMinutes: 90, billingCodes: '["97154"]', status: "draft" },
      ],
    ];
    const response = await request(app).get("/eidbi/therapist/rita?start=2026-11-01&end=2026-11-30");
    expect(response.status).toBe(200);
    expect(response.body.directSessions).toEqual([
      { id: 1, sessionDate: "2026-11-03", learnerId: 10, learnerName: "A", durationMinutes: 120, submitted: true },
      { id: 3, sessionDate: "2026-11-05", learnerId: 11, learnerName: "B", durationMinutes: 90, submitted: false },
    ]);
  });
});
