import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

let guardianLearners: unknown[] = [];
let selectQueue: unknown[][] = [];
let lastViewedUpdates = 0;

vi.mock("@clerk/express", () => ({ getAuth: () => ({ userId: "clerk-parent" }) }));

vi.mock("@workspace/db", () => {
  const table = new Proxy({}, { get: (_target, property) => property });
  const select = () => {
    const rows = selectQueue.shift() ?? [];
    const chain: any = {
      from: () => chain,
      innerJoin: () => chain,
      where: () => {
        const result: any = Promise.resolve(rows);
        result.orderBy = () => {
          const ordered: any = Promise.resolve(rows);
          ordered.limit = () => Promise.resolve(rows);
          return ordered;
        };
        return result;
      },
    };
    return chain;
  };
  const update = () => ({ set: () => ({ where: () => { lastViewedUpdates += 1; return Promise.resolve(); } }) });
  return { db: { select, update }, ...Object.fromEntries([
    "appointmentParticipantsTable", "appointmentsTable", "guardianAccessTable", "programTrialsTable",
    "programsTable", "treatmentPlanObjectivesTable", "treatmentPlansTable", "usersTable",
  ].map((name) => [name, table])) };
});

vi.mock("../../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.dbUser = { id: "parent-1", email: "parent@example.com" };
    next();
  },
  fetchClerkIdentity: async () => ({ email: "parent@example.com", emailVerified: true }),
}));

vi.mock("../../lib/guardianAccess", () => ({
  resolveGuardianLearners: async () => guardianLearners,
}));

const { default: router } = await import("../portal");
const app = express();
app.use(router);

const access = {
  accessId: 5, learnerId: 10, learnerName: "Learner One", organizationId: 1, organizationName: "Aspire", relationship: "Mother",
};

beforeEach(() => {
  guardianLearners = [];
  selectQueue = [];
  lastViewedUpdates = 0;
});

describe("GET /portal/me", () => {
  it("lists linked learners without internal ids", async () => {
    guardianLearners = [access];
    const response = await request(app).get("/portal/me");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      learners: [{ learnerId: 10, learnerName: "Learner One", organizationName: "Aspire", relationship: "Mother" }],
    });
  });

  it("returns an empty list for a signed-in user with no grants (including staff)", async () => {
    expect((await request(app).get("/portal/me")).body).toEqual({ learners: [] });
  });
});

describe("GET /portal/learners/:id", () => {
  it("is a 404, without querying, for a learner the user has no grant for", async () => {
    guardianLearners = [access];
    selectQueue = [[{ unexpected: true }]];
    const response = await request(app).get("/portal/learners/11");
    expect(response.status).toBe(404);
    expect(selectQueue).toHaveLength(1);
    expect(lastViewedUpdates).toBe(0);
  });

  it("is a 404 for a user with no grants at all", async () => {
    expect((await request(app).get("/portal/learners/10")).status).toBe(404);
  });

  it("returns a parent-safe summary and records the view", async () => {
    guardianLearners = [access];
    selectQueue = [
      [{ id: 50, title: "Therapy", serviceType: "direct_therapy", startsAt: "2026-12-02T15:00:00Z", endsAt: "2026-12-02T18:00:00Z", timezone: "America/Chicago", location: "Clinic" }],
      [{ id: 7, name: "Request items", domain: "Mand", targetDescription: "Asks for 5 items", status: "active", masteryPct: 80, startDate: "2026-09-01", masteredDate: null }],
      [{ id: 3, effectiveDate: "2026-09-01", reviewDate: "2027-03-01", longTermGoals: "Communicate needs" }],
      [{ programId: 7, sessionDate: "2026-11-20", correct: 3, incorrect: 1, prompted: 0 }],
      [{ appointmentId: 50, firstName: "Rita", lastName: "Tech" }],
      [{ objective: "Mand for 5 items", status: "active" }],
    ];
    const response = await request(app).get("/portal/learners/10");
    expect(response.status).toBe(200);
    expect(response.body.learner).toEqual({ id: 10, name: "Learner One" });
    expect(response.body.appointments[0]).toMatchObject({ staff: ["Rita T."], location: "Clinic" });
    expect(response.body.appointments[0]).not.toHaveProperty("id");
    expect(response.body.goals[0]).toMatchObject({ name: "Request items", progress: [{ date: "2026-11-20", percentCorrect: 75 }] });
    expect(response.body.treatmentPlan).toEqual({
      effectiveDate: "2026-09-01", reviewDate: "2027-03-01", longTermGoals: "Communicate needs",
      objectives: [{ objective: "Mand for 5 items", status: "active" }],
    });
    expect(lastViewedUpdates).toBe(1);
  });

  it("returns no treatment plan when none is approved", async () => {
    guardianLearners = [access];
    selectQueue = [[], [], []];
    const response = await request(app).get("/portal/learners/10");
    expect(response.body).toMatchObject({ appointments: [], goals: [], treatmentPlan: null });
  });
});
