import { eq } from "drizzle-orm";
import {
  clerkUserIdentityLinksTable,
  db,
  organizationAuditTable,
  organizationLicensingAdministratorsTable,
  organizationsTable,
  platformAdminsTable,
  usersTable,
  type Organization,
  type User,
} from "@workspace/db";
import { getActiveClerkClient } from "./clerkConfig";
import { actorDisplayName } from "./clerkInvitationService";
import { normalizeEmail } from "./invitations";
import { logger } from "./logger";
import { lockPlatformAdminSet } from "./platformAdminLock";
import { PRIVATE_LICENSING_AUDIT_EVENTS } from "./privateLicensingAudit";

export const PRIVATE_LICENSING_ORGANIZATION_NAME =
  "Aspire Counseling and Consulting Services";

type ProvisionSuccess = {
  code: "assigned" | "already_assigned";
  organization: Organization;
};

type ProvisionFailure = {
  code:
    | "not_sole_platform_admin"
    | "organization_not_found"
    | "organization_ambiguous"
    | "assigned_to_another_user"
    | "verified_identity_required";
};

export type PrivateLicensingProvisionResult =
  | ProvisionSuccess
  | ProvisionFailure;

/**
 * Atomically creates the narrow licensing assignment for the designated
 * organization. The target is never accepted from a request body: both the
 * caller and the organization are verified server-side.
 */
export async function provisionPrivateLicensingWorkspace(
  user: User,
  verifiedClerkEmail: string | null,
  source:
    | "sole_verified_platform_administrator_provisioning"
    | "backend_startup",
): Promise<PrivateLicensingProvisionResult> {
  if (
    !verifiedClerkEmail ||
    !user.email ||
    normalizeEmail(verifiedClerkEmail) !== normalizeEmail(user.email)
  ) {
    return { code: "verified_identity_required" };
  }

  return db.transaction(async (tx) => {
    // This serializes the complete authority set with every platform-admin
    // grant, so a concurrent grant cannot invalidate the sole-admin check.
    await lockPlatformAdminSet(tx);
    const platformAdministrators = await tx
      .select({ userId: platformAdminsTable.userId })
      .from(platformAdminsTable)
      .for("update");

    if (
      platformAdministrators.length !== 1 ||
      platformAdministrators[0].userId !== user.id
    ) {
      return { code: "not_sole_platform_admin" as const };
    }

    // Ambiguity fails closed: never choose a clinic by display name when two
    // candidates exist.
    const matchingOrganizations = await tx
      .select()
      .from(organizationsTable)
      .where(eq(organizationsTable.name, PRIVATE_LICENSING_ORGANIZATION_NAME))
      .for("update");

    if (matchingOrganizations.length === 0) {
      return { code: "organization_not_found" as const };
    }
    if (matchingOrganizations.length !== 1) {
      return { code: "organization_ambiguous" as const };
    }
    const organization = matchingOrganizations[0];

    const [existing] = await tx
      .select()
      .from(organizationLicensingAdministratorsTable)
      .where(
        eq(
          organizationLicensingAdministratorsTable.organizationId,
          organization.id,
        ),
      )
      .limit(1);

    if (existing) {
      return existing.userId === user.id
        ? { code: "already_assigned" as const, organization }
        : { code: "assigned_to_another_user" as const };
    }

    await tx.insert(organizationLicensingAdministratorsTable).values({
      organizationId: organization.id,
      userId: user.id,
      assignedByUserId: user.id,
    });
    await tx.insert(organizationAuditTable).values({
      organizationId: organization.id,
      organizationName: organization.name,
      actorUserId: user.id,
      actorName: actorDisplayName(user),
      eventType: PRIVATE_LICENSING_AUDIT_EVENTS.administratorAssigned,
      afterState: {
        assignedUserId: user.id,
        source,
      },
    });

    return { code: "assigned" as const, organization };
  });
}

/**
 * Production-safe backend provisioner. This makes the initial assignment after
 * Publish without requiring a browser session, while still verifying the
 * database-authoritative sole platform administrator against Clerk.
 */
export async function autoProvisionPrivateLicensingWorkspace(): Promise<
  PrivateLicensingProvisionResult | { code: "no_verified_candidate" }
> {
  const administrators = await db
    .select({ user: usersTable })
    .from(platformAdminsTable)
    .innerJoin(usersTable, eq(usersTable.id, platformAdminsTable.userId));

  if (administrators.length !== 1) {
    return { code: "no_verified_candidate" };
  }

  const user = administrators[0].user;
  if (!user.email) return { code: "no_verified_candidate" };

  const identityLinks = await db
    .select({ clerkUserId: clerkUserIdentityLinksTable.clerkUserId })
    .from(clerkUserIdentityLinksTable)
    .where(eq(clerkUserIdentityLinksTable.userId, user.id));

  const verifiedMatchingEmails = new Set<string>();
  for (const identityLink of identityLinks) {
    try {
      const clerkUser = await getActiveClerkClient().users.getUser(
        identityLink.clerkUserId,
      );
      const primary = clerkUser.emailAddresses.find(
        (email) => email.id === clerkUser.primaryEmailAddressId,
      );
      if (
        primary?.verification?.status === "verified" &&
        normalizeEmail(primary.emailAddress) === normalizeEmail(user.email)
      ) {
        verifiedMatchingEmails.add(normalizeEmail(primary.emailAddress));
      }
    } catch {
      // A legacy identity may not exist in the active Clerk instance. Continue
      // checking the other linked identities, but never treat a failed lookup as
      // verified.
    }
  }

  if (verifiedMatchingEmails.size !== 1) {
    return { code: "no_verified_candidate" };
  }

  return provisionPrivateLicensingWorkspace(
    user,
    [...verifiedMatchingEmails][0],
    "backend_startup",
  );
}

export function startAutomaticLicensingProvisioning(): void {
  if (process.env.NODE_ENV !== "production") return;

  const retryDelaysMs = [5_000, 30_000, 120_000, 300_000];

  const scheduleRetry = (attempt: number): void => {
    const delay =
      retryDelaysMs[Math.min(attempt, retryDelaysMs.length - 1)];
    const timer = setTimeout(() => void runAttempt(attempt + 1), delay);
    timer.unref();
  };

  const runAttempt = async (attempt: number): Promise<void> => {
    try {
      const result = await autoProvisionPrivateLicensingWorkspace();
      if (result.code === "assigned") {
        logger.info(
          { organizationId: result.organization.id },
          "Private licensing workspace provisioned",
        );
        return;
      }
      if (result.code === "already_assigned") return;

      // A missing verified candidate can be transient while the database or
      // active Clerk tenant finishes becoming available after deployment.
      if (result.code === "no_verified_candidate") {
        scheduleRetry(attempt);
        return;
      }

      logger.warn(
        { code: result.code },
        "Private licensing workspace was not provisioned",
      );
    } catch (err) {
      // Replit Publish applies the production database diff before the new
      // revision is usable. Keep retrying anyway so a transient schema/Clerk/DB
      // delay never requires an administrator to return and rerun provisioning.
      if (attempt === 0 || attempt % 12 === 0) {
        logger.warn(
          { err: err instanceof Error ? err.message : "unknown error" },
          "Automatic private licensing provisioning will retry",
        );
      }
      scheduleRetry(attempt);
    }
  };

  void runAttempt(0);
}