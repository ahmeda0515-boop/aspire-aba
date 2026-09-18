import { beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@workspace/db";

const mocks = vi.hoisted(() => ({
  select: vi.fn(),
  update: vi.fn(),
  set: vi.fn(),
  where: vi.fn(),
  returning: vi.fn(),
}));

vi.mock("@workspace/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@workspace/db")>();
  return {
    ...actual,
    db: {
      select: mocks.select,
      update: mocks.update,
    },
  };
});

const { syncLocalUserIdentity } = await import("./userIdentityRepository");

function user(overrides: Partial<User> = {}): User {
  return {
    id: "legacy-user",
    email: null,
    firstName: null,
    lastName: null,
    profileImageUrl: null,
    role: "rbt",
    btLevel: null,
    credentialNumber: null,
    credentialExpiresOn: null,
    status: "active",
    clerkIdentitySyncedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function setEmailMatches(matches: User[]) {
  mocks.select.mockReturnValue({
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue(matches),
      }),
    }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.returning.mockResolvedValue([user()]);
  mocks.where.mockReturnValue({ returning: mocks.returning });
  mocks.set.mockReturnValue({ where: mocks.where });
  mocks.update.mockReturnValue({ set: mocks.set });
});

describe("syncLocalUserIdentity", () => {
  const identity = {
    email: "member@example.com",
    firstName: "Member",
    lastName: "Example",
    profileImageUrl: null,
  };

  it("does not write an updated email already owned by a different local account", async () => {
    setEmailMatches([user({ id: "existing-email-owner", email: identity.email })]);

    await syncLocalUserIdentity(user({
      email: "old@example.com",
      firstName: "Old",
      lastName: "Name",
    }), identity);

    expect(mocks.set).toHaveBeenCalledWith(
      expect.objectContaining({
        clerkIdentitySyncedAt: expect.any(Date),
        firstName: "Member",
        lastName: "Example",
      }),
    );
    expect(mocks.set.mock.calls[0][0]).not.toHaveProperty("email");
  });

  it("stores an email when no other local account uses it", async () => {
    setEmailMatches([]);

    await syncLocalUserIdentity(user(), identity);

    expect(mocks.set).toHaveBeenCalledWith(
      expect.objectContaining({ email: identity.email }),
    );
  });

  it("updates changed complete names and profile details from Clerk", async () => {
    const existing = user({
      email: identity.email,
      firstName: "Old",
      lastName: "Name",
      profileImageUrl: "https://example.com/old.png",
      clerkIdentitySyncedAt: new Date(),
    });
    mocks.returning.mockResolvedValue([existing]);

    await syncLocalUserIdentity(existing, {
      ...identity,
      profileImageUrl: "https://example.com/new.png",
    });

    expect(mocks.set).toHaveBeenCalledWith(
      expect.objectContaining({
        firstName: "Member",
        lastName: "Example",
        profileImageUrl: "https://example.com/new.png",
      }),
    );
  });

  it("still refreshes profile fields when an email is claimed concurrently", async () => {
    setEmailMatches([]);
    mocks.returning
      .mockRejectedValueOnce(Object.assign(new Error("duplicate email"), { code: "23505" }))
      .mockResolvedValueOnce([user({ firstName: "Member", lastName: "Example" })]);

    await syncLocalUserIdentity(user({
      email: "old@example.com",
      firstName: "Old",
      lastName: "Name",
    }), identity);

    expect(mocks.set).toHaveBeenCalledTimes(2);
    expect(mocks.set.mock.calls[0][0]).toEqual(
      expect.objectContaining({ email: identity.email }),
    );
    expect(mocks.set.mock.calls[1][0]).not.toHaveProperty("email");
    expect(mocks.set.mock.calls[1][0]).toEqual(
      expect.objectContaining({ firstName: "Member", lastName: "Example" }),
    );
  });
});
