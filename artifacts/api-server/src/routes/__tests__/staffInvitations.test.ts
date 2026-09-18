/**
 * Tests for staff invitation routes (org-admin invites BCBA / RBT).
 *
 * Covers:
 *  - Non-admins are denied (requireOrgAdmin gate).
 *  - Input validation: email format, valid role, btLevel required for rbt.
 *  - Duplicate pending invitation for same email+org returns 409.
 *  - Successful BCBA invitation calls Clerk and stores metadata only.
 *  - Successful RBT invitation carries intendedBtLevel into stored record.
 *  - Staff invitation authorization: only org admin can create.
 *  - Resend: accepted invitation returns 409; pending returns 409 (not idempotent);
 *    failed/expired returns 201 with fresh invitation.
 *
 * Clerk invitation service is mocked to stay focused on route logic.
 */

import { vi, describe, it, expect, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

// ─── Mock state ────────────────────────────────────────────────────────────────

let createClerkResult: any = {
  id: "clerk_inv_staff_1",
  status: "pending",
};
let createClerkFails = false;

const captured: {
  clerkInvocations: any[];
  invitationInserts: any[];
  auditInserts: any[];
  invitationUpdates: any[];
} = { clerkInvocations: [], invitationInserts: [], auditInserts: [], invitationUpdates: [] };

let existingPendingInvitation: any = null;  // simulate DB returning a pending invitation
let existingInvitationForResend: any = null; // for resend tests
let pendingInvitationLookupResults: any[] | null = null;

// ─── Mocks ────────────────────────────────────────────────────────────────────

vi.mock("../../lib/clerkInvitationService", () => ({
  createClerkInvitationForRecord: async (inv: any, _actor: any) => {
    captured.clerkInvocations.push(inv);
    if (createClerkFails) {
      return { ...inv, status: "failed", failureReason: "clerk error (sanitized)" };
    }
    return { ...inv, status: "pending", clerkInvitationId: createClerkResult.id };
  },
  revokeClerkInvitationById: vi.fn().mockResolvedValue(true),
  publicInvitation: (inv: any) => ({
    id: inv.id,
    organizationId: inv.organizationId,
    email: inv.email,
    role: inv.role,
    status: inv.status,
    failureReason: inv.failureReason ?? null,
    expiresAt: inv.expiresAt ?? null,
    acceptedAt: inv.acceptedAt ?? null,
    createdAt: inv.createdAt ?? new Date(),
  }),
  actorDisplayName: (actor: any) =>
    [actor.firstName, actor.lastName].filter(Boolean).join(" ") || actor.id,
}));

vi.mock("../../lib/invitations", () => ({
  isValidEmail: (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),
  normalizeEmail: (email: string) => email.toLowerCase().trim(),
}));

const orgInvitationsTable = { __t: "org_invitations" };
const orgAuditTable = { __t: "org_audit" };

vi.mock("@workspace/db", () => {
  function makeDb(): any {
    return {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: () => {
              const result = pendingInvitationLookupResults
                ? pendingInvitationLookupResults.shift()
                : existingPendingInvitation;
              return Promise.resolve(result ? [result] : []);
            },
            orderBy: () => Promise.resolve(existingInvitationForResend ? [existingInvitationForResend] : []),
          }),
          orderBy: () => Promise.resolve(existingInvitationForResend ? [existingInvitationForResend] : []),
        }),
      }),
      transaction: async (fn: any) => fn(makeDb()),
      execute: async () => [],
      insert: (table: any) => ({
        values: (v: any) => {
          if (table === orgInvitationsTable) captured.invitationInserts.push(v);
          if (table === orgAuditTable) captured.auditInserts.push(v);
          const row = { id: 20, ...v };
          return {
            returning: () => Promise.resolve([row]),
            then: (res: any) => Promise.resolve([row]).then(res),
          };
        },
      }),
      update: (_table: any) => ({
        set: (v: any) => {
          captured.invitationUpdates.push(v);
          return {
            where: () => ({
              returning: () => Promise.resolve([{ id: existingInvitationForResend?.id ?? 5, ...v }]),
            }),
          };
        },
      }),
    };
  }
  const db = makeDb();
  return {
    db,
    organizationInvitationsTable: orgInvitationsTable,
    organizationAuditTable: orgAuditTable,
  };
});

let callerRole = "org_admin";

vi.mock("../../lib/rbac", () => ({
  requireOrgAdmin: (req: any, res: any, next: any) =>
    ["org_admin", "admin"].includes(req.tenant?.membership?.role)
      ? next()
      : res.status(403).json({ error: "Admins only" }),
}));

vi.mock("../../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.dbUser = { id: "org-admin-1", firstName: "Alice", lastName: "Admin", email: "alice@org.com" };
    next();
  },
  requireTenant: (req: any, _res: any, next: any) => {
    req.tenant = {
      organization: { id: 3, name: "Test Org", status: "active" },
      membership: { id: 1, role: callerRole, status: "active", organizationId: 3 },
    };
    req.log = { warn: vi.fn(), info: vi.fn() };
    next();
  },
}));

const { default: staffInvRouter } = await import("../staffInvitations");

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/", staffInvRouter);
  return app;
}
const app = buildApp();

beforeEach(() => {
  captured.clerkInvocations = [];
  captured.invitationInserts = [];
  captured.auditInserts = [];
  captured.invitationUpdates = [];
  existingPendingInvitation = null;
  existingInvitationForResend = null;
  pendingInvitationLookupResults = null;
  createClerkFails = false;
  callerRole = "org_admin";
});

// ─── Authorization ────────────────────────────────────────────────────────────

describe("staff invitation authorization", () => {
  it("denies non-admin callers (BCBA) with 403", async () => {
    callerRole = "bcba";
    const res = await request(app)
      .post("/invitations/staff")
      .send({ email: "jane@org.com", role: "bcba" });
    expect(res.status).toBe(403);
  });

  it("allows org_admin to create a staff invitation", async () => {
    callerRole = "org_admin";
    const res = await request(app)
      .post("/invitations/staff")
      .send({ email: "jane@org.com", role: "bcba" });
    expect(res.status).toBe(201);
  });
});

// ─── Input validation ─────────────────────────────────────────────────────────

describe("POST /invitations/staff validation", () => {
  it("rejects invalid email", async () => {
    const res = await request(app)
      .post("/invitations/staff")
      .send({ email: "not-an-email", role: "bcba" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/email/i);
  });

  it("rejects invalid role (admin not allowed)", async () => {
    const res = await request(app)
      .post("/invitations/staff")
      .send({ email: "jane@org.com", role: "admin" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/role/i);
  });

  it("rejects rbt without btLevel", async () => {
    const res = await request(app)
      .post("/invitations/staff")
      .send({ email: "jane@org.com", role: "rbt" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/btLevel/i);
  });

  it("rejects rbt with invalid btLevel", async () => {
    const res = await request(app)
      .post("/invitations/staff")
      .send({ email: "jane@org.com", role: "rbt", btLevel: "3" });
    expect(res.status).toBe(400);
  });

  it("accepts bcba without btLevel", async () => {
    const res = await request(app)
      .post("/invitations/staff")
      .send({ email: "jane@org.com", role: "bcba" });
    expect(res.status).toBe(201);
  });
});

// ─── Duplicate prevention ─────────────────────────────────────────────────────

describe("POST /invitations/staff duplicate prevention", () => {
  it("returns 409 when a pending invitation already exists for this email", async () => {
    existingPendingInvitation = { id: 15, email: "jane@org.com", status: "pending", organizationId: 3 };
    const res = await request(app)
      .post("/invitations/staff")
      .send({ email: "jane@org.com", role: "bcba" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("duplicate_pending_invitation");
  });

  it("rechecks after acquiring the stable email lock before inserting", async () => {
    pendingInvitationLookupResults = [
      null,
      { id: 16, email: "race@org.com", status: "pending", organizationId: 3 },
    ];

    const res = await request(app)
      .post("/invitations/staff")
      .send({ email: "race@org.com", role: "bcba" });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("duplicate_pending_invitation");
    expect(captured.invitationInserts).toHaveLength(0);
    expect(captured.clerkInvocations).toHaveLength(0);
  });
});

// ─── BCBA invitation ──────────────────────────────────────────────────────────

describe("POST /invitations/staff BCBA", () => {
  it("creates a bcba invitation, calls Clerk, returns metadata only (no clerkInvitationId)", async () => {
    const res = await request(app)
      .post("/invitations/staff")
      .send({ email: "Jane@Org.com", role: "bcba" });
    expect(res.status).toBe(201);
    expect(captured.invitationInserts[0]?.status).toBe("pending");
    expect(res.body.invitation.email).toBe("jane@org.com"); // normalized
    expect(res.body.invitation.role).toBe("bcba");
    expect(captured.clerkInvocations).toHaveLength(1);
    expect(res.body.invitation).not.toHaveProperty("clerkInvitationId");
  });

  it("writes an audit row with staffInvitationCreated event", async () => {
    await request(app)
      .post("/invitations/staff")
      .send({ email: "jane2@org.com", role: "bcba" });
    const audit = captured.auditInserts.find((a) => a.eventType === "staff_invitation_created");
    expect(audit).toBeDefined();
    expect(audit.organizationId).toBe(3);
  });
});

// ─── RBT invitation ───────────────────────────────────────────────────────────

describe("POST /invitations/staff RBT", () => {
  it("stores intendedBtLevel on the invitation insert", async () => {
    const res = await request(app)
      .post("/invitations/staff")
      .send({ email: "rbt@org.com", role: "rbt", btLevel: "2" });
    expect(res.status).toBe(201);
    const insert = captured.invitationInserts[0];
    expect(insert.intendedBtLevel).toBe("2");
  });
});

// ─── GET /invitations/staff ───────────────────────────────────────────────────

describe("GET /invitations/staff", () => {
  it("returns an invitations array", async () => {
    const res = await request(app).get("/invitations/staff");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.invitations)).toBe(true);
  });
});

// ─── Resend ───────────────────────────────────────────────────────────────────

describe("POST /invitations/staff/:id/resend", () => {
  it("returns 404 when the invitation is not in the current org", async () => {
    // existingInvitationForResend is null → lookup returns empty → 404
    const res = await request(app).post("/invitations/staff/99/resend");
    expect(res.status).toBe(404);
  });

  it("returns 409 when the invitation is already accepted", async () => {
    existingInvitationForResend = {
      id: 5, organizationId: 3, email: "jane@org.com", role: "bcba", status: "accepted",
    };
    // The mock select().from().where().limit() should return this row.
    existingPendingInvitation = existingInvitationForResend;
    const res = await request(app).post("/invitations/staff/5/resend");
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/accepted/i);
  });

  it("returns 409 when the invitation is still pending (use resend only for failed/expired/revoked)", async () => {
    existingInvitationForResend = {
      id: 5, organizationId: 3, email: "jane@org.com", role: "bcba", status: "pending",
    };
    existingPendingInvitation = existingInvitationForResend;
    const res = await request(app).post("/invitations/staff/5/resend");
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/pending/i);
  });

  it("resends a failed invitation, creates new invitation record, calls Clerk", async () => {
    existingInvitationForResend = {
      id: 5, organizationId: 3, email: "jane@org.com", role: "bcba",
      status: "failed", clerkInvitationId: null,
    };
    existingPendingInvitation = existingInvitationForResend;
    const res = await request(app).post("/invitations/staff/5/resend");
    expect(res.status).toBe(201);
    expect(captured.invitationInserts.at(-1)?.status).toBe("pending");
    expect(captured.clerkInvocations).toHaveLength(1);
  });
});
