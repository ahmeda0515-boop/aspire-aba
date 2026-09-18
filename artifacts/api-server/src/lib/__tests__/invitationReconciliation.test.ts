import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  candidates: [] as any[],
  reconcile: vi.fn(async (invitation: any) => ({
    ...invitation,
    status: "pending",
  })),
}));

const invitationsTable = vi.hoisted(() => ({
  status: "organization_invitations.status",
  clerkInvitationId: "organization_invitations.clerk_invitation_id",
  updatedAt: "organization_invitations.updated_at",
}));

vi.mock("drizzle-orm", () => ({
  and: (...args: unknown[]) => ({ op: "and", args }),
  asc: (value: unknown) => ({ op: "asc", value }),
  eq: (...args: unknown[]) => ({ op: "eq", args }),
  lt: (...args: unknown[]) => ({ op: "lt", args }),
}));

vi.mock("@workspace/db", () => ({
  organizationInvitationsTable: invitationsTable,
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: async () => state.candidates,
          }),
        }),
      }),
    }),
  },
}));

vi.mock("../clerkInvitationService", () => ({
  createClerkInvitationForRecord: state.reconcile,
}));

vi.mock("../logger", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

const { reconcileStaleInvitations } = await import(
  "../invitationReconciliation"
);

const staleInvitation = {
  id: 42,
  organizationId: 7,
  email: "admin@example.com",
  role: "org_admin",
  intendedBtLevel: null,
  status: "pending",
  invitedByUserId: "actor-1",
  acceptedMembershipId: null,
  clerkInvitationId: "clerk_inv_42",
  expiresAt: null,
  acceptedAt: null,
  failureReason: "Prior compensation could not be confirmed.",
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

describe("stale invitation reconciliation", () => {
  beforeEach(() => {
    state.candidates = [];
    state.reconcile.mockClear();
  });

  it("reconciles a stale pending invitation even when it already has a Clerk id", async () => {
    state.candidates = [staleInvitation];

    await reconcileStaleInvitations({ staleAfterMs: 0 });

    expect(state.reconcile).toHaveBeenCalledTimes(1);
    expect(state.reconcile).toHaveBeenCalledWith(
      staleInvitation,
      expect.objectContaining({ id: "actor-1" }),
    );
  });

  it("coalesces overlapping reconciliation passes", async () => {
    let release: (() => void) | undefined;
    state.candidates = [staleInvitation];
    state.reconcile.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve(staleInvitation);
        }),
    );

    const first = reconcileStaleInvitations({ staleAfterMs: 0 });
    const second = reconcileStaleInvitations({ staleAfterMs: 0 });
    await vi.waitFor(() => expect(state.reconcile).toHaveBeenCalledTimes(1));
    release?.();
    await Promise.all([first, second]);

    expect(state.reconcile).toHaveBeenCalledTimes(1);
  });
});