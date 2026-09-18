/**
 * GET /api/me
 *
 * Returns the caller's identity and optional tenant + platform context so that
 * web/mobile can render the correct state without additional round-trips.
 *
 * Identity data comes from the DB user row (backfilled from Clerk).
 * Tenant/platform context uses the authoritative membership table — NOT
 * legacy users.role / users.status.
 *
 * Response contract:
 *   id, email, firstName, lastName, profileImageUrl  — identity from users
 *   platformAdmin: boolean                           — from platform_admins table
 *   tenant?: {                                       — null/absent if no membership
 *     organizationId, organizationName, orgStatus,
 *     membershipStatus, role,                        — org_admin | bcba | rbt
 *     seatLimit, activeSeats
 *   }
 *   tenantState: 'active' | 'unattached' | 'pending' | 'deactivated' | 'org_suspended' | 'org_archived'
 *
 * The endpoint deliberately does NOT require an active tenant (requireAuth only)
 * so clients can render "unattached / pending / deactivated / suspended" states.
 */

import { Router, type IRouter } from "express";
import { requireAuth } from "../middlewares/requireAuth";
import {
  resolveTenantContext,
  isPlatformAdmin,
  countActiveSeats,
  resolveClinicalAccessFingerprint,
  resolveLicensingWorkspace,
} from "../lib/tenant";

const router: IRouter = Router();

router.get("/me", requireAuth, async (req, res): Promise<void> => {
  const user = req.dbUser;

  // Platform authority check (does not require tenant membership).
  const isAdmin = await isPlatformAdmin(user.id);
  const licensingWorkspace = await resolveLicensingWorkspace(user.id);

  // Attempt to resolve tenant context without rejecting on failure.
  const tenantResolution = await resolveTenantContext(user.id);

  let tenant: {
    organizationId: number;
    organizationName: string;
    orgStatus: string;
    membershipStatus: string;
    role: string;
    seatLimit: number;
    activeSeats: number;
    accessFingerprint: string;
  } | null = null;

  let tenantState:
    | "active"
    | "unattached"
    | "pending"
    | "deactivated"
    | "org_suspended"
    | "org_archived" = "unattached";

  if (tenantResolution.ok) {
    tenantState = "active";
    const { membership, organization } = tenantResolution.context;
    const [activeSeats, accessFingerprint] = await Promise.all([
      countActiveSeats(organization.id),
      resolveClinicalAccessFingerprint(user.id, membership.role),
    ]);
    tenant = {
      organizationId: organization.id,
      organizationName: organization.name,
      orgStatus: organization.status,
      membershipStatus: membership.status,
      role: membership.role,
      seatLimit: organization.seatLimit,
      activeSeats,
      accessFingerprint: [
        membership.updatedAt.toISOString(),
        accessFingerprint,
      ].join(":"),
    };
  } else {
    tenantState = tenantResolution.reason;
    // For non-active states, still try to surface partial membership info so the
    // client can show why access is blocked (org suspended, pending, etc.).
    // Re-resolve without the status filter to get the raw row.
  }

  res.json({
    id: user.id,
    email: user.email ?? null,
    firstName: user.firstName ?? null,
    lastName: user.lastName ?? null,
    profileImageUrl: user.profileImageUrl ?? null,
    platformAdmin: isAdmin,
    licensingWorkspace: licensingWorkspace
      ? {
          organizationId: licensingWorkspace.organization.id,
          organizationName: licensingWorkspace.organization.name,
        }
      : null,
    tenantState,
    tenant,
  });
});

export default router;
