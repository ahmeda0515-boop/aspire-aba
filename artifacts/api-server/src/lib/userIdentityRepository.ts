import { count, eq, sql } from "drizzle-orm";
import {
  clerkUserIdentityLinksTable,
  db,
  platformAdminsTable,
  usersTable,
  type User,
} from "@workspace/db";
import { lockPlatformAdminSet } from "./platformAdminLock";

export type IdentityLinkMethod =
  | "legacy_claim"
  | "verified_email"
  | "provisioned"
  | "migration";

export interface StoredIdentityFields {
  email: string;
  firstName: string | null;
  lastName: string | null;
  profileImageUrl: string | null;
}

export const CLERK_IDENTITY_REFRESH_INTERVAL_MS = 15 * 60 * 1000;

export function clerkIdentityNeedsRefresh(
  user: Pick<User, "email" | "firstName" | "lastName" | "clerkIdentitySyncedAt">,
  now = new Date(),
): boolean {
  if (user.email == null || (user.firstName == null && user.lastName == null)) {
    return true;
  }
  if (user.clerkIdentitySyncedAt == null) return true;
  return now.getTime() - user.clerkIdentitySyncedAt.getTime()
    >= CLERK_IDENTITY_REFRESH_INTERVAL_MS;
}

export async function findUserByClerkUserId(
  clerkUserId: string,
): Promise<User | null> {
  const [row] = await db
    .select({ user: usersTable })
    .from(clerkUserIdentityLinksTable)
    .innerJoin(
      usersTable,
      eq(clerkUserIdentityLinksTable.userId, usersTable.id),
    )
    .where(eq(clerkUserIdentityLinksTable.clerkUserId, clerkUserId))
    .limit(1);
  return row?.user ?? null;
}

export async function findClerkUserIdByUserId(
  userId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ clerkUserId: clerkUserIdentityLinksTable.clerkUserId })
    .from(clerkUserIdentityLinksTable)
    .where(eq(clerkUserIdentityLinksTable.userId, userId))
    .limit(1);
  return row?.clerkUserId ?? null;
}

export async function findUserById(userId: string): Promise<User | null> {
  const [user] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  return user ?? null;
}

export async function findUsersByNormalizedEmail(
  normalizedEmail: string,
): Promise<User[]> {
  return db
    .select()
    .from(usersTable)
    .where(sql`lower(${usersTable.email}) = ${normalizedEmail}`)
    .limit(2);
}

export async function linkClerkUserIdentity(args: {
  clerkUserId: string;
  userId: string;
  linkMethod: IdentityLinkMethod;
}): Promise<boolean> {
  const [inserted] = await db
    .insert(clerkUserIdentityLinksTable)
    .values(args)
    .onConflictDoNothing()
    .returning({ userId: clerkUserIdentityLinksTable.userId });

  if (inserted) return inserted.userId === args.userId;

  const [existing] = await db
    .select({ userId: clerkUserIdentityLinksTable.userId })
    .from(clerkUserIdentityLinksTable)
    .where(eq(clerkUserIdentityLinksTable.clerkUserId, args.clerkUserId))
    .limit(1);
  return existing?.userId === args.userId;
}

export async function createLocalUser(args: {
  identity: StoredIdentityFields;
  role: string;
  status: string;
}): Promise<{ user: User | null; created: boolean }> {
  const [inserted] = await db
    .insert(usersTable)
    .values({
      email: args.identity.email,
      firstName: args.identity.firstName,
      lastName: args.identity.lastName,
      profileImageUrl: args.identity.profileImageUrl,
      clerkIdentitySyncedAt: new Date(),
      role: args.role,
      status: args.status,
    })
    .onConflictDoNothing({ target: usersTable.email })
    .returning();

  if (inserted) return { user: inserted, created: true };

  const matches = await findUsersByNormalizedEmail(args.identity.email);
  return {
    user: matches.length === 1 ? matches[0] : null,
    created: false,
  };
}

export async function syncLocalUserIdentity(
  user: User,
  identity: StoredIdentityFields,
): Promise<User> {
  const patch: Partial<typeof usersTable.$inferInsert> = {
    clerkIdentitySyncedAt: new Date(),
  };
  const normalizedEmail = identity.email.trim().toLowerCase();
  if ((user.email?.trim().toLowerCase() ?? null) !== normalizedEmail) {
    // Do not turn a legacy account with no stored email into a duplicate of a
    // different historical account. The Clerk subject link is sufficient to
    // preserve this account through the tenant migration; an old email can
    // remain when the current Clerk address is already claimed elsewhere.
    const emailMatches = await findUsersByNormalizedEmail(normalizedEmail);
    if (
      emailMatches.length === 0 ||
      emailMatches.every((match) => match.id === user.id)
    ) {
      patch.email = normalizedEmail;
    }
  }
  if (identity.firstName != null && user.firstName !== identity.firstName) {
    patch.firstName = identity.firstName;
  }
  if (identity.lastName != null && user.lastName !== identity.lastName) {
    patch.lastName = identity.lastName;
  }
  if (
    identity.profileImageUrl != null &&
    user.profileImageUrl !== identity.profileImageUrl
  ) {
    patch.profileImageUrl = identity.profileImageUrl;
  }

  let updated: User | undefined;
  try {
    [updated] = await db
      .update(usersTable)
      .set(patch)
      .where(eq(usersTable.id, user.id))
      .returning();
  } catch (error: unknown) {
    const isUniqueConflict =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "23505";
    if (!isUniqueConflict || patch.email === undefined) throw error;

    // Another identity may have claimed the email after our conflict check.
    // Preserve the old local email while still refreshing the other fields.
    const { email: _conflictingEmail, ...retryPatch } = patch;
    [updated] = await db
      .update(usersTable)
      .set(retryPatch)
      .where(eq(usersTable.id, user.id))
      .returning();
  }
  return updated ?? user;
}

export async function countLocalUsers(): Promise<number> {
  const [{ value }] = await db
    .select({ value: count() })
    .from(usersTable);
  return Number(value);
}

export async function ensurePlatformAdminRecord(
  user: User,
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockPlatformAdminSet(tx);
    await tx
      .insert(platformAdminsTable)
      .values({ userId: user.id, email: user.email })
      .onConflictDoNothing();
  });
}
