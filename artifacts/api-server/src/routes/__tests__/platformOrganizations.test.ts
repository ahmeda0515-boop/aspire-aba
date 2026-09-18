/**
 * Tests for the platform organization routes.
 *
 * Covers:
 *  - requirePlatformAdmin denies non-platform-admins (403).
 *  - Org creation input validation (name, seatLimit, firstAdminEmail).
 *  - Successful creation calls Clerk createInvitation with org/role metadata and
 *    stores only invitation metadata (no URLs/tokens).
 *  - A Clerk failure marks the invitation failed with a sanitized reason.
 */

import { vi, describe, it, expect, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

// ─── Controllable mock state ──────────────────────────────────────────────────

let isPlatform = true;
let createInvitationImpl: (args: any) => Promise<any> = async (args) => ({
  id: "clerk_inv_1",
  status: "pending",
  emailAddress: args.emailAddress,
});

const captured: {
  invitationInserts: any[];
  auditInserts: any[];
  invitationUpdates: any[];
  clerkCreateArgs: any[];
} = { invitationInserts: [], auditInserts: [], invitationUpdates: [], clerkCreateArgs: [] };

// Distinct table sentinels so the mock db can branch on which table is targeted.
const organizationsTable = { __t: "orgs" };
const organizationInvitationsTable = { __t: "invitations" };
const organizationAuditTable = { __t: "audit" };
const organizationMembershipsTable = { __t: "memberships" };

vi.mock("drizzle-orm", () => ({
  eq: (...args: any[]) => ({ op: "eq", args }),
  inArray: (...args: any[]) => ({ op: "inArray", args }),
  and: (...args: any[]) => ({ op: "and", args }),
  desc: (column: any) => ({ op: "desc", column }),
  sql: (strings: TemplateStringsArray, ...values: any[]) => ({ strings, values }),
}));

vi.mock("@clerk/express", () => ({
  getAuth: () => ({ userId: "admin-1" }),
}));

vi.mock("../../lib/clerkConfig", () => ({
  getActiveClerkClient: () => ({
    invitations: {
      createInvitation: (args: any) => {
        captured.clerkCreateArgs.push(args);
        return createInvitationImpl(args);
      },
      revokeInvitation: vi.fn().mockResolvedValue({}),
      getInvitationList: vi.fn().mockResolvedValue({ data: [] }),
    },
    users: { getUser: vi.fn() },
  }),
}));

vi.mock("../../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.dbUser = { id: "admin-1", firstName: "Ada", lastName: "Min", email: "a@x.com" };
    next();
  },
  requireTenant: (_req: any, _res: any, next: any) => next(),
  requirePlatformAdmin: (_req: any, res: any, next: any) =>
    isPlatform ? next() : res.status(403).json({ error: "Platform administrators only." }),
}));

vi.mock("../../lib/tenant", () => ({
  countActiveSeats: vi.fn().mockResolvedValue(0),
}));

vi.mock("../../lib/seats", () => ({
  activeSeatFloor: vi.fn().mockResolvedValue(0),
}));

// A minimal chainable insert/select/update that records values and branches by table.
function makeDb() {
  const insert = (table: any) => ({
    values: (v: any) => {
      if (table === organizationInvitationsTable) captured.invitationInserts.push(v);
      if (table === organizationAuditTable) captured.auditInserts.push(v);
      const returned =
        table === organizationsTable
          ? [{ id: 7, ...v }]
          : table === organizationInvitationsTable
            ? [{ id: 11, status: "pending", ...v }]
            : [{ id: 1, ...v }];
      return {
        returning: () => Promise.resolve(returned),
        // audit inserts are awaited without .returning()
        then: (res: any) => Promise.resolve(returned).then(res),
      };
    },
  });

  const update = (table: any) => ({
    set: (v: any) => {
      if (table === organizationInvitationsTable) captured.invitationUpdates.push(v);
      // Simulate .returning() giving back the full row: merge the last inserted
      // invitation (email/role/org) with the update patch.
      const base = captured.invitationInserts.at(-1) ?? {};
      return {
        where: () => ({
          returning: () =>
            Promise.resolve([{ id: 11, status: v.status ?? "pending", ...base, ...v }]),
        }),
      };
    },
  });

  const db: any = {
    insert,
    update,
    execute: () => Promise.resolve([]),
    select: () => ({
      from: () => ({
        where: () => ({
          limit: () => Promise.resolve([]),
          orderBy: () => Promise.resolve([]),
          for: () => ({
            limit: () =>
              Promise.resolve([
                { id: 7, deletionStartedAt: null },
              ]),
          }),
        }),
        orderBy: () => Promise.resolve([]),
      }),
    }),
    transaction: async (fn: any) => fn(db),
  };
  return db;
}

vi.mock("@workspace/db", () => ({
  db: makeDb(),
  organizationsTable,
  organizationInvitationsTable,
  organizationAuditTable,
  organizationMembershipsTable,
  usersTable: {},
}));

const { default: platformRouter } = await import("../platformOrganizations");

function buildApp() {
  const app = express();
  app.use(express.json());
  // Provide the pino-style req.log the routes reference.
  app.use((req: any, _res, next) => {
    req.log = { warn: vi.fn(), info: vi.fn(), error: vi.fn() };
    next();
  });
  app.use("/", platformRouter);
  return app;
}

const app = buildApp();

function buildComposedApp() {
  const composed = buildApp();

  // Mirrors the parent API router: platform routes are mounted before the
  // clinical routers whose pathless tenant guard rejects unattached users.
  composed.use((_req, res) =>
    res.status(403).json({
      error: "Your account is not attached to an organization. Contact your administrator.",
      code: "unattached",
    }),
  );

  return composed;
}

const composedApp = buildComposedApp();

beforeEach(() => {
  isPlatform = true;
  captured.invitationInserts = [];
  captured.auditInserts = [];
  captured.invitationUpdates = [];
  captured.clerkCreateArgs = [];
  createInvitationImpl = async (args) => ({
    id: "clerk_inv_1",
    status: "pending",
    emailAddress: args.emailAddress,
  });
});

describe("requirePlatformAdmin gate", () => {
  it("denies non-platform-admins with 403", async () => {
    isPlatform = false;
    const res = await request(app).get("/platform/organizations");
    expect(res.status).toBe(403);
  });

  it("does not apply the platform-admin gate to unrelated sibling routes", async () => {
    isPlatform = false;
    const res = await request(composedApp).get("/clinical-probe");
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("unattached");
  });
});

describe("POST /platform/organizations validation", () => {
  it("rejects a missing name", async () => {
    const res = await request(app)
      .post("/platform/organizations")
      .send({ seatLimit: 5, firstAdminEmail: "owner@org.com" });
    expect(res.status).toBe(400);
  });

  it("rejects a non-positive seatLimit", async () => {
    const res = await request(app)
      .post("/platform/organizations")
      .send({ name: "Org", seatLimit: 0, firstAdminEmail: "owner@org.com" });
    expect(res.status).toBe(400);
  });

  it("rejects an invalid firstAdminEmail", async () => {
    const res = await request(app)
      .post("/platform/organizations")
      .send({ name: "Org", seatLimit: 5, firstAdminEmail: "not-an-email" });
    expect(res.status).toBe(400);
  });
});

describe("POST /platform/organizations success", () => {
  it("reaches the platform handler before downstream tenant middleware", async () => {
    const res = await request(composedApp)
      .post("/platform/organizations")
      .send({ name: "Aspire North", seatLimit: 4, firstAdminEmail: "north@org.com" });

    expect(res.status).toBe(201);
    expect(res.body.name).toBe("Aspire North");
  });

  it("creates the org, invites the first admin via Clerk, and stores metadata only", async () => {
    const res = await request(app)
      .post("/platform/organizations")
      .send({ name: "Aspire West", seatLimit: 5, firstAdminEmail: "Owner@Org.com" });

    expect(res.status).toBe(201);
    expect(captured.invitationInserts[0]?.status).toBe("pending");
    // Clerk invitation created with org/role metadata bound server-side.
    expect(captured.clerkCreateArgs).toHaveLength(1);
    const clerkArgs = captured.clerkCreateArgs[0];
    expect(clerkArgs.emailAddress).toBe("owner@org.com"); // normalized
    expect(clerkArgs.publicMetadata.role).toBe("org_admin");
    expect(clerkArgs.publicMetadata.organizationId).toBe(7);

    // Stored invitation captured the Clerk id, not any URL/token.
    const invUpdate = captured.invitationUpdates.at(-1);
    expect(invUpdate.clerkInvitationId).toBe("clerk_inv_1");
    expect(JSON.stringify(invUpdate)).not.toMatch(/https?:\/\//);

    // Response exposes only invitation metadata.
    expect(res.body.invitation.email).toBe("owner@org.com");
    expect(res.body.invitation).not.toHaveProperty("clerkInvitationId");
  });

  it("marks the invitation failed with a sanitized reason when Clerk errors", async () => {
    createInvitationImpl = async () => {
      throw new Error("Clerk down at https://clerk.example.com/x");
    };

    const res = await request(app)
      .post("/platform/organizations")
      .send({ name: "Aspire East", seatLimit: 3, firstAdminEmail: "owner2@org.com" });

    expect(res.status).toBe(201);
    const invUpdate = captured.invitationUpdates.at(-1);
    expect(invUpdate.status).toBe("failed");
    expect(invUpdate.failureReason).toBeDefined();
    expect(invUpdate.failureReason).not.toContain("https://");
  });
});
