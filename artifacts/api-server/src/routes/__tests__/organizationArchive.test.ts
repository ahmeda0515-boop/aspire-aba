import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const state = vi.hoisted(() => ({
  isPlatform: true,
  organization: null as any,
  invitations: [] as any[],
  memberships: [] as any[],
  clerkInvitations: [] as any[],
  audits: [] as any[],
  clerkListFailure: false,
  clerkRevokeFailure: false,
  revokedClerkIds: [] as string[],
}));

const tables = vi.hoisted(() => ({
  organizations: { name: "organizations", id: "organizations.id", status: "organizations.status" },
  invitations: {
    name: "invitations",
    id: "invitations.id",
    organizationId: "invitations.organizationId",
    status: "invitations.status",
    createdAt: "invitations.createdAt",
  },
  memberships: {
    name: "memberships",
    id: "memberships.id",
    organizationId: "memberships.organizationId",
    status: "memberships.status",
  },
  audit: { name: "audit" },
}));

vi.mock("drizzle-orm", () => ({
  eq: (column: unknown, value: unknown) => ({ op: "eq", column, value }),
  inArray: (column: unknown, values: unknown[]) => ({ op: "inArray", column, values }),
  and: (...items: unknown[]) => ({ op: "and", items }),
  desc: (column: unknown) => ({ op: "desc", column }),
}));

function rowsFor(table: any) {
  if (table === tables.organizations) return state.organization ? [state.organization] : [];
  if (table === tables.invitations) return state.invitations;
  if (table === tables.memberships) return state.memberships;
  return [];
}

function makeDb() {
  const db: any = {
    select: () => ({
      from: (table: any) => ({
        where: () => {
          const rows = () => rowsFor(table);
          return {
            limit: async () => rows(),
            orderBy: async () => rows(),
            for: () => ({ limit: async () => rows() }),
            then: (resolve: any, reject: any) => Promise.resolve(rows()).then(resolve, reject),
          };
        },
        orderBy: async () => rowsFor(table),
      }),
    }),
    update: (table: any) => ({
      set: (values: any) => ({
        where: () => {
          const apply = () => {
            if (table === tables.organizations && state.organization) {
              state.organization = { ...state.organization, ...values };
            }
            if (table === tables.invitations && values.status === "revoked") {
              state.invitations = state.invitations.map((invitation) =>
                ["pending", "provisioning", "revoking"].includes(invitation.status)
                  ? { ...invitation, status: "revoked" }
                  : invitation,
              );
            }
            if (table === tables.memberships && values.status === "deactivated") {
              state.memberships = state.memberships.map((membership) => ({
                ...membership,
                status: "deactivated",
              }));
            }
          };
          return {
            returning: async () => {
              apply();
              return table === tables.organizations ? [state.organization] : [];
            },
            then: (resolve: any, reject: any) =>
              Promise.resolve().then(() => { apply(); }).then(resolve, reject),
          };
        },
      }),
    }),
    insert: (table: any) => ({
      values: async (values: any) => {
        if (table === tables.audit) state.audits.push(values);
      },
    }),
    transaction: async (fn: any) => fn(db),
  };
  return db;
}

vi.mock("@workspace/db", () => ({
  db: makeDb(),
  organizationsTable: tables.organizations,
  organizationInvitationsTable: tables.invitations,
  organizationMembershipsTable: tables.memberships,
  organizationAuditTable: tables.audit,
  organizationLicensingAdministratorsTable: {},
  clientsTable: {},
  clinicSettingsTable: {},
  complianceAuditTable: {},
  eidbiDirectHoursTable: {},
  eidbiSupervisionLogsTable: {},
  programsTable: {},
  programTrialsTable: {},
  programTemplatesTable: {},
  sessionNotesTable: {},
  treatmentPlansTable: {},
  vbmappAssessmentsTable: {},
  DEFAULT_ORGANIZATION_ID: 1,
}));

vi.mock("@clerk/express", () => ({ getAuth: () => ({ userId: "platform-admin" }) }));
vi.mock("../../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.dbUser = { id: "platform-admin", firstName: "Platform", lastName: "Admin" };
    next();
  },
  requirePlatformAdmin: (_req: any, res: any, next: any) =>
    state.isPlatform ? next() : res.status(403).json({ error: "Platform administrators only." }),
}));
vi.mock("../../lib/tenant", () => ({ countActiveSeats: vi.fn(async () => 0) }));
vi.mock("../../lib/seats", () => ({ activeSeatFloor: vi.fn(async () => 0) }));
vi.mock("../../lib/invitations", () => ({
  isValidEmail: () => true,
  normalizeEmail: (email: string) => email,
  sanitizeFailureReason: () => "sanitized failure",
}));
vi.mock("../../lib/clerkInvitationService", () => ({
  actorDisplayName: () => "Platform Admin",
  createClerkInvitationForRecord: vi.fn(),
  revokeClerkInvitationById: vi.fn(),
  publicInvitation: (invitation: any) => invitation,
}));
vi.mock("../../lib/clerkConfig", () => ({
  getActiveClerkClient: () => ({
    invitations: {
      getInvitationList: async () => {
        if (state.clerkListFailure) throw new Error("Clerk list failed");
        return { data: state.clerkInvitations };
      },
      revokeInvitation: async (id: string) => {
        if (state.clerkRevokeFailure) throw new Error("Clerk revoke failed");
        state.revokedClerkIds.push(id);
        state.clerkInvitations = state.clerkInvitations.filter((invitation) => invitation.id !== id);
      },
    },
  }),
}));

const { default: router } = await import("../platformOrganizations");
const app = express();
app.use(express.json());
app.use((req: any, _res, next) => {
  req.log = { warn: vi.fn() };
  next();
});
app.use("/", router);

beforeEach(() => {
  state.isPlatform = true;
  state.organization = {
    id: 22,
    name: "Archive Clinic",
    status: "active",
    seatLimit: 3,
    isSample: false,
    deletionStartedAt: null,
    archiveStartedAt: null,
    archivedAt: null,
    archivedByUserId: null,
    createdAt: new Date("2026-08-23T12:00:00.000Z"),
  };
  state.invitations = [{ id: 31, organizationId: 22, status: "pending", clerkInvitationId: "clerk-31" }];
  state.memberships = [{ id: 1, organizationId: 22, status: "active" }, { id: 2, organizationId: 22, status: "pending" }];
  state.clerkInvitations = [{
    id: "clerk-31",
    status: "pending",
    publicMetadata: { organizationId: 22 },
  }];
  state.audits = [];
  state.clerkListFailure = false;
  state.clerkRevokeFailure = false;
  state.revokedClerkIds = [];
});

describe("POST /platform/organizations/:orgId/archive", () => {
  it("denies non-platform administrators", async () => {
    state.isPlatform = false;
    expect((await request(app).post("/platform/organizations/22/archive")
      .send({ confirmationName: "Archive Clinic" })).status).toBe(403);
  });

  it("requires the exact organization name", async () => {
    const response = await request(app).post("/platform/organizations/22/archive")
      .send({ confirmationName: "archive clinic" });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe("organization_name_mismatch");
    expect(state.organization.status).toBe("active");
  });

  it("never archives Aspire's operating organization", async () => {
    state.organization = {
      ...state.organization,
      id: 1,
      name: "Aspire Operations",
    };

    const response = await request(app).post("/platform/organizations/1/archive")
      .send({ confirmationName: "Aspire Operations" });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("operating_organization_cannot_be_archived");
    expect(state.organization.status).toBe("active");
    expect(state.revokedClerkIds).toEqual([]);
    expect(state.audits).toEqual([]);
  });

  it("archives while retaining records, revoking invitations and deactivating memberships", async () => {
    const response = await request(app).post("/platform/organizations/22/archive")
      .send({ confirmationName: "Archive Clinic" });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: 22,
      name: "Archive Clinic",
      status: "archived",
      seatLimit: 3,
      isSample: false,
      isOperatingOrganization: false,
      activeSeats: 0,
      createdAt: "2026-08-23T12:00:00.000Z",
    });
    expect(state.revokedClerkIds).toEqual(["clerk-31"]);
    expect(state.invitations[0].status).toBe("revoked");
    expect(state.memberships.map((membership) => membership.status)).toEqual(["deactivated", "deactivated"]);
    expect(state.organization).toMatchObject({
      status: "archived",
      archiveStartedAt: null,
      archivedByUserId: "platform-admin",
    });
    expect(state.audits).toContainEqual(expect.objectContaining({
      eventType: "organization_archived",
      afterState: expect.objectContaining({
        revokedInvitationCount: 1,
        deactivatedMembershipCount: 2,
      }),
    }));
  });

  it("is idempotent when already archived", async () => {
    state.organization.status = "archived";
    state.organization.archivedAt = new Date();
    const response = await request(app).post("/platform/organizations/22/archive")
      .send({ confirmationName: "Archive Clinic" });
    expect(response.status).toBe(200);
    expect(response.body.alreadyArchived).toBe(true);
    expect(response.body).toMatchObject({
      seatLimit: 3,
      isSample: false,
      isOperatingOrganization: false,
      activeSeats: 0,
      createdAt: "2026-08-23T12:00:00.000Z",
    });
    expect(state.revokedClerkIds).toEqual([]);
    expect(state.audits).toEqual([]);
  });

  it("clears the archive marker and leaves the organization active when Clerk cleanup fails", async () => {
    state.clerkRevokeFailure = true;
    const response = await request(app).post("/platform/organizations/22/archive")
      .send({ confirmationName: "Archive Clinic" });
    expect(response.status).toBe(502);
    expect(response.body.code).toBe("invitation_revocation_failed");
    expect(state.organization.status).toBe("active");
    expect(state.organization.archiveStartedAt).toBeNull();
    expect(state.memberships[0].status).toBe("active");
    expect(state.invitations[0].status).toBe("pending");
  });
});