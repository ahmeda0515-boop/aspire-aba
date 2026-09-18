import { and, asc, count, eq } from "drizzle-orm";
import {
  db,
  organizationsTable,
  organizationMembershipsTable,
  organizationLicensingAdministratorsTable,
  learnerAssignmentsTable,
  platformAdminsTable,
  type OrganizationLicensingAdministrator,
  type Organization,
  type OrganizationMembership,
} from "@workspace/db";

/**
 * Resolved tenant context for a verified Clerk identity.
 *
 * The application database is authoritative. Nothing here is derived from
 * client-supplied organization/role/email values.
 */
export interface TenantContext {
  membership: OrganizationMembership;
  organization: Organization;
}

export interface LicensingWorkspaceContext {
  assignment: OrganizationLicensingAdministrator;
  organization: Organization;
}

/** Discriminated result of resolving tenant context for a user. */
export type TenantResolution =
  | { ok: true; context: TenantContext }
  | { ok: false; reason: TenantDenyReason };

/**
 * Why a user cannot access clinical routes. Maps to a distinct HTTP response so
 * the client can show the right message.
 */
export type TenantDenyReason =
  | "unattached" // no membership row at all
  | "deactivated" // membership.status = 'deactivated'
  | "pending" // membership.status = 'pending' (awaiting approval)
  | "org_suspended" // organization.status = 'suspended'
  | "org_archived"; // organization.status = 'archived'

/**
 * Resolve the single active membership + active organization for a user.
 *
 * Business rule: one organization per user (unique index on user_id). We select
 * the single membership row and validate its status and its organization's
 * status. No trust is placed in legacy users.role / users.status.
 */
export async function resolveTenantContext(
  userId: string,
): Promise<TenantResolution> {
  const [row] = await db
    .select({
      membership: organizationMembershipsTable,
      organization: organizationsTable,
    })
    .from(organizationMembershipsTable)
    .innerJoin(
      organizationsTable,
      eq(organizationsTable.id, organizationMembershipsTable.organizationId),
    )
    .where(eq(organizationMembershipsTable.userId, userId))
    .limit(1);

  if (!row) {
    return { ok: false, reason: "unattached" };
  }

  if (row.organization.status === "archived") {
    return { ok: false, reason: "org_archived" };
  }
  if (row.membership.status === "deactivated") {
    return { ok: false, reason: "deactivated" };
  }
  if (row.membership.status === "pending") {
    return { ok: false, reason: "pending" };
  }
  if (row.organization.status === "suspended") {
    return { ok: false, reason: "org_suspended" };
  }

  return {
    ok: true,
    context: { membership: row.membership, organization: row.organization },
  };
}

/** True when the user holds platform-administration authority (DB-authoritative). */
export async function isPlatformAdmin(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ userId: platformAdminsTable.userId })
    .from(platformAdminsTable)
    .where(eq(platformAdminsTable.userId, userId))
    .limit(1);
  return !!row;
}

/**
 * Resolve a private, organization-scoped licensing workspace. This authority is
 * intentionally independent from tenant membership, so it never grants access
 * to clinical routes or records.
 */
export async function resolveLicensingWorkspace(
  userId: string,
): Promise<LicensingWorkspaceContext | null> {
  if (!(await isPlatformAdmin(userId))) return null;

  const [row] = await db
    .select({
      assignment: organizationLicensingAdministratorsTable,
      organization: organizationsTable,
    })
    .from(organizationLicensingAdministratorsTable)
    .innerJoin(
      organizationsTable,
      eq(
        organizationsTable.id,
        organizationLicensingAdministratorsTable.organizationId,
      ),
    )
    .where(eq(organizationLicensingAdministratorsTable.userId, userId))
    .limit(1);

  return row && row.organization.status !== "archived"
    ? { assignment: row.assignment, organization: row.organization }
    : null;
}

/**
 * Count the ACTIVE memberships in an organization (the seat consumers).
 * Pending invitations and pending/deactivated members do not count.
 */
export async function countActiveSeats(organizationId: number): Promise<number> {
  const [{ value }] = await db
    .select({ value: count() })
    .from(organizationMembershipsTable)
    .where(
      and(
        eq(organizationMembershipsTable.organizationId, organizationId),
        eq(organizationMembershipsTable.status, "active"),
      ),
    );
  return value;
}

/**
 * Changes whenever an RBT's current learner access set changes. Privileged
 * tenant roles already have organization-wide clinical access.
 */
export async function resolveClinicalAccessFingerprint(
  userId: string,
  role: string,
): Promise<string> {
  if (role !== "rbt") return "organization-wide";

  const rows = await db
    .select({ learnerId: learnerAssignmentsTable.learnerId })
    .from(learnerAssignmentsTable)
    .where(eq(learnerAssignmentsTable.therapistId, userId))
    .orderBy(asc(learnerAssignmentsTable.learnerId));

  return `rbt:${rows.map((row) => row.learnerId).join(",")}`;
}

/** HTTP status + message for a tenant denial reason. Never leaks identity/email. */
export function denyResponse(reason: TenantDenyReason): {
  status: number;
  body: { error: string; code: TenantDenyReason };
} {
  switch (reason) {
    case "unattached":
      return {
        status: 403,
        body: {
          error:
            "Your account is not attached to an organization. Contact your administrator.",
          code: reason,
        },
      };
    case "pending":
      return {
        status: 403,
        body: {
          error: "Account pending approval. Contact your organization administrator.",
          code: reason,
        },
      };
    case "deactivated":
      return {
        status: 403,
        body: {
          error: "Your membership has been deactivated. Contact your administrator.",
          code: reason,
        },
      };
    case "org_suspended":
      return {
        status: 403,
        body: {
          error: "Your organization is suspended. Contact Aspire support.",
          code: reason,
        },
      };
    case "org_archived":
      return {
        status: 403,
        body: {
          error:
            "Your former organization has been archived. Accept an invitation from an active organization to regain access.",
          code: reason,
        },
      };
  }
}
