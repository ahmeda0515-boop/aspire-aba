import { and, eq, inArray, isNull } from "drizzle-orm";
import { clientsTable, db, guardianAccessTable, organizationsTable, type User } from "@workspace/db";
import { normalizeEmail } from "./invitations";

export type GuardianLearner = {
  accessId: number;
  learnerId: number;
  learnerName: string;
  organizationId: number;
  organizationName: string;
  relationship: string | null;
};

type VerifiedEmailLookup = () => Promise<{ email: string | null; emailVerified: boolean } | null>;

function activeAccessQuery(where: ReturnType<typeof and>) {
  return db.select({
    accessId: guardianAccessTable.id,
    learnerId: clientsTable.id,
    learnerName: clientsTable.name,
    organizationId: organizationsTable.id,
    organizationName: organizationsTable.name,
    relationship: guardianAccessTable.relationship,
  })
    .from(guardianAccessTable)
    .innerJoin(clientsTable, and(
      eq(clientsTable.id, guardianAccessTable.learnerId),
      eq(clientsTable.organizationId, guardianAccessTable.organizationId),
    ))
    .innerJoin(organizationsTable, and(
      eq(organizationsTable.id, guardianAccessTable.organizationId),
      eq(organizationsTable.status, "active"),
    ))
    .where(where);
}

/**
 * The learners this signed-in user may see in the family portal.
 *
 * 1. Grants already bound to this user.
 * 2. Unbound grants issued to this user's email. These are bound to the user
 *    only after Clerk confirms, at that moment, that the email is the user's
 *    verified primary email. A bound grant never moves to another account,
 *    even if someone later signs up with the same address.
 *
 * Only grants in active organizations count. Fails closed: any lookup failure
 * leaves unbound grants unclaimed.
 */
export async function resolveGuardianLearners(
  user: Pick<User, "id" | "email">,
  lookupVerifiedEmail: VerifiedEmailLookup,
): Promise<GuardianLearner[]> {
  const bound = await activeAccessQuery(and(
    eq(guardianAccessTable.userId, user.id),
    eq(guardianAccessTable.status, "active"),
  ));

  if (!user.email) return bound;
  const email = normalizeEmail(user.email);
  const unbound = await activeAccessQuery(and(
    isNull(guardianAccessTable.userId),
    eq(guardianAccessTable.email, email),
    eq(guardianAccessTable.status, "active"),
  ));
  if (unbound.length === 0) return bound;

  const identity = await lookupVerifiedEmail().catch(() => null);
  if (!identity?.email || !identity.emailVerified || normalizeEmail(identity.email) !== email) {
    return bound;
  }

  // Conditional on still being unbound, so two concurrent sign-ins cannot
  // both claim the same grant.
  const claimed = await db.update(guardianAccessTable)
    .set({ userId: user.id, claimedAt: new Date() })
    .where(and(
      inArray(guardianAccessTable.id, unbound.map((row) => row.accessId)),
      isNull(guardianAccessTable.userId),
      eq(guardianAccessTable.status, "active"),
    ))
    .returning({ id: guardianAccessTable.id });
  const claimedIds = new Set(claimed.map((row) => row.id));
  return [...bound, ...unbound.filter((row) => claimedIds.has(row.accessId))];
}
