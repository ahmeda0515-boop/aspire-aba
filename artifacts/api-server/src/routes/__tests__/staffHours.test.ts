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
      where: () => Promise.resolve(rows),
    };
    return chain;
  };
  return {
    db: { select },
    appointmentParticipantsTable: table,
    appointmentsTable: table,
    eidbiSupervisionLogsTable: table,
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
    req.tenant = { organization: { id: 1 }, membership: { role: tenantRole } };
    next();
  },
}));

const { default: router } = await import("../staffHours");
const app = express();
app.use(router);

const members = [
  { id: "rita", firstName: "Rita", lastName: "Tech", email: "rita@example.com", role: "rbt", status: "active" },
  { id: "bea", firstName: "Bea", lastName: "Analyst", email: "bea@example.com", role: "bcba", status: "active" },
];

const range = "/reports/staff-hours?dateFrom=2026-11-01&dateTo=2026-11-15";

beforeEach(() => {
  tenantRole = "org_admin";
  selectQueue = [];
});

describe("GET /reports/staff-hours", () => {
  it.each(["bcba", "rbt"])("is restricted to organization administrators (%s denied)", async (role) => {
    tenantRole = role;
    expect((await request(app).get(range)).status).toBe(403);
  });

  it.each([
    ["missing dates", "/reports/staff-hours"],
    ["a reversed range", "/reports/staff-hours?dateFrom=2026-11-15&dateTo=2026-11-01"],
    ["a range over 62 days", "/reports/staff-hours?dateFrom=2026-01-01&dateTo=2026-03-15"],
  ])("rejects %s", async (_label, url) => {
    expect((await request(app).get(url)).status).toBe(400);
  });

  it("combines notes, meetings and supervision per staff member", async () => {
    selectQueue = [
      members,
      [{ id: 1, therapistId: "rita", sessionDate: "2026-11-03", durationMinutes: 180, billingCodes: '["97153"]', status: "submitted" }],
      [
        // Team meeting, Nov 4 in Chicago.
        { id: 10, startsAt: "2026-11-04T15:00:00Z", endsAt: "2026-11-04T16:00:00Z", timezone: "America/Chicago", serviceType: "team_meeting", learnerId: null, status: "scheduled" },
        // Therapy session Bea attended with no note of hers.
        { id: 11, startsAt: "2026-11-03T15:00:00Z", endsAt: "2026-11-03T18:00:00Z", timezone: "America/Chicago", serviceType: "direct_therapy", learnerId: 7, status: "completed" },
        // Starts Nov 16 local time: outside the period even though it is in the widened query.
        { id: 12, startsAt: "2026-11-16T15:00:00Z", endsAt: "2026-11-16T16:00:00Z", timezone: "America/Chicago", serviceType: "team_meeting", learnerId: null, status: "scheduled" },
      ],
      [{ supervisorId: "bea", superviseeId: "rita", durationMinutes: 30 }],
      [
        { appointmentId: 10, userId: "rita" }, { appointmentId: 10, userId: "bea" },
        { appointmentId: 11, userId: "rita" }, { appointmentId: 11, userId: "bea" },
      ],
      [{ appointmentId: 11, therapistId: "rita" }],
    ];
    const response = await request(app).get(range);
    expect(response.status).toBe(200);
    const [bea, rita] = response.body.staff;
    expect(rita).toMatchObject({
      name: "Rita Tech", sessionMinutes: 180, meetingMinutes: 60, payableMinutes: 240,
      undocumentedAppointmentMinutes: 0, supervisionReceivedMinutes: 30,
    });
    expect(bea).toMatchObject({
      name: "Bea Analyst", payableMinutes: 60, undocumentedAppointmentMinutes: 180,
      undocumentedAppointmentCount: 1, supervisionGivenMinutes: 30,
    });
    expect(response.body.totals).toEqual({
      payableMinutes: 300, draftNoteMinutes: 0, undocumentedAppointmentMinutes: 180, overtimeStaff: 0,
    });
  });

  it("skips participant lookups when there are no appointments", async () => {
    selectQueue = [members, [], [], [], [{ unexpected: true }]];
    const response = await request(app).get(range);
    expect(response.status).toBe(200);
    expect(selectQueue).toHaveLength(1);
  });
});
