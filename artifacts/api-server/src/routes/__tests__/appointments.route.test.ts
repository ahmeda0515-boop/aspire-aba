import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@workspace/db", () => ({
  db: {},
  appointmentServiceTypes: [
    "direct_therapy",
    "bcba_supervision",
    "caregiver_training",
    "assessment",
    "treatment_planning",
    "team_meeting",
    "observation",
    "direction",
    "other",
  ],
  appointmentParticipantsTable: {},
  appointmentsTable: {},
  clientsTable: {},
  learnerAssignmentsTable: {},
  organizationMembershipsTable: {},
  usersTable: {},
}));

vi.mock("../../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.dbUser = { id: "admin-1" };
    next();
  },
  requireTenant: (req: any, _res: any, next: any) => {
    req.tenant = {
      organization: { id: 7 },
      membership: { role: "org_admin" },
    };
    next();
  },
}));

vi.mock("../../lib/rbac", () => ({
  canAccessLearner: vi.fn(async () => true),
  isPrivileged: vi.fn(() => true),
  requireTenantBcbaOrAdmin: (_req: any, _res: any, next: any) => next(),
}));

const { default: appointmentsRouter } = await import("../appointments");

const app = express();
app.use(express.json());
app.use(appointmentsRouter);

const validBody = {
  learnerId: 4,
  serviceType: "caregiver_training",
  title: "Caregiver training",
  startsAt: "2026-07-01T09:00:00Z",
  endsAt: "2026-07-01T10:00:00Z",
  timezone: "America/Chicago",
  participantIds: ["user-1"],
  recurrence: "none",
};

describe("appointment routes reject invalid scheduling requests before persistence", () => {
  beforeEach(() => vi.clearAllMocks());

  it("requires recurrenceUntil for weekly appointments", async () => {
    const response = await request(app).post("/appointments").send({
      ...validBody,
      recurrence: "weekly",
    });
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/recurrenceUntil is required/);
  });

  it("rejects appointments longer than 24 hours", async () => {
    const response = await request(app).post("/appointments").send({
      ...validBody,
      endsAt: "2026-07-02T10:00:01Z",
    });
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/24 hours/);
  });

  it("rejects more than 52 weekly occurrences", async () => {
    const response = await request(app).post("/appointments").send({
      ...validBody,
      recurrence: "weekly",
      recurrenceUntil: "2027-07-01",
    });
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/52 occurrences/);
  });
});
