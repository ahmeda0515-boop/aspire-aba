import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

let platformGateAllowed = true;
let clerkVerified = true;
let clerkEmail = "owner@example.com";
let platformAdministrators = [{ userId: "owner-user" }];
let platformAdministratorUsers = [
  {
    user: {
      id: "owner-user",
      email: "owner@example.com",
      firstName: "Owner",
      lastName: "User",
    },
  },
];
let identityLinks = [{ clerkUserId: "clerk-owner" }];
let matchingOrganizations = [
  {
    id: 41,
    name: "Aspire Counseling and Consulting Services",
    status: "active",
    seatLimit: 40,
  },
];
let existingAssignment: { organizationId: number; userId: string } | null =
  null;

const insertedAssignments: any[] = [];
const insertedAudits: any[] = [];

const organizationsTable = {
  __table: "organizations",
  id: "organizations.id",
  name: "organizations.name",
};
const platformAdminsTable = {
  __table: "platform_admins",
  userId: "platform_admins.user_id",
};
const organizationLicensingAdministratorsTable = {
  __table: "organization_licensing_administrators",
  organizationId: "organization_licensing_administrators.organization_id",
};
const organizationAuditTable = { __table: "organization_audit" };
const usersTable = {
  __table: "users",
  id: "users.id",
};
const clerkUserIdentityLinksTable = {
  __table: "clerk_user_identity_links",
  clerkUserId: "clerk_user_identity_links.clerk_user_id",
  userId: "clerk_user_identity_links.user_id",
};

vi.mock("drizzle-orm", () => ({
  eq: (...args: any[]) => ({ op: "eq", args }),
}));

vi.mock("@clerk/express", () => ({
  getAuth: () => ({ userId: "clerk-owner" }),
}));

vi.mock("../../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.dbUser = {
      id: "owner-user",
      email: "owner@example.com",
      firstName: "Owner",
      lastName: "User",
    };
    next();
  },
  requirePlatformAdmin: (_req: any, res: any, next: any) => {
    if (!platformGateAllowed) {
      res.status(403).json({ error: "Platform administrators only." });
      return;
    }
    next();
  },
}));

vi.mock("../../lib/clerkConfig", () => ({
  getActiveClerkClient: () => ({
    users: {
      getUser: async () => ({
        primaryEmailAddressId: "primary",
        emailAddresses: [
          {
            id: "primary",
            emailAddress: clerkEmail,
            verification: {
              status: clerkVerified ? "verified" : "unverified",
            },
          },
        ],
      }),
    },
  }),
}));

vi.mock("../../lib/clerkInvitationService", () => ({
  actorDisplayName: () => "Owner User",
}));

vi.mock("../../lib/invitations", () => ({
  normalizeEmail: (email: string) => email.trim().toLowerCase(),
}));

vi.mock("../../lib/tenant", () => ({
  countActiveSeats: async () => 3,
}));

const { lockPlatformAdminSet } = vi.hoisted(() => ({
  lockPlatformAdminSet: vi.fn(async () => undefined),
}));
vi.mock("../../lib/platformAdminLock", () => ({
  lockPlatformAdminSet,
}));

function makeDb() {
  const db: any = {
    select: () => ({
      from: (table: any) => {
        if (table === platformAdminsTable) {
          return {
            for: async () => platformAdministrators,
            innerJoin: () => Promise.resolve(platformAdministratorUsers),
          };
        }
        if (table === organizationsTable) {
          return {
            where: () => ({
              for: async () => matchingOrganizations,
            }),
          };
        }
        if (table === clerkUserIdentityLinksTable) {
          return {
            where: async () => identityLinks,
          };
        }
        return {
          where: () => ({
            limit: async () =>
              existingAssignment ? [existingAssignment] : [],
          }),
        };
      },
    }),
    insert: (table: any) => ({
      values: async (values: any) => {
        if (table === organizationLicensingAdministratorsTable) {
          insertedAssignments.push(values);
        }
        if (table === organizationAuditTable) insertedAudits.push(values);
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
  platformAdminsTable,
  organizationLicensingAdministratorsTable,
  organizationAuditTable,
  usersTable,
  clerkUserIdentityLinksTable,
}));

const { default: licensingProvisioningRouter } = await import(
  "../licensingProvisioning"
);
const { autoProvisionPrivateLicensingWorkspace } = await import(
  "../../lib/privateLicensingProvisioning"
);

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/", licensingProvisioningRouter);
  return app;
}

const app = buildApp();

beforeEach(() => {
  platformGateAllowed = true;
  clerkVerified = true;
  clerkEmail = "owner@example.com";
  platformAdministrators = [{ userId: "owner-user" }];
  platformAdministratorUsers = [
    {
      user: {
        id: "owner-user",
        email: "owner@example.com",
        firstName: "Owner",
        lastName: "User",
      },
    },
  ];
  identityLinks = [{ clerkUserId: "clerk-owner" }];
  matchingOrganizations = [
    {
      id: 41,
      name: "Aspire Counseling and Consulting Services",
      status: "active",
      seatLimit: 40,
    },
  ];
  existingAssignment = null;
  insertedAssignments.length = 0;
  insertedAudits.length = 0;
  lockPlatformAdminSet.mockClear();
});

describe("automatic private licensing provisioning", () => {
  it("assigns the sole verified linked platform administrator without a browser session", async () => {
    const result = await autoProvisionPrivateLicensingWorkspace();

    expect(result.code).toBe("assigned");
    expect(insertedAssignments).toEqual([
      {
        organizationId: 41,
        userId: "owner-user",
        assignedByUserId: "owner-user",
      },
    ]);
    expect(insertedAudits[0].afterState).toMatchObject({
      assignedUserId: "owner-user",
      source: "backend_startup",
    });
  });

  it("does nothing when there is not exactly one platform administrator", async () => {
    platformAdministratorUsers = [
      platformAdministratorUsers[0],
      {
        user: {
          id: "other-user",
          email: "other@example.com",
          firstName: "Other",
          lastName: "User",
        },
      },
    ];

    const result = await autoProvisionPrivateLicensingWorkspace();

    expect(result.code).toBe("no_verified_candidate");
    expect(insertedAssignments).toHaveLength(0);
  });

  it("does nothing when the linked Clerk email does not match the local user", async () => {
    clerkEmail = "different@example.com";

    const result = await autoProvisionPrivateLicensingWorkspace();

    expect(result.code).toBe("no_verified_candidate");
    expect(insertedAssignments).toHaveLength(0);
  });
});

describe("private licensing provisioning", () => {
  it("rejects a caller who is not the sole platform administrator", async () => {
    platformAdministrators = [
      { userId: "owner-user" },
      { userId: "another-platform-admin" },
    ];

    const response = await request(app).post(
      "/platform/licensing/provision",
    );

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("not_sole_platform_admin");
    expect(insertedAssignments).toHaveLength(0);
    expect(lockPlatformAdminSet).toHaveBeenCalledOnce();
  });

  it("rejects an unverified or mismatched Clerk identity", async () => {
    clerkVerified = false;

    const response = await request(app).post(
      "/platform/licensing/provision",
    );

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("verified_identity_required");
    expect(insertedAssignments).toHaveLength(0);
  });

  it("refuses to choose between duplicate Aspire-named organizations", async () => {
    matchingOrganizations = [
      matchingOrganizations[0],
      { ...matchingOrganizations[0], id: 42 },
    ];

    const response = await request(app).post(
      "/platform/licensing/provision",
    );

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("organization_ambiguous");
    expect(insertedAssignments).toHaveLength(0);
  });

  it("assigns and audits only the verified sole platform administrator", async () => {
    const response = await request(app).post(
      "/platform/licensing/provision",
    );

    expect(response.status).toBe(201);
    expect(response.body.organizationId).toBe(41);
    expect(response.body.idempotent).toBe(false);
    expect(lockPlatformAdminSet).toHaveBeenCalledOnce();
    expect(insertedAssignments).toEqual([
      {
        organizationId: 41,
        userId: "owner-user",
        assignedByUserId: "owner-user",
      },
    ]);
    expect(insertedAudits[0]).toMatchObject({
      organizationId: 41,
      actorUserId: "owner-user",
      eventType: "private_licensing_administrator_assigned",
    });
  });

  it("cannot replace a workspace assigned to another user", async () => {
    existingAssignment = {
      organizationId: 41,
      userId: "another-user",
    };

    const response = await request(app).post(
      "/platform/licensing/provision",
    );

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("assigned_to_another_user");
    expect(insertedAssignments).toHaveLength(0);
  });
});