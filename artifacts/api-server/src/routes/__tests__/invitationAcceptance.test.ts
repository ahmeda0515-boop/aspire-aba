/**
 * Tests for POST /invitations/accept — Clerk-first invitation resolution.
 *
 * Security model under test:
 *   - Clerk is queried first to find the ACCEPTED invitation for the verified email.
 *   - The stored invitation is then looked up by clerkInvitationId, NOT by email.
 *   - The request body cannot establish org, role, or email.
 *
 * Covers:
 *  - No accepted Clerk invitation → 409 clerk_invitation_not_accepted.
 *  - No matching stored invitation for the Clerk id → 404 no_pending_invitation.
 *  - Email not verified → 403 email_not_verified.
 *  - Email mismatch between stored invitation and verified email → 403.
 *  - Two pending invitations for the same email across different orgs:
 *      only the one matching the accepted Clerk invitation id is bound.
 *  - Accepted Clerk invitation for second resend (old id revoked, new id accepted):
 *      the revoked row is not used; the fresh pending row is bound.
 *  - Cross-org rejection (existing membership in different org) → 409.
 *  - Same-org idempotency (already active in same org) → 200 without seat.
 *  - Seat-full → 423 license_full.
 *  - Double-accept race (locked invitation no longer pending) → 409.
 *  - intendedBtLevel applied from invitation to membership.
 *  - Clerk expiresAt persisted on stored invitation.
 */

import { vi, describe, it, expect, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

// ─── Controllable mock state ──────────────────────────────────────────────────

let clerkEmail: string | null = "jane@org.com";
let clerkEmailVerified = true;

/**
 * Clerk invitations list returned by getInvitationList.
 * Each entry: { id, status, emailAddress, createdAt?, expiresAt? }
 */
let clerkInvitationsList: any[] = [
  { id: "clerk_inv_1", status: "accepted", emailAddress: "jane@org.com", createdAt: 1000 },
];
let clerkInvitationPages: any[][] | null = null;
let clerkInvitationListRequests: any[] = [];

/**
 * The stored invitation returned by DB lookup by clerkInvitationId.
 * null = no matching row found.
 */
let storedInvitationByClerkId: any = {
  id: 10,
  organizationId: 5,
  email: "jane@org.com",
  role: "bcba",
  status: "pending",
  clerkInvitationId: "clerk_inv_1",
  intendedBtLevel: null,
  expiresAt: null,
};
/** Sequential results for top-level local invitation lookups, when needed. */
let storedInvitationLookupResults: (any | null)[] | null = null;

/** What the FOR UPDATE re-read returns. null = use storedInvitationByClerkId. */
let lockedInvitation: any | null = null;

/** Existing membership for the user. null = none. */
let existingMembership: any | null = null;
let priorOrganizationStatus = "active";

let seatOk = true;
let seatFailureReason = "license_full";

const captured: {
  membershipInserts: any[];
  membershipUpdates: any[];
  invitationUpdates: any[];
  auditInserts: any[];
} = { membershipInserts: [], membershipUpdates: [], invitationUpdates: [], auditInserts: [] };

// ─── Mocks ────────────────────────────────────────────────────────────────────

vi.mock("@clerk/express", () => ({
  getAuth: () => ({ userId: "u-jane" }),
}));

vi.mock("../../lib/clerkConfig", () => ({
  getActiveClerkClient: () => ({
    users: {
      getUser: async () => ({
        emailAddresses: [
          {
            id: "email-1",
            emailAddress: clerkEmail,
            verification: { status: clerkEmailVerified ? "verified" : "unverified" },
          },
        ],
        primaryEmailAddressId: "email-1",
      }),
    },
    invitations: {
      getInvitationList: async (args: any) => {
        clerkInvitationListRequests.push(args);
        const page = Math.floor((args.offset ?? 0) / (args.limit ?? 100));
        const data = clerkInvitationPages
          ? (clerkInvitationPages[page] ?? [])
          : page === 0
            ? clerkInvitationsList
            : [];
        return {
          data,
          ...(clerkInvitationPages
            ? { totalCount: clerkInvitationPages.reduce((total, entries) => total + entries.length, 0) }
            : {}),
        };
      },
    },
  }),
}));

vi.mock("../../lib/seats", () => ({
  reserveSeat: async (_tx: any, _orgId: number) =>
    seatOk ? { ok: true } : { ok: false, reason: seatFailureReason },
}));

vi.mock("../../lib/invitations", () => ({
  normalizeEmail: (email: string) => email.toLowerCase().trim(),
}));

const invitationsTable = { __t: "invitations" };
const membershipsTable = { __t: "memberships" };
const auditTable = { __t: "audit" };
const organizationsTable = { __t: "organizations" };

vi.mock("@workspace/db", () => {
  function buildTx(): any {
    return {
      select: () => ({
        from: (table: any) => ({
          where: () => ({
            for: () => ({
              limit: () => {
                if (table === invitationsTable) {
                  const locked = lockedInvitation ?? storedInvitationByClerkId;
                  return Promise.resolve(locked ? [locked] : []);
                }
                if (table === membershipsTable) {
                  return Promise.resolve(existingMembership ? [existingMembership] : []);
                }
                if (table === organizationsTable && existingMembership) {
                  return Promise.resolve([{
                    id: existingMembership.organizationId,
                    status: priorOrganizationStatus,
                  }]);
                }
                return Promise.resolve([]);
              },
            }),
            limit: () => Promise.resolve(existingMembership ? [existingMembership] : []),
          }),
        }),
      }),
      update: (table: any) => ({
        set: (v: any) => ({
          where: () => {
            if (table === membershipsTable) captured.membershipUpdates.push(v);
            if (table === invitationsTable) captured.invitationUpdates.push(v);
            const result = [{ id: 50, ...v }];
            const p: any = Promise.resolve(result);
            p.returning = () => Promise.resolve(result);
            return p;
          },
        }),
      }),
      insert: (table: any) => ({
        values: (v: any) => {
          if (table === membershipsTable) captured.membershipInserts.push(v);
          if (table === auditTable) captured.auditInserts.push(v);
          return {
            returning: () => Promise.resolve([{ id: 50, ...v }]),
            then: (res: any) => Promise.resolve([{ id: 50, ...v }]).then(res),
          };
        },
      }),
    };
  }

  function buildDb(): any {
    return {
      transaction: async (fn: any) => fn(buildTx()),
      update: (table: any) => ({
        set: (v: any) => ({
          where: () => {
            if (table === invitationsTable) captured.invitationUpdates.push(v);
            const result = [{ id: storedInvitationByClerkId?.id ?? 10, ...v }];
            const p: any = Promise.resolve(result);
            p.returning = () => Promise.resolve(result);
            return p;
          },
        }),
      }),
      select: () => ({
        from: () => ({
          where: () => ({
            // Top-level select by clerkInvitationId + status = "pending"
            limit: () => {
              const invitation = storedInvitationLookupResults
                ? storedInvitationLookupResults.shift()
                : storedInvitationByClerkId;
              return Promise.resolve(invitation ? [invitation] : []);
            },
          }),
        }),
      }),
    };
  }

  return {
    db: buildDb(),
    organizationInvitationsTable: invitationsTable,
    organizationMembershipsTable: membershipsTable,
    organizationAuditTable: auditTable,
    organizationsTable,
  };
});

vi.mock("../../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.dbUser = { id: "u-jane", email: "jane@org.com", firstName: "Jane", lastName: "Doe" };
    next();
  },
}));

const { default: acceptanceRouter } = await import("../invitationAcceptance");

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/", acceptanceRouter);
  return app;
}
const app = buildApp();

function resetState() {
  clerkEmail = "jane@org.com";
  clerkEmailVerified = true;
  clerkInvitationsList = [
    { id: "clerk_inv_1", status: "accepted", emailAddress: "jane@org.com", createdAt: 1000 },
  ];
  clerkInvitationPages = null;
  clerkInvitationListRequests = [];
  storedInvitationByClerkId = {
    id: 10,
    organizationId: 5,
    email: "jane@org.com",
    role: "bcba",
    status: "pending",
    clerkInvitationId: "clerk_inv_1",
    intendedBtLevel: null,
    expiresAt: null,
  };
  storedInvitationLookupResults = null;
  lockedInvitation = null;
  existingMembership = null;
  priorOrganizationStatus = "active";
  seatOk = true;
  seatFailureReason = "license_full";
  captured.membershipInserts = [];
  captured.membershipUpdates = [];
  captured.invitationUpdates = [];
  captured.auditInserts = [];
}

beforeEach(resetState);

// ─── Email not verified ───────────────────────────────────────────────────────

describe("POST /invitations/accept — email not verified", () => {
  it("returns 403 when the Clerk email is not verified", async () => {
    clerkEmailVerified = false;
    const res = await request(app).post("/invitations/accept");
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("email_not_verified");
  });
});

// ─── No accepted Clerk invitation ─────────────────────────────────────────────

describe("POST /invitations/accept — no accepted Clerk invitation", () => {
  it("returns 409 when Clerk has no accepted invitation for the verified email", async () => {
    clerkInvitationsList = []; // No entries at all
    const res = await request(app).post("/invitations/accept");
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("clerk_invitation_not_accepted");
  });

  it("returns 409 when Clerk invitation exists but is still pending (not accepted)", async () => {
    clerkInvitationsList = [
      { id: "clerk_inv_1", status: "pending", emailAddress: "jane@org.com", createdAt: 1000 },
    ];
    const res = await request(app).post("/invitations/accept");
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("clerk_invitation_not_accepted");
  });

  it("returns 409 when Clerk invitation is for a different email (normalized mismatch)", async () => {
    // Clerk returns an accepted invitation but for a different address.
    clerkInvitationsList = [
      { id: "clerk_inv_x", status: "accepted", emailAddress: "other@org.com", createdAt: 1000 },
    ];
    const res = await request(app).post("/invitations/accept");
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("clerk_invitation_not_accepted");
  });
});

// ─── No matching stored invitation ───────────────────────────────────────────

describe("POST /invitations/accept — no matching stored invitation", () => {
  it("returns 404 when no stored pending invitation has the accepted Clerk invitation id", async () => {
    storedInvitationByClerkId = null; // DB returns nothing for this clerkInvitationId
    const res = await request(app).post("/invitations/accept");
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("no_pending_invitation");
  });
});

// ─── Email mismatch ───────────────────────────────────────────────────────────

describe("POST /invitations/accept — email mismatch", () => {
  it("returns 403 when stored invitation email does not match verified email", async () => {
    // Clerk accepted invitation matches, but stored row has a different email
    // (should not happen in practice, but must be rejected defensively).
    storedInvitationByClerkId = {
      ...storedInvitationByClerkId,
      email: "someone.else@org.com",
    };
    const res = await request(app).post("/invitations/accept");
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("email_mismatch");
  });
});

// ─── Two pending invitations for same email across different orgs ─────────────

describe("POST /invitations/accept — multi-org disambiguation", () => {
  it("binds only the invitation matching the accepted Clerk id (org 5, not org 7)", async () => {
    // Two Clerk invitations exist: one accepted (org 5), one still pending (org 7).
    clerkInvitationsList = [
      { id: "clerk_inv_org5", status: "accepted", emailAddress: "jane@org.com", createdAt: 2000 },
      { id: "clerk_inv_org7", status: "pending", emailAddress: "jane@org.com", createdAt: 1000 },
    ];
    // storedInvitationByClerkId simulates what DB returns when looking up clerk_inv_org5.
    storedInvitationByClerkId = {
      id: 10,
      organizationId: 5,
      email: "jane@org.com",
      role: "bcba",
      status: "pending",
      clerkInvitationId: "clerk_inv_org5",
      intendedBtLevel: null,
      expiresAt: null,
    };
    const res = await request(app).post("/invitations/accept");
    expect(res.status).toBe(200);
    expect(res.body.organizationId).toBe(5); // org 5, not org 7
    expect(captured.membershipInserts[0].organizationId).toBe(5);
  });

  it("returns 409 when only the org-7 Clerk invitation is accepted but org-5's is pending", async () => {
    // User accepted org-7 invitation; org-5 is still pending.
    clerkInvitationsList = [
      { id: "clerk_inv_org7", status: "accepted", emailAddress: "jane@org.com", createdAt: 2000 },
      { id: "clerk_inv_org5", status: "pending", emailAddress: "jane@org.com", createdAt: 1000 },
    ];
    // DB returns null for clerk_inv_org7 (no pending row for that id).
    storedInvitationByClerkId = null;
    const res = await request(app).post("/invitations/accept");
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("no_pending_invitation");
  });
});

// ─── Resend: old revoked id vs. new accepted id ───────────────────────────────

describe("POST /invitations/accept — resend history", () => {
  it("binds the fresh invitation (new Clerk id) not the superseded revoked row", async () => {
    // After a resend: old clerk_inv_1 is revoked, new clerk_inv_2 is accepted.
    clerkInvitationsList = [
      { id: "clerk_inv_2", status: "accepted", emailAddress: "jane@org.com", createdAt: 3000 },
      { id: "clerk_inv_1", status: "revoked", emailAddress: "jane@org.com", createdAt: 1000 },
    ];
    // DB lookup by clerk_inv_2 returns the fresh pending row.
    storedInvitationByClerkId = {
      id: 20,
      organizationId: 5,
      email: "jane@org.com",
      role: "bcba",
      status: "pending",
      clerkInvitationId: "clerk_inv_2",
      intendedBtLevel: null,
      expiresAt: null,
    };
    const res = await request(app).post("/invitations/accept");
    expect(res.status).toBe(200);
    // The membership was created (not the old revoked invitation's org).
    expect(captured.membershipInserts).toHaveLength(1);
  });

  it("returns 404 when user tries to accept the old revoked Clerk invitation id", async () => {
    // Clerk only reports the revoked invitation as accepted (impossible in practice
    // but we guard against it: status is "revoked", not "accepted").
    clerkInvitationsList = [
      { id: "clerk_inv_1", status: "revoked", emailAddress: "jane@org.com", createdAt: 1000 },
    ];
    const res = await request(app).post("/invitations/accept");
    // No accepted invitation found.
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("clerk_invitation_not_accepted");
  });
});

// ─── Durable Clerk lookup ─────────────────────────────────────────────────────

describe("POST /invitations/accept — durable Clerk lookup", () => {
  it("finds an accepted exact-email invitation on a later bounded Clerk page", async () => {
    clerkInvitationPages = [
      Array.from({ length: 100 }, (_, index) => ({
        id: `other_${index}`,
        status: "accepted",
        emailAddress: `other-${index}@org.com`,
        createdAt: 2_000 + index,
      })),
      [{ id: "clerk_inv_1", status: "accepted", emailAddress: " JANE@ORG.COM ", createdAt: 1_000 }],
    ];

    const res = await request(app).post("/invitations/accept");

    expect(res.status).toBe(200);
    expect(clerkInvitationListRequests).toHaveLength(2);
    expect(clerkInvitationListRequests).toEqual([
      expect.objectContaining({ query: "jane@org.com", limit: 100, offset: 0 }),
      expect.objectContaining({ query: "jane@org.com", limit: 100, offset: 100 }),
    ]);
  });

  it("uses an older accepted invitation with a local pending row when the newest is orphaned", async () => {
    const olderPendingInvitation = {
      ...storedInvitationByClerkId,
      id: 11,
      organizationId: 7,
      clerkInvitationId: "clerk_inv_older",
    };
    clerkInvitationsList = [
      { id: "clerk_inv_newer_orphan", status: "accepted", emailAddress: "jane@org.com", createdAt: 2_000 },
      { id: "clerk_inv_older", status: "accepted", emailAddress: "jane@org.com", createdAt: 1_000 },
    ];
    storedInvitationByClerkId = olderPendingInvitation;
    storedInvitationLookupResults = [null, olderPendingInvitation];

    const res = await request(app).post("/invitations/accept");

    expect(res.status).toBe(200);
    expect(res.body.organizationId).toBe(7);
    expect(captured.membershipInserts[0].organizationId).toBe(7);
  });
});

// ─── Successful acceptance ────────────────────────────────────────────────────

describe("POST /invitations/accept — success", () => {
  it("creates membership with the invited role and org from the stored invitation", async () => {
    const res = await request(app).post("/invitations/accept");
    expect(res.status).toBe(200);
    expect(res.body.organizationId).toBe(5);
    expect(res.body.role).toBe("bcba");
    expect(res.body.status).toBe("active");
  });

  it("applies intendedBtLevel from invitation to new membership for rbt role", async () => {
    storedInvitationByClerkId = { ...storedInvitationByClerkId, role: "rbt", intendedBtLevel: "2" };
    const res = await request(app).post("/invitations/accept");
    expect(res.status).toBe(200);
    expect(captured.membershipInserts[0].btLevel).toBe("2");
  });

  it("does NOT apply btLevel for non-rbt roles even if intendedBtLevel is set", async () => {
    storedInvitationByClerkId = { ...storedInvitationByClerkId, role: "bcba", intendedBtLevel: "1" };
    const res = await request(app).post("/invitations/accept");
    expect(res.status).toBe(200);
    expect(captured.membershipInserts[0].btLevel).toBeNull();
  });

  it("persists Clerk expiresAt onto the invitation record when present", async () => {
    const futureMs = Date.now() + 86400_000;
    clerkInvitationsList = [
      {
        id: "clerk_inv_1",
        status: "accepted",
        emailAddress: "jane@org.com",
        createdAt: 1000,
        expiresAt: futureMs,
      },
    ];
    storedInvitationByClerkId = { ...storedInvitationByClerkId, expiresAt: null };
    await request(app).post("/invitations/accept");
    const expiresUpdate = captured.invitationUpdates.find((u) => u.expiresAt != null);
    expect(expiresUpdate).toBeDefined();
  });
});

// ─── Cross-org rejection ─────────────────────────────────────────────────────

describe("POST /invitations/accept — cross-org rejection", () => {
  it("returns 409 when the user already has an active membership in a different org", async () => {
    existingMembership = {
      id: 99, organizationId: 99, userId: "u-jane", role: "bcba", status: "active",
    };
    // storedInvitationByClerkId.organizationId = 5 ≠ 99
    const res = await request(app).post("/invitations/accept");
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("already_member_of_different_org");
  });

  it("reuses the single membership row when the prior organization is archived", async () => {
    existingMembership = {
      id: 99, organizationId: 99, userId: "u-jane", role: "bcba", status: "deactivated",
    };
    priorOrganizationStatus = "archived";

    const res = await request(app).post("/invitations/accept");

    expect(res.status).toBe(200);
    expect(captured.membershipInserts).toHaveLength(0);
    expect(captured.membershipUpdates).toContainEqual(expect.objectContaining({
      organizationId: 5,
      status: "active",
      role: "bcba",
    }));
    expect(captured.auditInserts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        organizationId: 99,
        eventType: "membership_reassigned_from_archived_organization",
      }),
    ]));
  });
});

// ─── Same-org idempotency ─────────────────────────────────────────────────────

describe("POST /invitations/accept — same-org idempotency", () => {
  it("returns 200 without consuming a seat when already active in the same org", async () => {
    existingMembership = {
      id: 50, organizationId: 5, userId: "u-jane", role: "bcba", status: "active",
    };
    seatOk = false; // reserveSeat would fail → verifies it is not called.
    const res = await request(app).post("/invitations/accept");
    expect(res.status).toBe(200);
    expect(captured.membershipInserts).toHaveLength(0); // no new membership created
  });
});

// ─── Seat-full ────────────────────────────────────────────────────────────────

describe("POST /invitations/accept — seat-full", () => {
  it("returns 423 license_full when the org has no available seats", async () => {
    seatOk = false;
    const res = await request(app).post("/invitations/accept");
    expect(res.status).toBe(423);
    expect(res.body.code).toBe("license_full");
  });

  it("rejects an invitation whose target organization became archived", async () => {
    seatOk = false;
    seatFailureReason = "organization_archived";
    const res = await request(app).post("/invitations/accept");
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("organization_archived");
  });
});

// ─── Double-accept race ───────────────────────────────────────────────────────

describe("POST /invitations/accept — double-accept race", () => {
  it("returns 409 invitation_not_pending when the locked row is no longer pending", async () => {
    lockedInvitation = { ...storedInvitationByClerkId, status: "accepted" };
    const res = await request(app).post("/invitations/accept");
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("invitation_not_pending");
  });
});
