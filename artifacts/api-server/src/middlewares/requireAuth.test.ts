import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { User } from "@workspace/db";

const TEST_MANAGED_ISSUER = "https://managed-test.clerk.example";
const TEST_MANAGED_ISSUER_HASH = createHash("sha256")
  .update(TEST_MANAGED_ISSUER)
  .digest("hex");

process.env.CLERK_TRUST_LEGACY_USER_ID_CLAIM = "true";
process.env.CLERK_LEGACY_ISSUER_SHA256 = TEST_MANAGED_ISSUER_HASH;

const mocks = vi.hoisted(() => ({
  getAuth: vi.fn(),
  getClerkUser: vi.fn(),
  countLocalUsers: vi.fn(),
  createLocalUser: vi.fn(),
  ensurePlatformAdminRecord: vi.fn(),
  findUserByClerkUserId: vi.fn(),
  findUserById: vi.fn(),
  findUsersByNormalizedEmail: vi.fn(),
  linkClerkUserIdentity: vi.fn(),
  syncLocalUserIdentity: vi.fn(),
}));

vi.mock("@clerk/express", () => ({
  getAuth: mocks.getAuth,
}));

vi.mock("../lib/clerkConfig", () => ({
  getActiveClerkClient: () => ({
    users: {
      getUser: mocks.getClerkUser,
    },
  }),
}));

vi.mock("../lib/userIdentityRepository", () => ({
  clerkIdentityNeedsRefresh: (value: User) =>
    value.email == null ||
    (value.firstName == null && value.lastName == null) ||
    value.clerkIdentitySyncedAt == null ||
    Date.now() - value.clerkIdentitySyncedAt.getTime() >= 15 * 60 * 1000,
  countLocalUsers: mocks.countLocalUsers,
  createLocalUser: mocks.createLocalUser,
  ensurePlatformAdminRecord: mocks.ensurePlatformAdminRecord,
  findUserByClerkUserId: mocks.findUserByClerkUserId,
  findUserById: mocks.findUserById,
  findUsersByNormalizedEmail: mocks.findUsersByNormalizedEmail,
  linkClerkUserIdentity: mocks.linkClerkUserIdentity,
  syncLocalUserIdentity: mocks.syncLocalUserIdentity,
}));

vi.mock("../lib/tenant", () => ({
  resolveTenantContext: vi.fn(),
  isPlatformAdmin: vi.fn(),
  denyResponse: vi.fn(),
}));

vi.mock("../lib/logger", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

const { requireAuth } = await import("./requireAuth");

function user(overrides: Partial<User> = {}): User {
  return {
    id: "local-user-1",
    email: "member@example.com",
    firstName: "Test",
    lastName: "Member",
    profileImageUrl: null,
    role: "rbt",
    btLevel: null,
    credentialNumber: null,
    credentialExpiresOn: null,
    status: "active",
    clerkIdentitySyncedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function clerkUser(args: {
  email?: string;
  verified?: boolean;
} = {}) {
  const email = args.email ?? "member@example.com";
  const verified = args.verified ?? true;
  return {
    emailAddresses: [
      {
        id: "email-1",
        emailAddress: email,
        verification: { status: verified ? "verified" : "unverified" },
      },
    ],
    primaryEmailAddressId: "email-1",
    firstName: "Test",
    lastName: "Member",
    imageUrl: null,
  };
}

function responseCapture(): {
  res: Response;
  status: ReturnType<typeof vi.fn>;
  json: ReturnType<typeof vi.fn>;
} {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  return {
    res: { status, json } as unknown as Response,
    status,
    json,
  };
}

async function runMiddleware() {
  const req = {} as Request;
  const { res, status, json } = responseCapture();
  const next = vi.fn() as unknown as NextFunction;
  await requireAuth(req, res, next);
  return { req, status, json, next };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAuth.mockReturnValue({
    userId: "clerk-user-new",
    sessionClaims: {},
  });
  mocks.getClerkUser.mockResolvedValue(clerkUser());
  mocks.findUserByClerkUserId.mockResolvedValue(null);
  mocks.findUserById.mockResolvedValue(null);
  mocks.findUsersByNormalizedEmail.mockResolvedValue([]);
  mocks.linkClerkUserIdentity.mockResolvedValue(true);
  mocks.createLocalUser.mockResolvedValue({
    user: user(),
    created: true,
  });
  mocks.syncLocalUserIdentity.mockImplementation(async (value: User) => value);
  mocks.countLocalUsers.mockResolvedValue(1);
  mocks.ensurePlatformAdminRecord.mockResolvedValue(undefined);
});

describe("requireAuth identity bridge", () => {
  it("rejects a revoked or missing Clerk session without resolving identity", async () => {
    mocks.getAuth.mockReturnValue({ userId: null, sessionClaims: {} });

    const result = await runMiddleware();

    expect(result.status).toHaveBeenCalledWith(401);
    expect(result.json).toHaveBeenCalledWith({ error: "Unauthorized" });
    expect(result.next).not.toHaveBeenCalled();
    expect(mocks.findUserByClerkUserId).not.toHaveBeenCalled();
    expect(mocks.getClerkUser).not.toHaveBeenCalled();
  });

  it("uses an existing Clerk identity link without refetching identity", async () => {
    const existing = user();
    mocks.findUserByClerkUserId.mockResolvedValue(existing);

    const result = await runMiddleware();

    expect(result.next).toHaveBeenCalledOnce();
    expect(result.req.dbUser).toBe(existing);
    expect(mocks.getClerkUser).not.toHaveBeenCalled();
    expect(mocks.linkClerkUserIdentity).not.toHaveBeenCalled();
  });

  it("repairs an existing linked user whose readable identity is missing", async () => {
    const existing = user({
      email: null,
      firstName: null,
      lastName: null,
      clerkIdentitySyncedAt: new Date(),
    });
    const repaired = user();
    mocks.findUserByClerkUserId.mockResolvedValue(existing);
    mocks.syncLocalUserIdentity.mockResolvedValue(repaired);

    const result = await runMiddleware();

    expect(mocks.getClerkUser).toHaveBeenCalledWith("clerk-user-new");
    expect(mocks.syncLocalUserIdentity).toHaveBeenCalledWith(
      existing,
      expect.objectContaining({
        email: "member@example.com",
        firstName: "Test",
        lastName: "Member",
      }),
    );
    expect(result.req.dbUser).toBe(repaired);
    expect(result.next).toHaveBeenCalledOnce();
  });

  it("refreshes a complete linked identity after the freshness window", async () => {
    const existing = user({
      firstName: "Old",
      lastName: "Name",
      clerkIdentitySyncedAt: new Date(0),
    });
    const refreshed = user();
    mocks.findUserByClerkUserId.mockResolvedValue(existing);
    mocks.syncLocalUserIdentity.mockResolvedValue(refreshed);

    const result = await runMiddleware();

    expect(mocks.getClerkUser).toHaveBeenCalledWith("clerk-user-new");
    expect(mocks.syncLocalUserIdentity).toHaveBeenCalledWith(
      existing,
      expect.objectContaining({
        email: "member@example.com",
        firstName: "Test",
        lastName: "Member",
      }),
    );
    expect(result.req.dbUser).toBe(refreshed);
    expect(result.next).toHaveBeenCalledOnce();
  });

  it("backfills a link from the signed legacy local-user claim", async () => {
    const existing = user();
    mocks.getAuth.mockReturnValue({
      userId: "clerk-user-managed",
      sessionClaims: {
        iss: TEST_MANAGED_ISSUER,
        userId: existing.id,
      },
    });
    mocks.findUserById.mockResolvedValue(existing);

    const result = await runMiddleware();

    expect(result.next).toHaveBeenCalledOnce();
    expect(mocks.linkClerkUserIdentity).toHaveBeenCalledWith({
      clerkUserId: "clerk-user-managed",
      userId: existing.id,
      linkMethod: "legacy_claim",
    });
  });

  it("maps an external Clerk subject to the unique matching verified email", async () => {
    const existing = user();
    mocks.findUsersByNormalizedEmail.mockResolvedValue([existing]);

    const result = await runMiddleware();

    expect(result.next).toHaveBeenCalledOnce();
    expect(result.req.dbUser.id).toBe(existing.id);
    expect(mocks.linkClerkUserIdentity).toHaveBeenCalledWith({
      clerkUserId: "clerk-user-new",
      userId: existing.id,
      linkMethod: "verified_email",
    });
    expect(mocks.createLocalUser).not.toHaveBeenCalled();
  });

  it("provisions a stable local user for a new verified Clerk identity", async () => {
    const created = user({ id: "stable-generated-id" });
    mocks.createLocalUser.mockResolvedValue({ user: created, created: true });

    const result = await runMiddleware();

    expect(result.next).toHaveBeenCalledOnce();
    expect(result.req.dbUser.id).toBe("stable-generated-id");
    expect(mocks.createLocalUser).toHaveBeenCalledWith({
      identity: {
        email: "member@example.com",
        firstName: "Test",
        lastName: "Member",
        profileImageUrl: null,
      },
      role: "rbt",
      status: "pending",
    });
    expect(mocks.linkClerkUserIdentity).toHaveBeenCalledWith({
      clerkUserId: "clerk-user-new",
      userId: "stable-generated-id",
      linkMethod: "provisioned",
    });
  });

  it("rejects an unmapped identity without a verified email", async () => {
    mocks.getClerkUser.mockResolvedValue(
      clerkUser({ verified: false }),
    );

    const result = await runMiddleware();

    expect(result.status).toHaveBeenCalledWith(403);
    expect(result.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "email_not_verified" }),
    );
    expect(result.next).not.toHaveBeenCalled();
    expect(mocks.createLocalUser).not.toHaveBeenCalled();
  });

  it("fails closed when a Clerk subject and legacy claim point to different users", async () => {
    const existing = user();
    mocks.findUserByClerkUserId.mockResolvedValue(existing);
    mocks.getAuth.mockReturnValue({
      userId: "clerk-user-managed",
      sessionClaims: {
        iss: TEST_MANAGED_ISSUER,
        userId: "different-local-user",
      },
    });

    const result = await runMiddleware();

    expect(result.status).toHaveBeenCalledWith(409);
    expect(result.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "identity_mapping_conflict" }),
    );
    expect(result.next).not.toHaveBeenCalled();
  });

  it("does not trust a local-user claim from a different Clerk issuer", async () => {
    const existing = user();
    mocks.findUsersByNormalizedEmail.mockResolvedValue([existing]);
    mocks.getAuth.mockReturnValue({
      userId: "clerk-user-external",
      sessionClaims: {
        iss: "https://external.clerk.example",
        userId: "untrusted-local-user",
      },
    });

    const result = await runMiddleware();

    expect(result.next).toHaveBeenCalledOnce();
    expect(mocks.findUserById).not.toHaveBeenCalled();
    expect(mocks.linkClerkUserIdentity).toHaveBeenCalledWith({
      clerkUserId: "clerk-user-external",
      userId: existing.id,
      linkMethod: "verified_email",
    });
  });

  it("does not create a duplicate when Clerk identity lookup is unavailable", async () => {
    mocks.getClerkUser.mockRejectedValue(new Error("temporary failure"));

    const result = await runMiddleware();

    expect(result.status).toHaveBeenCalledWith(502);
    expect(result.next).not.toHaveBeenCalled();
    expect(mocks.createLocalUser).not.toHaveBeenCalled();
  });
});
