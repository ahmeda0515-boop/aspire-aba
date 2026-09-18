/**
 * Shared Clerk individual-invitation service.
 *
 * Encapsulates all Clerk API calls for creating and revoking invitations.
 * Used by both platform org-creation routes and org-admin staff-invitation
 * routes. Never duplicates the unsafe binding/acceptance logic.
 *
 * Security contract:
 *   - Responses to callers contain ONLY metadata (id, status, email).
 *   - publicMetadata carries only the application-assigned org/role/invitationId
 *     so the acceptance route can verify intent server-side without trusting
 *     any client-supplied value.
 *   - Failure reasons are sanitized (no URLs, tokens, or long secrets).
 */

import {
  db,
  organizationInvitationsTable,
  organizationAuditTable,
  organizationsTable,
  type OrganizationInvitation,
} from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import {
  mapClerkStatus,
  normalizeEmail,
  sanitizeFailureReason,
  type ClerkInvitationStatus,
} from "./invitations";
import { getActiveClerkClient } from "./clerkConfig";

const CLERK_INVITATION_PAGE_SIZE = 100;
const CLERK_INVITATION_MAX_PAGES = 5;

async function findBoundClerkInvitation(
  invitation: OrganizationInvitation,
): Promise<any | null> {
  const clerkClient = getActiveClerkClient();

  for (let page = 0; page < CLERK_INVITATION_MAX_PAGES; page += 1) {
    const list = await clerkClient.invitations.getInvitationList({
      query: invitation.email,
      limit: CLERK_INVITATION_PAGE_SIZE,
      offset: page * CLERK_INVITATION_PAGE_SIZE,
    });

    const match = list.data.find((candidate) => {
      const metadataInvitationId = (candidate as any).publicMetadata?.invitationId;
      return (
        normalizeEmail((candidate as any).emailAddress ?? "") ===
          normalizeEmail(invitation.email) &&
        String(metadataInvitationId ?? "") === String(invitation.id)
      );
    });
    if (match) return match;
    if (list.data.length < CLERK_INVITATION_PAGE_SIZE) return null;
  }

  return null;
}

/** Minimal actor info needed for audit rows. */
export interface InvitationActor {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
}

/** Readable display name for audit snapshots. Never empty. */
export function actorDisplayName(actor: InvitationActor): string {
  const name = [actor.firstName, actor.lastName].filter(Boolean).join(" ").trim();
  return name || actor.email || actor.id;
}

/**
 * Create a Clerk individual invitation for a stored invitation record.
 *
 * Binds org/role/invitationId/intendedBtLevel as publicMetadata (not secret —
 * the acceptance route validates server-side). On failure the stored invitation
 * is marked `failed` with a sanitized reason. Returns the up-to-date row.
 */
export async function createClerkInvitationForRecord(
  invitation: OrganizationInvitation,
  actor: InvitationActor,
): Promise<OrganizationInvitation> {
  let created: any;
  let createdThisAttempt = false;
  try {
    return await db.transaction(async (tx) => {
      // Serialize retries for this durable local invitation across API
      // instances. If a process died after Clerk accepted the create request,
      // the next attempt searches Clerk by the local invitation id before it
      // creates anything new.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(61841, ${invitation.id})`,
      );

      const [organization] = await tx
        .select({
          id: organizationsTable.id,
          status: organizationsTable.status,
          deletionStartedAt: organizationsTable.deletionStartedAt,
          archiveStartedAt: organizationsTable.archiveStartedAt,
        })
        .from(organizationsTable)
        .where(eq(organizationsTable.id, invitation.organizationId))
        .for("update")
        .limit(1);

      if (
        !organization ||
        organization.deletionStartedAt ||
        organization.archiveStartedAt ||
        organization.status === "archived"
      ) {
        const [revoked] = await tx
          .update(organizationInvitationsTable)
          .set({
            status: "revoked",
            failureReason: "Organization is unavailable for invitations.",
          })
          .where(eq(organizationInvitationsTable.id, invitation.id))
          .returning();
        return revoked ?? { ...invitation, status: "revoked" };
      }

      try {
        created = await findBoundClerkInvitation(invitation);

        if (created?.status === "revoked" || created?.status === "expired") {
          const [inactive] = await tx
            .update(organizationInvitationsTable)
            .set({
              clerkInvitationId: created.id,
              status: mapClerkStatus(
                created.status as ClerkInvitationStatus,
              ),
              failureReason: null,
            })
            .where(eq(organizationInvitationsTable.id, invitation.id))
            .returning();
          return inactive ?? invitation;
        }

        if (!created) {
          createdThisAttempt = true;
          created = await getActiveClerkClient().invitations.createInvitation({
            emailAddress: invitation.email,
            ignoreExisting: true,
            publicMetadata: {
              organizationId: invitation.organizationId,
              role: invitation.role,
              invitationId: invitation.id,
              intendedBtLevel: (invitation as any).intendedBtLevel ?? null,
            },
          });
        }

        // The row lock makes deletion wait until Clerk provisioning has either
        // committed locally or entered the compensation path below.
      } catch (err) {
        const reason = sanitizeFailureReason(err);
        const [failed] = await tx
          .update(organizationInvitationsTable)
          .set({ status: "failed", failureReason: reason })
          .where(eq(organizationInvitationsTable.id, invitation.id))
          .returning();
        await tx.insert(organizationAuditTable).values({
          organizationId: invitation.organizationId,
          actorUserId: actor.id,
          actorName: actorDisplayName(actor),
          eventType: "invitation_failed",
          afterState: { invitationId: invitation.id, reason },
        });
        return failed ?? invitation;
      }

      const clerkExpiresAt = created.expiresAt
        ? new Date(created.expiresAt)
        : null;
      const [updated] = await tx
        .update(organizationInvitationsTable)
        .set({
          clerkInvitationId: created.id,
          // An accepted external invitation still needs the authenticated
          // acceptance transaction to create its local membership.
          status:
            created.status === "accepted"
              ? "pending"
              : mapClerkStatus(created.status as ClerkInvitationStatus),
          failureReason: null,
          ...(clerkExpiresAt != null && { expiresAt: clerkExpiresAt }),
        })
        .where(eq(organizationInvitationsTable.id, invitation.id))
        .returning();

      await tx.insert(organizationAuditTable).values({
        organizationId: invitation.organizationId,
        actorUserId: actor.id,
        actorName: actorDisplayName(actor),
        eventType: "invitation_created",
        afterState: {
          invitationId: invitation.id,
          email: invitation.email,
          role: invitation.role,
        },
      });

      return updated ?? invitation;
    });
  } catch (err) {
    if (!created) throw err;

    // Clerk succeeded but the transaction did not commit. Compensate
    // immediately. If persistence also fails, the original durable pending
    // row remains and archive/deletion continue to fail closed.
    let compensated = false;
    if (createdThisAttempt) {
      try {
        await getActiveClerkClient().invitations.revokeInvitation(created.id);
        compensated = true;
      } catch {
        // A later reconciliation attempt can resolve this id from Clerk
        // metadata without creating a duplicate invitation.
      }
    }

    // Keep unresolved compensation in `pending`: it is supported by every
    // deployed schema, blocks destructive organization actions, and remains
    // eligible for reconciliation. Persist the Clerk id whenever possible so
    // a later pass can verify or revoke the exact external invitation.
    const status = createdThisAttempt && compensated ? "revoked" : "pending";
    try {
      const [recovered] = await db
        .update(organizationInvitationsTable)
        .set({
          clerkInvitationId: created.id,
          status,
          failureReason: sanitizeFailureReason(err),
        })
        .where(eq(organizationInvitationsTable.id, invitation.id))
        .returning();
      return recovered ?? {
        ...invitation,
        clerkInvitationId: created.id,
        status,
      };
    } catch {
      return { ...invitation, status: "pending" };
    }
  }
}

/**
 * Revoke a Clerk invitation by its stored Clerk id.
 * Returns whether Clerk confirmed the revocation. Callers that would issue a
 * replacement invitation must fail closed when this returns false.
 */
export async function revokeClerkInvitationById(
  clerkInvitationId: string,
  logFn: (reason: string) => void,
): Promise<boolean> {
  try {
    const clerkClient = getActiveClerkClient();
    await clerkClient.invitations.revokeInvitation(clerkInvitationId);
    return true;
  } catch (err) {
    logFn(sanitizeFailureReason(err));
    return false;
  }
}

/**
 * Metadata-only shape returned to any caller after invitation creation.
 * Never includes clerkInvitationId, URLs, or tokens.
 */
export function publicInvitation(inv: OrganizationInvitation) {
  return {
    id: inv.id,
    organizationId: inv.organizationId,
    email: inv.email,
    role: inv.role,
    status: inv.status,
    failureReason: inv.failureReason,
    expiresAt: inv.expiresAt,
    acceptedAt: inv.acceptedAt,
    createdAt: inv.createdAt,
  };
}
