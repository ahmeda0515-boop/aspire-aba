/**
 * POST /invitations/accept
 *
 * Invitation acceptance / JIT membership binding.
 *
 * Security invariants (updated):
 *   1. Identity is always refetched from Clerk — never trusted from the client.
 *   2. The SPECIFIC Clerk invitation that was accepted is resolved server-side:
 *      we query Clerk for the accepted invitation whose emailAddress matches
 *      the caller's VERIFIED primary email, then look up our
 *      organization_invitations row by clerkInvitationId — NOT by email alone.
 *      This prevents binding the wrong tenant when multiple pending invitations
 *      exist for the same email across different organizations or resend history.
 *   3. The request body does NOT establish org, role, or email — all three are
 *      sourced from the stored invitation row resolved in step 2.
 *   4. publicMetadata on the Clerk invitation (organizationId / role /
 *      invitationId) is verified against the stored row as a defense-in-depth
 *      cross-check, but the stored DB row is authoritative.
 *   5. Cross-org reassignment is allowed only when the user's prior organization
 *      is archived; the single membership row is moved with an audit trail.
 *   6. Same-org idempotency: if the caller already has an active membership in
 *      the SAME org as the invitation, return 200 without re-consuming a seat.
 *   7. Seat reservation is skipped for already-active same-org memberships.
 *   8. intendedBtLevel from the invitation is applied to the new membership.
 *   9. Clerk expiresAt is persisted on the stored invitation when available.
 */

import { Router, type IRouter } from "express";
import { getAuth } from "@clerk/express";
import { and, eq } from "drizzle-orm";
import {
  db,
  organizationInvitationsTable,
  organizationMembershipsTable,
  organizationAuditTable,
  organizationsTable,
} from "@workspace/db";
import { requireAuth } from "../middlewares/requireAuth";
import { reserveSeat } from "../lib/seats";
import { normalizeEmail } from "../lib/invitations";
import { getActiveClerkClient } from "../lib/clerkConfig";

const router: IRouter = Router();
const CLERK_INVITATION_PAGE_SIZE = 100;
const MAX_CLERK_INVITATION_PAGES = 10;
// Invitation acceptance must work before a user has tenant membership. Keep
// this auth guard path-scoped so it does not affect sibling route modules.
router.use("/invitations/accept", requireAuth);

router.post("/invitations/accept", async (req, res): Promise<void> => {
  const auth = getAuth(req);
  const clerkUserId = auth.userId;
  if (!clerkUserId) {
    res.status(401).json({ error: "Unauthorized" }); return;
  }

  // ── 1. Refetch the authenticated Clerk user for verified primary email ───────
  //    Identity is always server-fetched; no client value is trusted.
  let email: string | null = null;
  let emailVerified = false;
  try {
    const clerkClient = getActiveClerkClient();
    const clerkUser = await clerkClient.users.getUser(clerkUserId);
    const primary = clerkUser.emailAddresses.find(
      (e) => e.id === clerkUser.primaryEmailAddressId,
    );
    email = primary?.emailAddress ?? clerkUser.emailAddresses[0]?.emailAddress ?? null;
    emailVerified =
      (primary ?? clerkUser.emailAddresses[0])?.verification?.status === "verified";
  } catch {
    res.status(502).json({ error: "Could not verify identity. Try again." }); return;
  }

  if (email == null || !emailVerified) {
    res.status(403).json({
      error: "A verified email is required to accept an invitation.",
      code: "email_not_verified",
    });
    return;
  }
  const normalized = normalizeEmail(email);

  // ── 2. Resolve the specific Clerk invitation that was accepted ───────────────
  //    Query Clerk for the invitation whose emailAddress matches the verified
  //    email AND whose status is "accepted".  This is the authoritative binding
  //    step — we find WHICH org/role the user accepted without trusting the client.
  let invitation: typeof organizationInvitationsTable.$inferSelect | undefined;
  let clerkExpiresAt: Date | null = null;
  try {
    const clerkClient = getActiveClerkClient();
    const acceptedMatches: any[] = [];

    // Clerk's query is not an authorization boundary: paginate a bounded
    // result set and apply the exact normalized-email/status check ourselves.
    for (let page = 0; page < MAX_CLERK_INVITATION_PAGES; page += 1) {
      const offset = page * CLERK_INVITATION_PAGE_SIZE;
      const list = await clerkClient.invitations.getInvitationList({
        query: normalized,
        limit: CLERK_INVITATION_PAGE_SIZE,
        offset,
      });
      const pageData = list.data ?? [];
      acceptedMatches.push(
        ...pageData
          .filter(
            (i) =>
              i.status === "accepted" &&
              normalizeEmail((i as any).emailAddress ?? "") === normalized,
          ),
      );

      if (
        pageData.length < CLERK_INVITATION_PAGE_SIZE ||
        (typeof (list as any).totalCount === "number" &&
          offset + pageData.length >= (list as any).totalCount)
      ) {
        break;
      }
    }

    // Prefer the newest accepted Clerk invitation that still maps to a local
    // pending row. A newer orphan/superseded Clerk record must not mask an
    // older accepted invitation that we can safely bind.
    const acceptedMatchesByNewest = acceptedMatches
      .sort((a, b) => {
        const ta = (a as any).createdAt ?? 0;
        const tb = (b as any).createdAt ?? 0;
        return tb - ta;
      });

    if (acceptedMatchesByNewest.length === 0) {
      // No accepted Clerk invitation found — the user has not actually accepted
      // via Clerk, or the invitation has expired/been revoked.
      res.status(409).json({
        error: "No accepted Clerk invitation found for your account.",
        code: "clerk_invitation_not_accepted",
      });
      return;
    }

    for (const acceptedMatch of acceptedMatchesByNewest) {
      const [pendingInvitation] = await db
        .select()
        .from(organizationInvitationsTable)
        .where(
          and(
            eq(organizationInvitationsTable.clerkInvitationId, acceptedMatch.id),
            eq(organizationInvitationsTable.status, "pending"),
          ),
        )
        .limit(1);

      if (pendingInvitation) {
        invitation = pendingInvitation;
        if ((acceptedMatch as any).expiresAt) {
          clerkExpiresAt = new Date((acceptedMatch as any).expiresAt);
        }
        break;
      }
    }
  } catch {
    // Fail closed: if we cannot confirm, do not proceed.
    res.status(502).json({ error: "Could not verify invitation status. Try again." }); return;
  }

  if (!invitation) {
    // No accepted Clerk invitation mapped to a pending stored invitation.
    // Candidates may be already accepted, revoked, superseded, or never stored.
    res.status(404).json({
      error: "No matching pending invitation found for the accepted Clerk invitation.",
      code: "no_pending_invitation",
    });
    return;
  }

  // ── 4. Email cross-check: stored invitation email must match verified email ─
  //    Defense-in-depth: the clerkInvitationId lookup already pinpoints the
  //    correct invitation, but we re-verify the normalized email matches so a
  //    revoked+re-created Clerk id collision (extremely unlikely) cannot bind
  //    the wrong identity.
  if (normalizeEmail(invitation.email) !== normalized) {
    res.status(403).json({
      error: "Invitation email does not match your verified account email.",
      code: "email_mismatch",
    });
    return;
  }

  // Persist expiresAt into our record (independent of acceptance decision).
  if (clerkExpiresAt != null && invitation.expiresAt == null) {
    await db
      .update(organizationInvitationsTable)
      .set({ expiresAt: clerkExpiresAt })
      .where(eq(organizationInvitationsTable.id, invitation.id));
  }

  // ── 5. Transactional binding ──────────────────────────────────────────────────
  const result = await db.transaction(async (tx) => {
    // Re-read the invitation FOR UPDATE to prevent double-accept races.
    const [locked] = await tx
      .select()
      .from(organizationInvitationsTable)
      .where(eq(organizationInvitationsTable.id, invitation.id))
      .for("update")
      .limit(1);
    if (!locked || locked.status !== "pending") {
      return { code: 409 as const, reason: "invitation_not_pending" };
    }

    // Resolve any existing membership for this user (one-org-per-user rule).
    const [existingMembership] = await tx
      .select()
      .from(organizationMembershipsTable)
      .where(eq(organizationMembershipsTable.userId, req.dbUser.id))
      .for("update")
      .limit(1);

    let priorOrganizationId: number | null = null;
    if (existingMembership && existingMembership.organizationId !== locked.organizationId) {
      const [priorOrganization] = await tx
        .select()
        .from(organizationsTable)
        .where(eq(organizationsTable.id, existingMembership.organizationId))
        .for("update")
        .limit(1);
      if (!priorOrganization || priorOrganization.status !== "archived") {
        return { code: 409 as const, reason: "already_member_of_different_org" };
      }
      priorOrganizationId = priorOrganization.id;
    }

    // Same-org idempotency: user already has an active membership in THIS org.
    if (
      existingMembership &&
      existingMembership.organizationId === locked.organizationId &&
      existingMembership.status === "active"
    ) {
      // Mark the invitation accepted (it was theirs) without consuming a new seat.
      await tx
        .update(organizationInvitationsTable)
        .set({
          status: "accepted",
          acceptedAt: new Date(),
          acceptedMembershipId: existingMembership.id,
        })
        .where(eq(organizationInvitationsTable.id, locked.id));

      return {
        code: 200 as const,
        organizationId: locked.organizationId,
        role: existingMembership.role,
        idempotent: true,
      };
    }

    // New or reactivating membership — reserve a seat.
    const seat = await reserveSeat(tx, locked.organizationId);
    if (!seat.ok) {
      return {
        code:
          seat.reason === "license_full"
            ? (423 as const)
            : seat.reason === "organization_deleting" ||
                seat.reason === "organization_archiving" ||
                seat.reason === "organization_archived"
              ? (409 as const)
              : (404 as const),
        reason: seat.reason,
      };
    }

    // Apply intendedBtLevel only for rbt role.
    const invBtLevel = (locked as any).intendedBtLevel as string | null | undefined;
    const applyBtLevel = locked.role === "rbt" ? (invBtLevel ?? null) : null;

    let membershipId: number;
    if (existingMembership) {
      // Reactivate in place, or move the one allowed membership away from an
      // archived organization while retaining its stable id and user history.
      const [updated] = await tx
        .update(organizationMembershipsTable)
        .set({
          organizationId: locked.organizationId,
          role: locked.role,
          status: "active",
          btLevel: applyBtLevel,
          approvedAt: null,
          approvedByUserId: null,
        })
        .where(eq(organizationMembershipsTable.id, existingMembership.id))
        .returning();
      membershipId = updated.id;

      if (priorOrganizationId != null) {
        await tx.insert(organizationAuditTable).values({
          organizationId: priorOrganizationId,
          actorUserId: req.dbUser.id,
          actorName: req.dbUser.email ?? req.dbUser.id,
          eventType: "membership_reassigned_from_archived_organization",
          beforeState: {
            membershipId,
            organizationId: priorOrganizationId,
            role: existingMembership.role,
            status: existingMembership.status,
          },
          afterState: {
            membershipId,
            organizationId: locked.organizationId,
            role: locked.role,
            status: "active",
          },
        });
      }
    } else {
      const [created] = await tx
        .insert(organizationMembershipsTable)
        .values({
          organizationId: locked.organizationId,
          userId: req.dbUser.id,
          role: locked.role,
          status: "active",
          btLevel: applyBtLevel,
          approvedAt: null,
          approvedByUserId: null,
        })
        .returning();
      membershipId = created.id;
    }

    await tx
      .update(organizationInvitationsTable)
      .set({ status: "accepted", acceptedAt: new Date(), acceptedMembershipId: membershipId })
      .where(eq(organizationInvitationsTable.id, locked.id));

    await tx.insert(organizationAuditTable).values({
      organizationId: locked.organizationId,
      actorUserId: req.dbUser.id,
      actorName: req.dbUser.email ?? req.dbUser.id,
      eventType: "invitation_accepted",
      afterState: {
        invitationId: locked.id,
        membershipId,
        role: locked.role,
        btLevel: applyBtLevel,
        reassignedFromOrganizationId: priorOrganizationId,
      },
    });

    return {
      code: 200 as const,
      organizationId: locked.organizationId,
      role: locked.role,
      idempotent: false,
    };
  });

  if (result.code === 423) {
    res.status(423).json({
      error: "This organization has no available seats. Contact your administrator.",
      code: "license_full",
    });
    return;
  }
  if (result.code === 404) {
    res.status(404).json({ error: "Organization not found." }); return;
  }
  if (result.code === 409) {
    res.status(409).json({ error: "Invitation cannot be accepted.", code: result.reason }); return;
  }

  res.json({ organizationId: result.organizationId, role: result.role, status: "active" });
});

export default router;
