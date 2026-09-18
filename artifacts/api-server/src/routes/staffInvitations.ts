/**
 * Staff invitation routes for organization administrators.
 *
 * Allows org admins to invite BCBA or RBT staff into their own organization,
 * list invitation state, and resend failed/expired/revoked invitations.
 *
 * Uses the shared Clerk invitation service — does NOT duplicate binding logic.
 * Acceptance still happens through POST /invitations/accept which is the single
 * authoritative path for all invitation types.
 *
 * Authorization: requireTenant + requireOrgAdmin (no platform authority needed).
 */

import { Router, type IRouter } from "express";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  organizationInvitationsTable,
  organizationAuditTable,
} from "@workspace/db";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";
import { requireOrgAdmin } from "../lib/rbac";
import { isValidEmail, normalizeEmail } from "../lib/invitations";
import {
  createClerkInvitationForRecord,
  revokeClerkInvitationById,
  publicInvitation,
  actorDisplayName,
} from "../lib/clerkInvitationService";

const router: IRouter = Router();
router.use(requireAuth, requireTenant, requireOrgAdmin);

const STAFF_ROLES = ["bcba", "rbt"] as const;
type StaffRole = (typeof STAFF_ROLES)[number];
const OUTSTANDING_INVITATION_STATUSES = [
  "pending",
  "provisioning",
  "revoking",
] as const;

// ─── Create staff invitation ──────────────────────────────────────────────────

/**
 * POST /invitations/staff
 *
 * Org admin invites a BCBA or RBT.
 * RBT invitations require btLevel ('1' or '2') so compliance is preserved on
 * acceptance (stored as intendedBtLevel on the invitation record).
 *
 * Body: { email, role: 'bcba' | 'rbt', btLevel?: '1' | '2' }
 */
router.post("/invitations/staff", async (req, res): Promise<void> => {
  const body = req.body as { email?: unknown; role?: unknown; btLevel?: unknown };

  if (typeof body.email !== "string" || !isValidEmail(body.email)) {
    res.status(400).json({ error: "email must be a valid email address" }); return;
  }
  const email = normalizeEmail(body.email);

  if (!STAFF_ROLES.includes(body.role as StaffRole)) {
    res.status(400).json({ error: "role must be 'bcba' or 'rbt'" }); return;
  }
  const role = body.role as StaffRole;

  let intendedBtLevel: string | null = null;
  if (role === "rbt") {
    if (body.btLevel !== "1" && body.btLevel !== "2") {
      res.status(400).json({ error: "btLevel must be '1' or '2' for rbt invitations" }); return;
    }
    intendedBtLevel = body.btLevel as string;
  }

  const orgId = req.tenant!.organization.id;

  // Check for an already-pending invitation for this email in this org.
  const [existing] = await db
    .select({ id: organizationInvitationsTable.id, status: organizationInvitationsTable.status })
    .from(organizationInvitationsTable)
    .where(
      and(
        eq(organizationInvitationsTable.organizationId, orgId),
        eq(organizationInvitationsTable.email, email),
        inArray(organizationInvitationsTable.status, [
          "pending",
          "provisioning",
          "revoking",
        ]),
      ),
    )
    .limit(1);

  if (existing) {
    res.status(409).json({
      error: "A pending invitation already exists for this email in your organization.",
      code: "duplicate_pending_invitation",
    });
    return;
  }

  const creation = await db.transaction(async (tx) => {
    // Serialize same-organization/email invitation creation across requests and
    // API instances. The recheck under this stable lock closes the race between
    // the optimistic duplicate check above and the durable insert.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(${orgId}, hashtext(${email}))`,
    );
    const [duplicate] = await tx
      .select({ id: organizationInvitationsTable.id })
      .from(organizationInvitationsTable)
      .where(
        and(
          eq(organizationInvitationsTable.organizationId, orgId),
          eq(organizationInvitationsTable.email, email),
          inArray(
            organizationInvitationsTable.status,
            OUTSTANDING_INVITATION_STATUSES,
          ),
        ),
      )
      .limit(1);
    if (duplicate) return { duplicate: true as const, invitation: null };

    const [inv] = await tx
      .insert(organizationInvitationsTable)
      .values({
        organizationId: orgId,
        email,
        role,
        intendedBtLevel,
        // A pending row without a Clerk id is the durable, recoverable
        // pre-provisioning state. It is accepted by older production schemas.
        status: "pending",
        invitedByUserId: req.dbUser.id,
      })
      .returning();

    await tx.insert(organizationAuditTable).values({
      organizationId: orgId,
      actorUserId: req.dbUser.id,
      actorName: actorDisplayName(req.dbUser),
      eventType: "staff_invitation_created",
      afterState: {
        invitationId: inv.id,
        email: inv.email,
        role: inv.role,
        intendedBtLevel: intendedBtLevel ?? null,
      },
    });

    return { duplicate: false as const, invitation: inv };
  });

  if (creation.duplicate) {
    res.status(409).json({
      error: "A pending invitation already exists for this email in your organization.",
      code: "duplicate_pending_invitation",
    });
    return;
  }

  const bound = await createClerkInvitationForRecord(
    creation.invitation,
    req.dbUser,
  );
  res.status(201).json({ invitation: publicInvitation(bound) });
});

// ─── List org staff invitations ───────────────────────────────────────────────

router.get("/invitations/staff", async (req, res): Promise<void> => {
  const orgId = req.tenant!.organization.id;
  const rows = await db
    .select()
    .from(organizationInvitationsTable)
    .where(eq(organizationInvitationsTable.organizationId, orgId))
    .orderBy(desc(organizationInvitationsTable.createdAt));

  res.json({ invitations: rows.map(publicInvitation) });
});

// ─── Resend staff invitation ──────────────────────────────────────────────────

/**
 * POST /invitations/staff/:invitationId/resend
 *
 * Revokes the old Clerk invitation, marks the stored record revoked, creates a
 * fresh invitation record and a new Clerk invitation.
 * Only allowed for failed, expired, or revoked invitations (not accepted).
 */
router.post("/invitations/staff/:invitationId/resend", async (req, res): Promise<void> => {
  const idRaw = req.params.invitationId as string;
  const invitationId = parseInt(idRaw, 10);
  if (!Number.isInteger(invitationId) || invitationId < 1) {
    res.status(400).json({ error: "Invalid invitation id" }); return;
  }

  const orgId = req.tenant!.organization.id;

  const [existing] = await db
    .select()
    .from(organizationInvitationsTable)
    .where(
      and(
        eq(organizationInvitationsTable.id, invitationId),
        eq(organizationInvitationsTable.organizationId, orgId),
      ),
    )
    .limit(1);

  if (!existing) { res.status(404).json({ error: "Invitation not found" }); return; }
  if (existing.status === "accepted") {
    res.status(409).json({ error: "Invitation already accepted; cannot resend." }); return;
  }
  if (
    existing.status === "pending" ||
    existing.status === "provisioning" ||
    existing.status === "revoking"
  ) {
    res.status(409).json({ error: "Invitation is still pending; use resend only for failed/expired/revoked." }); return;
  }

  // Never create a replacement while the prior external invitation may still
  // be usable.
  if (existing.clerkInvitationId) {
    const revoked = await revokeClerkInvitationById(
      existing.clerkInvitationId,
      (reason) => req.log.warn({ reason }, "Failed to revoke prior Clerk invitation on staff resend"),
    );
    if (!revoked) {
      res.status(502).json({
        error: "Could not safely revoke the prior invitation. Try again.",
        code: "invitation_revocation_failed",
      });
      return;
    }
  }

  const replacement = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(${orgId}, hashtext(${existing.email}))`,
    );
    const [outstanding] = await tx
      .select()
      .from(organizationInvitationsTable)
      .where(
        and(
          eq(organizationInvitationsTable.organizationId, orgId),
          eq(organizationInvitationsTable.email, existing.email),
          inArray(
            organizationInvitationsTable.status,
            OUTSTANDING_INVITATION_STATUSES,
          ),
        ),
      )
      .limit(1);
    if (outstanding && outstanding.id !== existing.id) {
      return { duplicate: true as const, invitation: null };
    }

    await tx
      .update(organizationInvitationsTable)
      .set({ status: "revoked" })
      .where(eq(organizationInvitationsTable.id, existing.id));

    const [inv] = await tx
      .insert(organizationInvitationsTable)
      .values({
        organizationId: existing.organizationId,
        email: existing.email,
        role: existing.role,
        intendedBtLevel: (existing as any).intendedBtLevel ?? null,
        status: "pending",
        invitedByUserId: req.dbUser.id,
      })
      .returning();

    await tx.insert(organizationAuditTable).values({
      organizationId: existing.organizationId,
      actorUserId: req.dbUser.id,
      actorName: actorDisplayName(req.dbUser),
      eventType: "staff_invitation_resent",
      beforeState: { invitationId: existing.id, status: existing.status },
      afterState: { invitationId: inv.id, status: inv.status },
    });
    return { duplicate: false as const, invitation: inv };
  });

  if (replacement.duplicate) {
    res.status(409).json({
      error: "A replacement invitation is already pending for this email.",
      code: "duplicate_pending_invitation",
    });
    return;
  }

  const bound = await createClerkInvitationForRecord(
    replacement.invitation,
    req.dbUser,
  );
  res.status(201).json({ invitation: publicInvitation(bound) });
});

export default router;
