import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const testState = vi.hoisted(() => ({
  organization: {
    id: 22,
    name: "Sample Clinic",
    status: "active",
    seatLimit: 3,
    isSample: true,
    deletionStartedAt: null,
  } as any,
  hasMembership: false,
  hasLearner: false,
  hasLicensingAssignment: false,
  hasAcceptedInvitation: false,
  pendingInvitations: [] as any[],
  revokeInvitation: vi.fn(async (_clerkInvitationId?: string) => undefined),
  invitationUpdates: [] as any[],
  deletedOrganizationIds: [] as number[],
}));

const tables = vi.hoisted(() => ({
  organizations: { name: "organizations", id: "organizations.id" },
  memberships: {
    name: "organization_memberships",
    id: "organization_memberships.id",
    organizationId: "organization_memberships.organization_id",
  },
  clients: {
    name: "clients",
    id: "clients.id",
    organizationId: "clients.organization_id",
  },
  licensing: {
    name: "organization_licensing_administrators",
    organizationId: "organization_licensing_administrators.organization_id",
  },
  invitations: {
    name: "organization_invitations",
    id: "organization_invitations.id",
    organizationId: "organization_invitations.organization_id",
    status: "organization_invitations.status",
    createdAt: "organization_invitations.created_at",
  },
  audit: { name: "organization_audit" },
  clinicSettings: {
    name: "clinic_settings",
    id: "clinic_settings.id",
    organizationId: "clinic_settings.organization_id",
  },
  compliance: {
    name: "compliance_audit",
    id: "compliance_audit.id",
    organizationId: "compliance_audit.organization_id",
  },
  directHours: {
    name: "eidbi_direct_hours",
    id: "eidbi_direct_hours.id",
    organizationId: "eidbi_direct_hours.organization_id",
  },
  supervision: {
    name: "eidbi_supervision_logs",
    id: "eidbi_supervision_logs.id",
    organizationId: "eidbi_supervision_logs.organization_id",
  },
  programs: {
    name: "programs",
    id: "programs.id",
    organizationId: "programs.organization_id",
  },
  trials: {
    name: "program_trials",
    id: "program_trials.id",
    organizationId: "program_trials.organization_id",
  },
  templates: {
    name: "program_templates",
    id: "program_templates.id",
    organizationId: "program_templates.organization_id",
  },
  sessionNotes: {
    name: "session_notes",
    id: "session_notes.id",
    organizationId: "session_notes.organization_id",
  },
  treatmentPlans: {
    name: "treatment_plans",
    id: "treatment_plans.id",
    organizationId: "treatment_plans.organization_id",
  },
  assessments: {
    name: "vbmapp_assessments",
    id: "vbmapp_assessments.id",
    organizationId: "vbmapp_assessments.organization_id",
  },
}));

vi.mock("drizzle-orm", () => ({
  eq: (column: unknown, value: unknown) => ({ op: "eq", column, value }),
  inArray: (column: unknown, values: unknown[]) => ({
    op: "inArray",
    column,
    values,
  }),
  and: (...items: unknown[]) => ({ op: "and", items }),
  desc: (column: unknown) => ({ op: "desc", column }),
}));

function invitationStatus(condition: any): string | undefined {
  if (condition?.op === "eq" && condition.column === tables.invitations.status) {
    return condition.value;
  }
  if (
    condition?.op === "inArray" &&
    condition.column === tables.invitations.status
  ) {
    return condition.values.includes("pending") ? "pending" : undefined;
  }
  if (condition?.op === "and") {
    return condition.items
      .map(invitationStatus)
      .find((status: string | undefined) => status !== undefined);
  }
  return undefined;
}

function rowsFor(table: any, condition?: any): any[] {
  if (table === tables.organizations) {
    return testState.organization ? [testState.organization] : [];
  }
  if (table === tables.memberships) {
    return testState.hasMembership ? [{ id: 1 }] : [];
  }
  if (table === tables.clients) {
    return testState.hasLearner ? [{ id: 2 }] : [];
  }
  if (table === tables.licensing) {
    return testState.hasLicensingAssignment ? [{ organizationId: 22 }] : [];
  }
  if (table === tables.invitations) {
    if (invitationStatus(condition) === "accepted") {
      return testState.hasAcceptedInvitation ? [{ id: 3 }] : [];
    }
    if (invitationStatus(condition) === "pending") {
      return testState.pendingInvitations;
    }
  }
  return [];
}

function makeDb() {
  const db: any = {
    insert: () => ({
      values: async () => undefined,
    }),
    select: () => ({
      from: (table: any) => ({
        where: (condition: any) => ({
          limit: async () => rowsFor(table, condition),
          orderBy: async () => rowsFor(table, condition),
          for: () => ({
            limit: async () => rowsFor(table, condition),
          }),
        }),
        orderBy: async () => rowsFor(table),
      }),
    }),
    update: (table: any) => ({
      set: (values: any) => ({
        where: () => {
          const apply = () => {
            if (table === tables.invitations) {
              testState.invitationUpdates.push(values);
              if (values.status === "revoked") {
                testState.pendingInvitations = [];
              }
            }
            if (table === tables.organizations && testState.organization) {
              testState.organization = {
                ...testState.organization,
                ...values,
              };
            }
          };
          return {
            returning: async () => {
              apply();
              return table === tables.organizations && testState.organization
                ? [testState.organization]
                : [];
            },
            then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
              Promise.resolve()
                .then(() => {
                  apply();
                  return undefined;
                })
                .then(resolve, reject),
          };
        },
      }),
    }),
    delete: (table: any) => ({
      where: async () => {
        if (table === tables.organizations) {
          testState.deletedOrganizationIds.push(testState.organization.id);
          testState.organization = null;
        }
      },
    }),
    transaction: async (fn: (tx: any) => unknown) => fn(db),
  };
  return db;
}

vi.mock("@workspace/db", () => ({
  db: makeDb(),
  organizationsTable: tables.organizations,
  organizationMembershipsTable: tables.memberships,
  clientsTable: tables.clients,
  organizationLicensingAdministratorsTable: tables.licensing,
  organizationInvitationsTable: tables.invitations,
  organizationAuditTable: tables.audit,
  clinicSettingsTable: tables.clinicSettings,
  complianceAuditTable: tables.compliance,
  eidbiDirectHoursTable: tables.directHours,
  eidbiSupervisionLogsTable: tables.supervision,
  programsTable: tables.programs,
  programTrialsTable: tables.trials,
  programTemplatesTable: tables.templates,
  sessionNotesTable: tables.sessionNotes,
  treatmentPlansTable: tables.treatmentPlans,
  vbmappAssessmentsTable: tables.assessments,
  DEFAULT_ORGANIZATION_ID: 1,
}));

vi.mock("../../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.dbUser = { id: "platform-admin", email: "platform@example.com" };
    next();
  },
  requirePlatformAdmin: (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../../lib/tenant", () => ({ countActiveSeats: vi.fn() }));
vi.mock("../../lib/seats", () => ({ activeSeatFloor: vi.fn() }));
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
      getInvitationList: vi.fn(async () => ({
        data: testState.pendingInvitations.map((invitation) => ({
          id: invitation.clerkInvitationId,
          status: invitation.clerkStatus ?? "pending",
          publicMetadata: {
            organizationId: invitation.organizationId,
            invitationId: invitation.id,
          },
        })),
        totalCount: testState.pendingInvitations.length,
      })),
      revokeInvitation: testState.revokeInvitation,
    },
  }),
}));

const { default: platformRouter } = await import("../platformOrganizations");

const app = express();
app.use(express.json());
app.use((req: any, _res, next) => {
  req.log = { warn: vi.fn() };
  next();
});
app.use("/", platformRouter);

beforeEach(() => {
  testState.organization = {
    id: 22,
    name: "Sample Clinic",
    status: "active",
    seatLimit: 3,
    isSample: true,
    deletionStartedAt: null,
  };
  testState.hasMembership = false;
  testState.hasLearner = false;
  testState.hasLicensingAssignment = false;
  testState.hasAcceptedInvitation = false;
  testState.pendingInvitations = [];
  testState.revokeInvitation.mockReset();
  testState.revokeInvitation.mockImplementation(async (clerkInvitationId?: string) => {
    testState.pendingInvitations = testState.pendingInvitations.filter(
      (invitation) =>
        invitation.clerkInvitationId !== clerkInvitationId,
    );
  });
  testState.invitationUpdates = [];
  testState.deletedOrganizationIds = [];
});

describe("DELETE /platform/organizations/:orgId", () => {
  it("never deletes Aspire's operating organization", async () => {
    testState.organization = {
      ...testState.organization,
      id: 1,
      name: "Aspire Operations",
    };

    const response = await request(app).delete("/platform/organizations/1");

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("operating_organization_protected");
    expect(testState.deletedOrganizationIds).toHaveLength(0);
  });

  it("refuses to delete a real organization even when it is otherwise empty", async () => {
    testState.organization.isSample = false;

    const response = await request(app).delete("/platform/organizations/22");

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("organization_not_sample");
    expect(testState.deletedOrganizationIds).toHaveLength(0);
  });

  it("fails closed while an invitation has unresolved provisioning", async () => {
    testState.pendingInvitations = [
      {
        id: 31,
        organizationId: 22,
        clerkInvitationId: null,
        status: "provisioning",
        createdAt: new Date(),
      },
    ];

    const response = await request(app).delete("/platform/organizations/22");

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("invitation_provisioning");
    expect(testState.revokeInvitation).not.toHaveBeenCalled();
    expect(testState.deletedOrganizationIds).toHaveLength(0);
  });

  it("refuses deletion when Clerk shows a locally revoking invitation was accepted", async () => {
    testState.pendingInvitations = [
      {
        id: 31,
        organizationId: 22,
        clerkInvitationId: "clerk-invitation-31",
        status: "revoking",
        clerkStatus: "accepted",
        createdAt: new Date(),
      },
    ];

    const response = await request(app).delete("/platform/organizations/22");

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("organization_not_empty");
    expect(testState.revokeInvitation).not.toHaveBeenCalled();
    expect(testState.deletedOrganizationIds).toHaveLength(0);
  });

  it("revokes pending Clerk invitations and deletes an empty sample organization", async () => {
    testState.pendingInvitations = [
      { id: 31, clerkInvitationId: "clerk-invitation-31" },
    ];

    const response = await request(app).delete("/platform/organizations/22");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      deletedOrganizationId: 22,
      deletedOrganizationName: "Sample Clinic",
    });
    expect(testState.revokeInvitation).toHaveBeenCalledWith("clerk-invitation-31");
    expect(testState.invitationUpdates).toContainEqual({ status: "revoked" });
    expect(testState.deletedOrganizationIds).toEqual([22]);
  });

  it("refuses to delete an organization that has members", async () => {
    testState.hasMembership = true;

    const response = await request(app).delete("/platform/organizations/22");

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("organization_not_empty");
    expect(testState.revokeInvitation).not.toHaveBeenCalled();
    expect(testState.deletedOrganizationIds).toHaveLength(0);
  });

  it("refuses to delete an organization with a private licensing assignment", async () => {
    testState.hasLicensingAssignment = true;

    const response = await request(app).delete("/platform/organizations/22");

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("organization_not_empty");
    expect(testState.deletedOrganizationIds).toHaveLength(0);
  });

  it("keeps the organization when Clerk cannot release a pending invitation", async () => {
    testState.pendingInvitations = [
      { id: 31, clerkInvitationId: "clerk-invitation-31" },
    ];
    testState.revokeInvitation.mockRejectedValueOnce(new Error("Clerk unavailable"));

    const response = await request(app).delete("/platform/organizations/22");

    expect(response.status).toBe(502);
    expect(response.body.code).toBe("invitation_revocation_failed");
    expect(testState.deletedOrganizationIds).toHaveLength(0);
  });
});

describe("POST /platform/organizations/:orgId/mark-sample", () => {
  it("never converts Aspire's operating organization into sample data", async () => {
    testState.organization = {
      ...testState.organization,
      id: 1,
      name: "Aspire Operations",
      isSample: false,
    };

    const response = await request(app)
      .post("/platform/organizations/1/mark-sample")
      .send({ confirmationName: "Aspire Operations" });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("operating_organization_protected");
    expect(testState.organization.isSample).toBe(false);
  });

  it("requires the exact organization name before marking empty data as sample", async () => {
    testState.organization.isSample = false;

    const response = await request(app)
      .post("/platform/organizations/22/mark-sample")
      .send({ confirmationName: "Wrong name" });

    expect(response.status).toBe(400);
    expect(response.body.code).toBe("organization_name_mismatch");
    expect(testState.organization.isSample).toBe(false);
  });

  it("marks an empty organization as sample after exact-name confirmation", async () => {
    testState.organization.isSample = false;

    const response = await request(app)
      .post("/platform/organizations/22/mark-sample")
      .send({ confirmationName: "Sample Clinic" });

    expect(response.status).toBe(200);
    expect(response.body.isSample).toBe(true);
    expect(testState.organization.isSample).toBe(true);
  });
});