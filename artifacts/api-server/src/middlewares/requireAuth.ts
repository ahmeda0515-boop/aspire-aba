import { getAuth } from "@clerk/express";
import { createHash, timingSafeEqual } from "node:crypto";
import { type Request, type Response, type NextFunction } from "express";
import { type User } from "@workspace/db";
import { logger } from "../lib/logger";
import { normalizeEmail } from "../lib/invitations";
import { getActiveClerkClient } from "../lib/clerkConfig";
import {
  countLocalUsers,
  clerkIdentityNeedsRefresh,
  createLocalUser,
  ensurePlatformAdminRecord,
  findUserByClerkUserId,
  findUserById,
  findUsersByNormalizedEmail,
  linkClerkUserIdentity,
  syncLocalUserIdentity,
  type IdentityLinkMethod,
} from "../lib/userIdentityRepository";
import {
  resolveTenantContext,
  isPlatformAdmin,
  resolveLicensingWorkspace,
  denyResponse,
  type TenantContext,
  type LicensingWorkspaceContext,
} from "../lib/tenant";

const legacyUserIdClaimEnabled =
  process.env.CLERK_TRUST_LEGACY_USER_ID_CLAIM === "true";
const configuredLegacyIssuerHash =
  process.env.CLERK_LEGACY_ISSUER_SHA256?.trim().toLowerCase() ?? "";

if (
  legacyUserIdClaimEnabled &&
  !/^[a-f0-9]{64}$/.test(configuredLegacyIssuerHash)
) {
  throw new Error(
    "CLERK_TRUST_LEGACY_USER_ID_CLAIM requires a valid CLERK_LEGACY_ISSUER_SHA256 fingerprint.",
  );
}

function canTrustLegacyUserIdClaim(
  sessionClaims: Record<string, unknown> | null | undefined,
): boolean {
  if (!legacyUserIdClaimEnabled) return false;
  const issuer = sessionClaims?.iss;
  if (typeof issuer !== "string" || issuer.length === 0) return false;

  const actualHash = createHash("sha256").update(issuer).digest();
  const expectedHash = Buffer.from(configuredLegacyIssuerHash, "hex");
  return (
    actualHash.length === expectedHash.length &&
    timingSafeEqual(actualHash, expectedHash)
  );
}

// Extend Express Request to carry the local DB user + resolved tenant/platform
// context after auth. Tenant context is only populated by requireTenant.
declare global {
  namespace Express {
    interface Request {
      dbUser: User;
      tenant?: TenantContext;
      isPlatformAdmin?: boolean;
      licensingWorkspace?: LicensingWorkspaceContext;
    }
  }
}

/** Identity fields sourced from the authenticated Clerk user (never the client). */
export interface ClerkIdentity {
  email: string | null;
  emailVerified: boolean;
  firstName: string | null;
  lastName: string | null;
  profileImageUrl: string | null;
}

/**
 * Fetch the primary email, names, and image URL from the authenticated Clerk
 * user. Returns null on any failure so callers can degrade gracefully without
 * blocking the request. Never logs PII or the raw error object.
 */
export async function fetchClerkIdentity(clerkUserId: string): Promise<ClerkIdentity | null> {
  try {
    const clerkUser = await getActiveClerkClient().users.getUser(clerkUserId);
    const primaryEmail =
      clerkUser.emailAddresses.find(
        (e) => e.id === clerkUser.primaryEmailAddressId,
      ) ?? clerkUser.emailAddresses[0];
    return {
      email: primaryEmail?.emailAddress ?? null,
      emailVerified: primaryEmail?.verification?.status === "verified",
      firstName: clerkUser.firstName ?? null,
      lastName: clerkUser.lastName ?? null,
      profileImageUrl: clerkUser.imageUrl ?? null,
    };
  } catch (err: unknown) {
    // Log only the error message (no user IDs, no PII, no raw error object).
    const msg = err instanceof Error ? err.message : "unknown error";
    logger.warn("Clerk identity fetch failed: %s", msg);
    return null;
  }
}

/**
 * Provision the configured Aspire owner as a platform administrator only after
 * Clerk-backed identity synchronization has established the matching email.
 * This grants no tenant membership or clinical access.
 */
async function ensureConfiguredOwnerPlatformAdmin(
  user: User,
): Promise<void> {
  const configuredOwnerEmail =
    process.env["BOOTSTRAP_ADMIN_EMAIL"] ?? "admin@aspirehealmn.com";
  if (
    !user.email ||
    user.email.trim().toLowerCase() !== configuredOwnerEmail.trim().toLowerCase()
  ) {
    return;
  }

  await ensurePlatformAdminRecord(user);
}

/**
 * Returns { role, status } for a first-time sign-in.
 *
 * Bootstrap path: when BOOTSTRAP_ADMIN_EMAIL is set and no users exist yet,
 * the user whose Clerk primary email matches that address is provisioned as
 * admin/active instead of rbt/pending.  This fires exactly once — once any
 * user row exists the check is skipped on every subsequent call.
 *
 * NOTE: The legacy users.role / users.status columns are provisioned here only
 * to keep old code paths and the non-destructive migration consistent. New
 * authorization does NOT trust these columns — tenant membership is
 * authoritative (see requireTenant / lib/tenant).
 */
async function resolveInitialRole(
  identity: ClerkIdentity,
): Promise<{ role: string; status: string }> {
  const bootstrapEmail = process.env["BOOTSTRAP_ADMIN_EMAIL"];
  if (!bootstrapEmail) {
    return { role: "rbt", status: "pending" };
  }

  // Count existing users — cheap index scan on PK.
  const userCount = await countLocalUsers();

  if (userCount !== 0) {
    // At least one user exists; bootstrap window is closed.
    return { role: "rbt", status: "pending" };
  }

  // No users yet — check whether this is the designated first admin.
  const primaryEmail = identity.email;

  if (
    primaryEmail &&
    primaryEmail.toLowerCase() === bootstrapEmail.toLowerCase()
  ) {
    logger.info(
      "Bootstrap: first admin account auto-provisioned — no further accounts will receive this treatment",
    );
    return { role: "admin", status: "active" };
  }

  return { role: "rbt", status: "pending" };
}

/**
 * Clerk-backed IDENTITY middleware.
 *
 * Responsibilities (identity only — NOT tenant authorization):
 * 1. Validates the Clerk session (clerkMiddleware() must be mounted first).
 * 2. Resolves a stable local user through clerk_user_identity_links, with the
 *    signed legacy userId claim retained only as a migration bridge.
 * 3. Backfills identity fields and periodically refreshes them from Clerk.
 * 4. Attaches req.dbUser.
 *
 * It intentionally does NOT reject on users.status any more. Tenant/member
 * authorization lives in requireTenant (clinical routes) and platform authority
 * in requirePlatformAdmin (platform routes). This keeps identity verification
 * separate from the current database tenant context.
 */
export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const auth = getAuth(req);
  const clerkUserId = auth?.userId;
  if (!clerkUserId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const rawLegacyUserId = auth.sessionClaims?.userId;
  const legacyUserId =
    canTrustLegacyUserIdClaim(
      auth.sessionClaims as Record<string, unknown> | null | undefined,
    ) &&
    typeof rawLegacyUserId === "string" &&
    rawLegacyUserId.length > 0
      ? rawLegacyUserId
      : null;

  let identity: ClerkIdentity | null | undefined;
  const getIdentity = async (): Promise<ClerkIdentity | null> => {
    if (identity === undefined) {
      identity = await fetchClerkIdentity(clerkUserId);
    }
    return identity;
  };

  let dbUser = await findUserByClerkUserId(clerkUserId);

  if (dbUser && legacyUserId && dbUser.id !== legacyUserId) {
    res.status(409).json({
      error: "Authenticated identity conflicts with an existing account mapping.",
      code: "identity_mapping_conflict",
    });
    return;
  }

  if (!dbUser && legacyUserId) {
    dbUser = await findUserById(legacyUserId);
    if (dbUser) {
      const linked = await linkClerkUserIdentity({
        clerkUserId,
        userId: dbUser.id,
        linkMethod: "legacy_claim",
      });
      if (!linked) {
        res.status(409).json({
          error: "Authenticated identity conflicts with an existing account mapping.",
          code: "identity_mapping_conflict",
        });
        return;
      }
    }
  }

  if (!dbUser) {
    const fetchedIdentity = await getIdentity();
    if (!fetchedIdentity) {
      res.status(502).json({ error: "Could not verify identity. Try again." });
      return;
    }
    if (!fetchedIdentity.email || !fetchedIdentity.emailVerified) {
      res.status(403).json({
        error: "A verified email is required to use Aspire.",
        code: "email_not_verified",
      });
      return;
    }

    const normalizedEmail = normalizeEmail(fetchedIdentity.email);
    const emailMatches = await findUsersByNormalizedEmail(normalizedEmail);
    if (emailMatches.length > 1) {
      res.status(409).json({
        error: "Multiple local accounts match this verified email.",
        code: "ambiguous_identity_mapping",
      });
      return;
    }

    let linkMethod: IdentityLinkMethod = "verified_email";
    if (emailMatches.length === 1) {
      dbUser = emailMatches[0];
    } else {
      const { role, status } = await resolveInitialRole(fetchedIdentity);
      const created = await createLocalUser({
        identity: {
          email: normalizedEmail,
          firstName: fetchedIdentity.firstName,
          lastName: fetchedIdentity.lastName,
          profileImageUrl: fetchedIdentity.profileImageUrl,
        },
        role,
        status,
      });
      dbUser = created.user;
      linkMethod = created.created ? "provisioned" : "verified_email";
    }

    if (!dbUser) {
      res.status(409).json({
        error: "Could not establish a unique local account for this identity.",
        code: "identity_resolution_failed",
      });
      return;
    }

    const linked = await linkClerkUserIdentity({
      clerkUserId,
      userId: dbUser.id,
      linkMethod,
    });
    if (!linked) {
      res.status(409).json({
        error: "Authenticated identity conflicts with an existing account mapping.",
        code: "identity_mapping_conflict",
      });
      return;
    }
  }

  // Refresh periodically so profile edits reach /me and Team without calling
  // Clerk on every API request. Incomplete migrated rows always retry.
  if (clerkIdentityNeedsRefresh(dbUser)) {
    const fetchedIdentity = await getIdentity();
    if (
      fetchedIdentity?.email != null &&
      fetchedIdentity.emailVerified
    ) {
      dbUser = await syncLocalUserIdentity(dbUser, {
        email: normalizeEmail(fetchedIdentity.email),
        firstName: fetchedIdentity.firstName,
        lastName: fetchedIdentity.lastName,
        profileImageUrl: fetchedIdentity.profileImageUrl,
      });
    }
    // If identity fetch failed, clerkIdentitySyncedAt stays null → will retry
    // next request. This is intentional for transient Clerk outages.
  }

  await ensureConfiguredOwnerPlatformAdmin(dbUser);
  req.dbUser = dbUser;
  next();
}

/**
 * TENANT middleware for standard protected clinical routes.
 *
 * Requires one ACTIVE membership in one ACTIVE organization on EVERY request.
 * Resolves the current database tenant context and attaches req.tenant.
 * Returns distinct error codes for unattached / pending / deactivated /
 * suspended states. requireAuth must run first.
 */
export async function requireTenant(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (!req.dbUser) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const resolution = await resolveTenantContext(req.dbUser.id);
  if (!resolution.ok) {
    const { status, body } = denyResponse(resolution.reason);
    res.status(status).json(body);
    return;
  }
  req.tenant = resolution.context;
  next();
}

/**
 * PLATFORM middleware for /platform/* routes.
 *
 * Requires platform-administration authority (DB-authoritative). Works WITHOUT
 * any tenant membership — platform admins get no clinical access unless
 * separately made members. requireAuth must run first.
 */
export async function requirePlatformAdmin(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (!req.dbUser) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const allowed = await isPlatformAdmin(req.dbUser.id);
  if (!allowed) {
    res.status(403).json({ error: "Platform administrators only." });
    return;
  }
  req.isPlatformAdmin = true;
  next();
}

/**
 * Private licensing-workspace middleware. It verifies a database assignment for
 * the exact signed-in Aspire user and does not establish tenant membership.
 */
export async function requireLicensingWorkspace(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (!req.dbUser) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const workspace = await resolveLicensingWorkspace(req.dbUser.id);
  if (!workspace) {
    res.status(403).json({
      error: "Licensing access is not available for this account.",
      code: "licensing_access_denied",
    });
    return;
  }

  req.licensingWorkspace = workspace;
  next();
}
