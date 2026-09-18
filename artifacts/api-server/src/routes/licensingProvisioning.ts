import { Router, type IRouter } from "express";
import { getAuth } from "@clerk/express";
import {
  requireAuth,
  requirePlatformAdmin,
} from "../middlewares/requireAuth";
import { getActiveClerkClient } from "../lib/clerkConfig";
import { normalizeEmail } from "../lib/invitations";
import { countActiveSeats } from "../lib/tenant";
import {
  provisionPrivateLicensingWorkspace,
} from "../lib/privateLicensingProvisioning";

const router: IRouter = Router();
router.use(
  "/platform/licensing/provision",
  requireAuth,
  requirePlatformAdmin,
);

/**
 * One-time production provisioning endpoint.
 *
 * This is not a general assignment API and accepts no target user or
 * organization from the client. It succeeds only when:
 * - the caller is the sole database-authoritative platform administrator;
 * - Clerk re-verifies the caller's primary email and it matches the local user;
 * - exactly one organization has the expected Aspire Counseling name; and
 * - the workspace has not already been assigned to another user.
 *
 * Once assigned, the stored organization/user IDs are authoritative and this
 * endpoint cannot replace them.
 */
router.post(
  "/platform/licensing/provision",
  async (req, res): Promise<void> => {
    const clerkUserId = getAuth(req).userId;
    if (!clerkUserId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    let verifiedEmail: string | null = null;
    try {
      const clerkUser = await getActiveClerkClient().users.getUser(clerkUserId);
      const primaryEmail = clerkUser.emailAddresses.find(
        (email) => email.id === clerkUser.primaryEmailAddressId,
      );
      if (primaryEmail?.verification?.status === "verified") {
        verifiedEmail = primaryEmail.emailAddress;
      }
    } catch {
      res.status(502).json({
        error: "Could not re-verify the provisioning identity. Try again.",
      });
      return;
    }

    if (!verifiedEmail || !req.dbUser.email ||
      normalizeEmail(verifiedEmail) !== normalizeEmail(req.dbUser.email)) {
      res.status(403).json({
        error:
          "A verified Clerk identity matching the local Aspire account is required.",
        code: "verified_identity_required",
      });
      return;
    }

    const result = await provisionPrivateLicensingWorkspace(
      req.dbUser,
      verifiedEmail,
      "sole_verified_platform_administrator_provisioning",
    );

    if (result.code === "not_sole_platform_admin") {
      res.status(403).json({
        error:
          "Provisioning requires the sole database-authoritative platform administrator.",
        code: result.code,
      });
      return;
    }
    if (result.code === "organization_not_found") {
      res.status(404).json({
        error: "Aspire Counseling and Consulting Services was not found.",
        code: result.code,
      });
      return;
    }
    if (result.code === "organization_ambiguous") {
      res.status(409).json({
        error:
          "More than one matching Aspire Counseling organization exists. Provisioning stopped.",
        code: result.code,
      });
      return;
    }
    if (result.code === "assigned_to_another_user") {
      res.status(409).json({
        error:
          "The private licensing workspace already has a designated administrator.",
        code: result.code,
      });
      return;
    }
    if (result.code === "verified_identity_required") {
      res.status(403).json({
        error:
          "A verified Clerk identity matching the local Aspire account is required.",
        code: result.code,
      });
      return;
    }
    if (!("organization" in result)) {
      res.status(500).json({
        error: "Licensing provisioning did not complete.",
      });
      return;
    }

    const activeSeats = await countActiveSeats(result.organization.id);
    res.status(result.code === "already_assigned" ? 200 : 201).json({
      organizationId: result.organization.id,
      organizationName: result.organization.name,
      organizationStatus: result.organization.status,
      seatLimit: result.organization.seatLimit,
      activeSeats,
      availableSeats: Math.max(
        0,
        result.organization.seatLimit - activeSeats,
      ),
      idempotent: result.code === "already_assigned",
    });
  },
);

export default router;