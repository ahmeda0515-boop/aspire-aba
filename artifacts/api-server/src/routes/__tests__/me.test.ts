/**
 * Tests for GET /me — identity + optional tenant + platform context.
 *
 * Covers:
 *  - Active tenant: returns organization/membership context + seat usage.
 *  - Unattached user: tenantState = 'unattached', tenant = null.
 *  - Pending membership: tenantState = 'pending'.
 *  - Deactivated membership: tenantState = 'deactivated'.
 *  - Org suspended: tenantState = 'org_suspended'.
 *  - Org archived: tenantState = 'org_archived'.
 *  - Platform admin flag set for platform admin users.
 *  - Does NOT require active tenant (auth-only endpoint).
 *  - Does NOT return legacy role/status.
 */

import { vi, describe, it, expect, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

// ─── Mock state ────────────────────────────────────────────────────────────────

let tenantResolution: any = {
  ok: true,
  context: {
    organization: { id: 1, name: "Test Org", status: "active", seatLimit: 5 },
    membership: { id: 1, organizationId: 1, userId: "u-1", role: "org_admin", status: "active" },
  },
};
let platformAdminResult = false;
let activeSeatCount = 2;
let licensingWorkspaceResult: any = null;

vi.mock("../../lib/tenant", () => ({
  resolveTenantContext: async (_userId: string) => tenantResolution,
  isPlatformAdmin: async (_userId: string) => platformAdminResult,
  countActiveSeats: async (_orgId: number) => activeSeatCount,
    resolveClinicalAccessFingerprint: async (_userId: string, role: string) =>
      role === "rbt" ? "rbt:10" : "organization-wide",
  resolveLicensingWorkspace: async (_userId: string) =>
    licensingWorkspaceResult,
}));

vi.mock("../../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.dbUser = {
      id: "u-1",
      email: "alice@org.com",
      firstName: "Alice",
      lastName: "Smith",
      profileImageUrl: null,
      role: "admin",    // legacy field — must NOT appear in /me response
      status: "active", // legacy field — must NOT appear in /me response
    };
    next();
  },
}));

const { default: meRouter } = await import("../me");

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/", meRouter);
  return app;
}
const app = buildApp();

beforeEach(() => {
  tenantResolution = {
    ok: true,
    context: {
      organization: { id: 1, name: "Test Org", status: "active", seatLimit: 5 },
      membership: {
        id: 1,
        organizationId: 1,
        userId: "u-1",
        role: "org_admin",
        status: "active",
        updatedAt: new Date("2026-08-31T12:00:00.000Z"),
      },
    },
  };
  platformAdminResult = false;
  activeSeatCount = 2;
  licensingWorkspaceResult = null;
});

// ─── Active tenant ────────────────────────────────────────────────────────────

describe("GET /me — active tenant", () => {
  it("returns identity + tenant context + seat usage", async () => {
    const res = await request(app).get("/me");
    expect(res.status).toBe(200);
    expect(res.body.id).toBe("u-1");
    expect(res.body.email).toBe("alice@org.com");
    expect(res.body.tenantState).toBe("active");
    expect(res.body.tenant).not.toBeNull();
    expect(res.body.tenant.organizationId).toBe(1);
    expect(res.body.tenant.organizationName).toBe("Test Org");
    expect(res.body.tenant.role).toBe("org_admin");
    expect(res.body.tenant.seatLimit).toBe(5);
    expect(res.body.tenant.activeSeats).toBe(2);
    expect(res.body.tenant.accessFingerprint)
      .toBe("2026-08-31T12:00:00.000Z:organization-wide");
  });

  it("does NOT expose legacy role or status fields", async () => {
    const res = await request(app).get("/me");
    // Legacy fields should not appear at the top level.
    expect(res.body).not.toHaveProperty("role");
    expect(res.body).not.toHaveProperty("status");
  });

  it("platform admin flag is false when user is not a platform admin", async () => {
    platformAdminResult = false;
    const res = await request(app).get("/me");
    expect(res.body.platformAdmin).toBe(false);
  });

  it("platform admin flag is true for platform admin users", async () => {
    platformAdminResult = true;
    const res = await request(app).get("/me");
    expect(res.body.platformAdmin).toBe(true);
  });

  it("returns no licensing workspace for an unassigned account", async () => {
    const res = await request(app).get("/me");
    expect(res.status).toBe(200);
    expect(res.body.licensingWorkspace).toBeNull();
  });

  it("returns only the scoped licensing descriptor for an assigned account", async () => {
    licensingWorkspaceResult = {
      assignment: { organizationId: 42, userId: "u-1" },
      organization: {
        id: 42,
        name: "Aspire Counseling and Consulting Services",
      },
    };
    const res = await request(app).get("/me");
    expect(res.status).toBe(200);
    expect(res.body.licensingWorkspace).toEqual({
      organizationId: 42,
      organizationName: "Aspire Counseling and Consulting Services",
    });
    expect(res.body.licensingWorkspace).not.toHaveProperty("seatLimit");
  });
});

// ─── Unattached user ──────────────────────────────────────────────────────────

describe("GET /me — unattached user", () => {
  beforeEach(() => {
    tenantResolution = { ok: false, reason: "unattached" };
  });

  it("returns tenantState = unattached and null tenant", async () => {
    const res = await request(app).get("/me");
    expect(res.status).toBe(200);
    expect(res.body.tenantState).toBe("unattached");
    expect(res.body.tenant).toBeNull();
  });

  it("still returns identity fields", async () => {
    const res = await request(app).get("/me");
    expect(res.body.id).toBe("u-1");
    expect(res.body.email).toBe("alice@org.com");
  });
});

// ─── Non-active tenant states ─────────────────────────────────────────────────

describe("GET /me — pending membership", () => {
  it("returns tenantState = pending", async () => {
    tenantResolution = { ok: false, reason: "pending" };
    const res = await request(app).get("/me");
    expect(res.status).toBe(200);
    expect(res.body.tenantState).toBe("pending");
    expect(res.body.tenant).toBeNull();
  });
});

describe("GET /me — deactivated membership", () => {
  it("returns tenantState = deactivated", async () => {
    tenantResolution = { ok: false, reason: "deactivated" };
    const res = await request(app).get("/me");
    expect(res.status).toBe(200);
    expect(res.body.tenantState).toBe("deactivated");
  });
});

describe("GET /me — org suspended", () => {
  it("returns tenantState = org_suspended", async () => {
    tenantResolution = { ok: false, reason: "org_suspended" };
    const res = await request(app).get("/me");
    expect(res.status).toBe(200);
    expect(res.body.tenantState).toBe("org_suspended");
  });
});

describe("GET /me — org archived", () => {
  it("returns tenantState = org_archived without tenant access", async () => {
    tenantResolution = { ok: false, reason: "org_archived" };
    const res = await request(app).get("/me");
    expect(res.status).toBe(200);
    expect(res.body.tenantState).toBe("org_archived");
    expect(res.body.tenant).toBeNull();
  });
});

// ─── Platform admin with no tenant ───────────────────────────────────────────

describe("GET /me — platform admin only (no tenant membership)", () => {
  it("returns platformAdmin = true and tenantState = unattached", async () => {
    tenantResolution = { ok: false, reason: "unattached" };
    platformAdminResult = true;
    const res = await request(app).get("/me");
    expect(res.status).toBe(200);
    expect(res.body.platformAdmin).toBe(true);
    expect(res.body.tenantState).toBe("unattached");
    expect(res.body.tenant).toBeNull();
  });
});
