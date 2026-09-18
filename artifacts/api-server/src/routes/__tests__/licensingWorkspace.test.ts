import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

let licensed = true;
let activeSeats = 6;
let seatFloor = 6;
let organization = {
  id: 41,
  name: "Aspire Counseling and Consulting Services",
  status: "active",
  archiveStartedAt: null as Date | null,
  seatLimit: 40,
  createdAt: new Date("2026-08-23T12:00:00.000Z"),
};

const capturedAuditValues: any[] = [];
let storedAuditEvents: any[] = [];
const organizationsTable = {
  __table: "organizations",
  id: "organizations.id",
};
const organizationAuditTable = {
  __table: "organization_audit",
  id: "organization_audit.id",
  organizationId: "organization_audit.organization_id",
  organizationName: "organization_audit.organization_name",
  actorUserId: "organization_audit.actor_user_id",
  actorName: "organization_audit.actor_name",
  eventType: "organization_audit.event_type",
  beforeState: "organization_audit.before_state",
  afterState: "organization_audit.after_state",
  createdAt: "organization_audit.created_at",
};

vi.mock("drizzle-orm", () => ({
  eq: (...args: any[]) => ({ op: "eq", args }),
  desc: (column: any) => ({ op: "desc", column }),
  inArray: (column: any, values: any[]) => ({
    op: "inArray",
    column,
    values,
  }),
  and: (...args: any[]) => ({ op: "and", args }),
}));

vi.mock("../../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.dbUser = {
      id: "license-user",
      email: "license@example.com",
      firstName: "License",
      lastName: "Manager",
    };
    next();
  },
  requireLicensingWorkspace: (req: any, res: any, next: any) => {
    if (!licensed) {
      res.status(403).json({
        error: "Licensing access is not available for this account.",
        code: "licensing_access_denied",
      });
      return;
    }
    req.licensingWorkspace = {
      assignment: {
        organizationId: organization.id,
        userId: req.dbUser.id,
      },
      organization,
    };
    next();
  },
}));

vi.mock("../../lib/tenant", () => ({
  countActiveSeats: async () => activeSeats,
}));

vi.mock("../../lib/seats", () => ({
  activeSeatFloor: async () => seatFloor,
}));

vi.mock("../../lib/clerkInvitationService", () => ({
  actorDisplayName: () => "License Manager",
}));

function makeDb() {
  const db: any = {
    select: () => ({
      from: (table: any) => {
        if (table === organizationsTable) {
          return {
            where: () => ({
              for: () => ({
                limit: async () => [organization],
              }),
            }),
          };
        }
        return {
          where: (condition: any) => ({
            orderBy: () => ({
              limit: async () => {
                const inArrayCondition = condition?.args?.find(
                  (item: any) => item?.op === "inArray",
                );
                if (!inArrayCondition) return storedAuditEvents;
                return storedAuditEvents.filter((event) =>
                  inArrayCondition.values.includes(event.eventType),
                );
              },
            }),
          }),
        };
      },
    }),
    update: () => ({
      set: (values: { seatLimit: number }) => ({
        where: () => ({
          returning: async () => {
            organization = { ...organization, seatLimit: values.seatLimit };
            return [organization];
          },
        }),
      }),
    }),
    insert: (table: any) => ({
      values: async (values: any) => {
        if (table === organizationAuditTable) capturedAuditValues.push(values);
        return [];
      },
    }),
    transaction: async (fn: any) => fn(db),
  };
  return db;
}

vi.mock("@workspace/db", () => ({
  db: makeDb(),
  organizationsTable,
  organizationAuditTable,
}));

const { default: licensingWorkspaceRouter } = await import(
  "../licensingWorkspace"
);

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/", licensingWorkspaceRouter);
  return app;
}

const app = buildApp();

beforeEach(() => {
  licensed = true;
  activeSeats = 6;
  seatFloor = 6;
  organization = {
    id: 41,
    name: "Aspire Counseling and Consulting Services",
    status: "active",
    archiveStartedAt: null,
    seatLimit: 40,
    createdAt: new Date("2026-08-23T12:00:00.000Z"),
  };
  capturedAuditValues.length = 0;
  storedAuditEvents = [];
});

describe("private licensing workspace authorization and scope", () => {
  it("denies an unassigned account at the API level", async () => {
    licensed = false;
    const response = await request(app).get("/licensing/workspace");

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("licensing_access_denied");
  });

  it("always returns the server-assigned organization", async () => {
    const response = await request(app).get(
      "/licensing/workspace?organizationId=999",
    );

    expect(response.status).toBe(200);
    expect(response.body.organizationId).toBe(41);
    expect(response.body.organizationName).toBe(
      "Aspire Counseling and Consulting Services",
    );
    expect(response.body.activeSeats).toBe(6);
    expect(response.body.availableSeats).toBe(34);
  });
});

describe("private licensing workspace seat changes", () => {
  it("rejects a seat limit below current active use", async () => {
    seatFloor = 6;
    const response = await request(app)
      .patch("/licensing/workspace")
      .send({ seatLimit: 5 });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("seat_limit_below_active");
    expect(capturedAuditValues).toHaveLength(0);
  });

  it("updates the assigned organization and appends an audit event", async () => {
    const response = await request(app)
      .patch("/licensing/workspace")
      .send({ seatLimit: 45 });

    expect(response.status).toBe(200);
    expect(response.body.organizationId).toBe(41);
    expect(response.body.seatLimit).toBe(45);
    expect(capturedAuditValues).toHaveLength(1);
    expect(capturedAuditValues[0]).toMatchObject({
      organizationId: 41,
      eventType: "private_licensing_seat_limit_changed",
      beforeState: { seatLimit: 40 },
      afterState: {
        seatLimit: 45,
        source: "private_licensing_workspace",
      },
    });
  });

  it("rejects a seat change when archival starts after middleware authorization", async () => {
    organization = {
      ...organization,
      archiveStartedAt: new Date("2026-08-23T12:05:00.000Z"),
    };

    const response = await request(app)
      .patch("/licensing/workspace")
      .send({ seatLimit: 45 });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("organization_archiving");
    expect(organization.seatLimit).toBe(40);
    expect(capturedAuditValues).toHaveLength(0);
  });

  it("returns only private licensing audit events", async () => {
    storedAuditEvents = [
      {
        id: 1,
        organizationId: 41,
        organizationName: organization.name,
        actorUserId: "owner-user",
        actorName: "Owner",
        eventType: "invitation_created",
        afterState: {
          email: "staff-member@example.com",
          role: "rbt",
          btLevel: "2",
        },
        createdAt: new Date(),
      },
      {
        id: 2,
        organizationId: 41,
        organizationName: organization.name,
        actorUserId: "license-user",
        actorName: "License Manager",
        eventType: "private_licensing_seat_limit_changed",
        beforeState: { seatLimit: 40 },
        afterState: { seatLimit: 41 },
        createdAt: new Date(),
      },
    ];

    const response = await request(app).get(
      "/licensing/workspace/audit",
    );

    expect(response.status).toBe(200);
    expect(response.body.events).toHaveLength(1);
    expect(response.body.events[0].eventType).toBe(
      "private_licensing_seat_limit_changed",
    );
    expect(JSON.stringify(response.body)).not.toContain(
      "staff-member@example.com",
    );
  });
});