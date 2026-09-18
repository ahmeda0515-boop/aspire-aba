import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  bindFails: true,
  recoveryWriteFails: false,
  revokeFails: false,
  invitationList: [] as any[],
  createInvitation: vi.fn(async () => ({
    id: "clerk_inv_42",
    status: "pending",
  })),
  revokeInvitation: vi.fn(async () => undefined),
}));

const tables = vi.hoisted(() => ({
  organizations: {
    id: "organizations.id",
    status: "organizations.status",
    deletionStartedAt: "organizations.deletion_started_at",
    archiveStartedAt: "organizations.archive_started_at",
  },
  invitations: {
    id: "organization_invitations.id",
  },
  audit: {},
}));

vi.mock("drizzle-orm", () => ({
  eq: (...args: unknown[]) => ({ op: "eq", args }),
  sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
    strings,
    values,
  }),
}));

let organizationState = {
  id: 22,
  status: "active",
  deletionStartedAt: null as Date | null,
  archiveStartedAt: null as Date | null,
};

function organizationSelect() {
  return {
    from: () => ({
      where: () => ({
        for: () => ({
          limit: async () => [organizationState],
        }),
      }),
    }),
  };
}

function recoveryUpdate() {
  return {
    set: (values: Record<string, unknown>) => ({
      where: () => ({
        returning: async () => {
          if (state.recoveryWriteFails) {
            throw new Error("recovery database unavailable");
          }
          return [{ ...invitation, ...values }];
        },
      }),
    }),
  };
}

function transactionUpdate() {
  return {
    set: (values: Record<string, unknown>) => ({
      where: () => ({
        returning: async () => {
          if (state.bindFails && values.clerkInvitationId) {
            throw new Error("bind transaction aborted");
          }
          return [{ ...invitation, ...values }];
        },
      }),
    }),
  };
}

const db = vi.hoisted(() => ({
  transaction: async (callback: (tx: any) => Promise<any>) => {
    return callback({
      select: organizationSelect,
      update: transactionUpdate,
      insert: () => ({ values: async () => undefined }),
      execute: async () => [],
    });
  },
  update: recoveryUpdate,
}));

vi.mock("@workspace/db", () => ({
  db,
  organizationsTable: tables.organizations,
  organizationInvitationsTable: tables.invitations,
  organizationAuditTable: tables.audit,
}));

vi.mock("../clerkConfig", () => ({
  getActiveClerkClient: () => ({
    invitations: {
      createInvitation: state.createInvitation,
      revokeInvitation: state.revokeInvitation,
      getInvitationList: vi.fn(async () => ({ data: state.invitationList })),
    },
  }),
}));

const { createClerkInvitationForRecord } = await import(
  "../clerkInvitationService"
);

const invitation = {
  id: 42,
  organizationId: 22,
  email: "sample@example.com",
  role: "org_admin",
  intendedBtLevel: null,
  status: "pending",
  invitedByUserId: "actor-1",
  acceptedMembershipId: null,
  clerkInvitationId: null,
  expiresAt: null,
  acceptedAt: null,
  failureReason: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const actor = {
  id: "actor-1",
  email: "admin@example.com",
  firstName: "Platform",
  lastName: "Admin",
};

describe("createClerkInvitationForRecord recovery", () => {
  beforeEach(() => {
    organizationState = {
      id: 22,
      status: "active",
      deletionStartedAt: null,
      archiveStartedAt: null,
    };
    state.bindFails = true;
    state.recoveryWriteFails = false;
    state.revokeFails = false;
    state.invitationList = [];
    state.createInvitation.mockClear();
    state.revokeInvitation.mockReset();
    state.revokeInvitation.mockImplementation(async () => {
      if (state.revokeFails) throw new Error("Clerk unavailable");
    });
  });

  it("does not create a Clerk invitation after archival has started", async () => {
    organizationState = { ...organizationState, archiveStartedAt: new Date() };

    const result = await createClerkInvitationForRecord(invitation as any, actor);

    expect(result.status).toBe("revoked");
    expect(state.createInvitation).not.toHaveBeenCalled();
  });

  it("revokes the Clerk invitation if its database bind transaction aborts", async () => {
    const result = await createClerkInvitationForRecord(invitation, actor);

    expect(state.revokeInvitation).toHaveBeenCalledWith("clerk_inv_42");
    expect(result.status).toBe("revoked");
    expect(result.clerkInvitationId).toBe("clerk_inv_42");
  });

  it("preserves a fail-closed pending state when compensation and recovery persistence both fail", async () => {
    state.revokeFails = true;
    state.recoveryWriteFails = true;

    const result = await createClerkInvitationForRecord(invitation, actor);

    expect(state.revokeInvitation).toHaveBeenCalledWith("clerk_inv_42");
    expect(result.status).toBe("pending");
    expect(result.clerkInvitationId).toBeNull();
  });

  it("stores the Clerk id in a fail-closed pending state when compensation fails", async () => {
    state.revokeFails = true;

    const result = await createClerkInvitationForRecord(invitation, actor);

    expect(result.status).toBe("pending");
    expect(result.clerkInvitationId).toBe("clerk_inv_42");
  });

  it("reuses a Clerk invitation already bound by local metadata instead of creating a duplicate", async () => {
    state.bindFails = false;
    state.invitationList = [
      {
        id: "clerk_inv_existing",
        status: "pending",
        emailAddress: "sample@example.com",
        publicMetadata: { invitationId: 42 },
      },
    ];

    const result = await createClerkInvitationForRecord(invitation, actor);

    expect(state.createInvitation).not.toHaveBeenCalled();
    expect(result.status).toBe("pending");
    expect(result.clerkInvitationId).toBe("clerk_inv_existing");
  });
});