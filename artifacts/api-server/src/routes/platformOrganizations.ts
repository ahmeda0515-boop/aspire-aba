import { Router, type IRouter } from "express";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  organizationsTable,
  organizationMembershipsTable,
  organizationInvitationsTable,
  organizationAuditTable,
  organizationLicensingAdministratorsTable,
  clientsTable,
  clinicSettingsTable,
  complianceAuditTable,
  eidbiDirectHoursTable,
  eidbiSupervisionLogsTable,
  programsTable,
  programTrialsTable,
  programTemplatesTable,
  sessionNotesTable,
  treatmentPlansTable,
  vbmappAssessmentsTable,
  DEFAULT_ORGANIZATION_ID,
} from "@workspace/db";
import { requireAuth, requirePlatformAdmin } from "../middlewares/requireAuth";
import { countActiveSeats } from "../lib/tenant";
import { activeSeatFloor } from "../lib/seats";
import {
  isValidEmail,
  normalizeEmail,
  sanitizeFailureReason,
} from "../lib/invitations";
import {
  createClerkInvitationForRecord,
  revokeClerkInvitationById,
  publicInvitation,
  actorDisplayName,
} from "../lib/clerkInvitationService";
import { getActiveClerkClient } from "../lib/clerkConfig";

const router: IRouter = Router();
const OUTSTANDING_INVITATION_STATUSES = [
  "pending",
  "provisioning",
  "revoking",
] as const;

// Scope this middleware to the platform path. These route modules are composed
// on one parent router, so a pathless router.use() would also guard unrelated
// routes that happen to be mounted after this module.
//
// Platform routes require verified identity AND platform authority. They work
// WITHOUT any tenant membership (no requireTenant here) — a platform admin
// gets no clinical access from these routes.
router.use("/platform/organizations", requireAuth, requirePlatformAdmin);

// ─── Helpers ──────────────────────────────────────────────────────────────────

const ORG_STATUSES = ["active", "suspended", "archived"] as const;
const EDITABLE_ORG_STATUSES = ["active", "suspended"] as const;
type PlatformTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Parse a positive integer id from a route param. */
function parseId(raw: string | string[] | undefined): number | null {
  const s = Array.isArray(raw) ? raw[0] : raw;
  const n = Number.parseInt(s ?? "", 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

async function serializeOrganization(
  organization: typeof organizationsTable.$inferSelect,
) {
  return {
    id: organization.id,
    name: organization.name,
    status: organization.status,
    seatLimit: organization.seatLimit,
    isSample: organization.isSample,
    isOperatingOrganization:
      organization.id === DEFAULT_ORGANIZATION_ID,
    activeSeats: await countActiveSeats(organization.id),
    createdAt: organization.createdAt,
    archiveStartedAt: organization.archiveStartedAt,
    archivedAt: organization.archivedAt,
    archivedByUserId: organization.archivedByUserId,
  };
}

async function findSampleDeletionBlocker(
  tx: PlatformTx,
  organizationId: number,
): Promise<string | null> {
  const checks: Array<{
    name: string;
    run: () => Promise<unknown[]>;
  }> = [
    {
      name: "memberships",
      run: () =>
        tx.select({ id: organizationMembershipsTable.id })
          .from(organizationMembershipsTable)
          .where(eq(organizationMembershipsTable.organizationId, organizationId))
          .limit(1),
    },
    {
      name: "learners",
      run: () =>
        tx.select({ id: clientsTable.id })
          .from(clientsTable)
          .where(eq(clientsTable.organizationId, organizationId))
          .limit(1),
    },
    {
      name: "licensing assignment",
      run: () =>
        tx.select({ id: organizationLicensingAdministratorsTable.organizationId })
          .from(organizationLicensingAdministratorsTable)
          .where(eq(organizationLicensingAdministratorsTable.organizationId, organizationId))
          .limit(1),
    },
    {
      name: "accepted invitations",
      run: () =>
        tx.select({ id: organizationInvitationsTable.id })
          .from(organizationInvitationsTable)
          .where(and(
            eq(organizationInvitationsTable.organizationId, organizationId),
            eq(organizationInvitationsTable.status, "accepted"),
          ))
          .limit(1),
    },
    {
      name: "clinic settings",
      run: () =>
        tx.select({ id: clinicSettingsTable.id })
          .from(clinicSettingsTable)
          .where(eq(clinicSettingsTable.organizationId, organizationId))
          .limit(1),
    },
    {
      name: "compliance audit data",
      run: () =>
        tx.select({ id: complianceAuditTable.id })
          .from(complianceAuditTable)
          .where(eq(complianceAuditTable.organizationId, organizationId))
          .limit(1),
    },
    {
      name: "EIDBI direct-hour data",
      run: () =>
        tx.select({ id: eidbiDirectHoursTable.id })
          .from(eidbiDirectHoursTable)
          .where(eq(eidbiDirectHoursTable.organizationId, organizationId))
          .limit(1),
    },
    {
      name: "EIDBI supervision data",
      run: () =>
        tx.select({ id: eidbiSupervisionLogsTable.id })
          .from(eidbiSupervisionLogsTable)
          .where(eq(eidbiSupervisionLogsTable.organizationId, organizationId))
          .limit(1),
    },
    {
      name: "programs",
      run: () =>
        tx.select({ id: programsTable.id })
          .from(programsTable)
          .where(eq(programsTable.organizationId, organizationId))
          .limit(1),
    },
    {
      name: "program trials",
      run: () =>
        tx.select({ id: programTrialsTable.id })
          .from(programTrialsTable)
          .where(eq(programTrialsTable.organizationId, organizationId))
          .limit(1),
    },
    {
      name: "program templates",
      run: () =>
        tx.select({ id: programTemplatesTable.id })
          .from(programTemplatesTable)
          .where(eq(programTemplatesTable.organizationId, organizationId))
          .limit(1),
    },
    {
      name: "session notes",
      run: () =>
        tx.select({ id: sessionNotesTable.id })
          .from(sessionNotesTable)
          .where(eq(sessionNotesTable.organizationId, organizationId))
          .limit(1),
    },
    {
      name: "treatment plans",
      run: () =>
        tx.select({ id: treatmentPlansTable.id })
          .from(treatmentPlansTable)
          .where(eq(treatmentPlansTable.organizationId, organizationId))
          .limit(1),
    },
    {
      name: "assessments",
      run: () =>
        tx.select({ id: vbmappAssessmentsTable.id })
          .from(vbmappAssessmentsTable)
          .where(eq(vbmappAssessmentsTable.organizationId, organizationId))
          .limit(1),
    },
  ];

  for (const check of checks) {
    if ((await check.run()).length > 0) return check.name;
  }
  return null;
}

// ─── List organizations with seat usage ──────────────────────────────────────

router.get("/platform/organizations", async (_req, res): Promise<void> => {
  const orgs = await db
    .select()
    .from(organizationsTable)
    .orderBy(organizationsTable.name);

  const withUsage = await Promise.all(
    orgs.map(serializeOrganization),
  );

  res.json({ organizations: withUsage });
});

// ─── Organization detail ──────────────────────────────────────────────────────

router.get("/platform/organizations/:orgId", async (req, res): Promise<void> => {
  const orgId = parseId(req.params.orgId);
  if (orgId == null) { res.status(400).json({ error: "Invalid organization id" }); return; }

  const [org] = await db
    .select()
    .from(organizationsTable)
    .where(eq(organizationsTable.id, orgId))
    .limit(1);
  if (!org) { res.status(404).json({ error: "Organization not found" }); return; }

  res.json(await serializeOrganization(org));
});

// ─── Create organization + first-admin invitation ─────────────────────────────

router.post("/platform/organizations", async (req, res): Promise<void> => {
  const body = req.body as {
    name?: unknown;
    status?: unknown;
    seatLimit?: unknown;
    firstAdminEmail?: unknown;
  };

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length === 0 || name.length > 200) {
    res.status(400).json({ error: "name is required (1-200 chars)" }); return;
  }

  const status =
    body.status === undefined
      ? "active"
      : ORG_STATUSES.includes(body.status as (typeof ORG_STATUSES)[number])
        ? (body.status as string)
        : null;
  if (status == null || status === "archived") {
    res.status(400).json({ error: "status must be 'active' or 'suspended'; archived status requires the archive workflow" }); return;
  }

  const seatLimit = typeof body.seatLimit === "number" ? body.seatLimit : Number.NaN;
  if (!Number.isInteger(seatLimit) || seatLimit < 1) {
    res.status(400).json({ error: "seatLimit must be an integer >= 1" }); return;
  }

  if (typeof body.firstAdminEmail !== "string" || !isValidEmail(body.firstAdminEmail)) {
    res.status(400).json({ error: "firstAdminEmail must be a valid email" }); return;
  }
  const email = normalizeEmail(body.firstAdminEmail);

  // Create org + invitation record + audit atomically (invitation starts pending).
  const { organization, invitation } = await db.transaction(async (tx) => {
    const [org] = await tx
      .insert(organizationsTable)
      .values({ name, status, seatLimit })
      .returning();

    const [inv] = await tx
      .insert(organizationInvitationsTable)
      .values({
        organizationId: org.id,
        email,
        role: "org_admin",
        // Keep the durable pre-Clerk state compatible with every deployed
        // database revision. A pending row without a Clerk id is unresolved
        // and continues to block archive/delete until reconciliation.
        status: "pending",
        invitedByUserId: req.dbUser.id,
      })
      .returning();

    await tx.insert(organizationAuditTable).values({
      organizationId: org.id,
      organizationName: org.name,
      actorUserId: req.dbUser.id,
      actorName: actorDisplayName(req.dbUser),
      eventType: "organization_created",
      afterState: { name: org.name, status: org.status, seatLimit: org.seatLimit },
    });

    return { organization: org, invitation: inv };
  });

  // Create the Clerk invitation outside the DB txn (external side-effect).
  const bound = await createClerkInvitationForRecord(invitation, req.dbUser);

  res.status(201).json({
    id: organization.id,
    name: organization.name,
    status: organization.status,
    seatLimit: organization.seatLimit,
    invitation: publicInvitation(bound),
  });
});

// ─── Update seat limit / status ───────────────────────────────────────────────

router.patch("/platform/organizations/:orgId", async (req, res): Promise<void> => {
  const orgId = parseId(req.params.orgId);
  if (orgId == null) { res.status(400).json({ error: "Invalid organization id" }); return; }

  const body = req.body as { status?: unknown; seatLimit?: unknown };

  let nextStatus: string | undefined;
  if (body.status !== undefined) {
    if (!EDITABLE_ORG_STATUSES.includes(body.status as (typeof EDITABLE_ORG_STATUSES)[number])) {
      res.status(400).json({ error: "status must be 'active' or 'suspended'; archived status requires the archive workflow" }); return;
    }
    nextStatus = body.status as string;
  }

  let nextSeatLimit: number | undefined;
  if (body.seatLimit !== undefined) {
    if (!Number.isInteger(body.seatLimit) || (body.seatLimit as number) < 1) {
      res.status(400).json({ error: "seatLimit must be an integer >= 1" }); return;
    }
    nextSeatLimit = body.seatLimit as number;
  }

  if (nextStatus === undefined && nextSeatLimit === undefined) {
    res.status(400).json({ error: "Nothing to update" }); return;
  }

  const result = await db.transaction(async (tx) => {
    const [org] = await tx
      .select()
      .from(organizationsTable)
      .where(eq(organizationsTable.id, orgId))
      .for("update")
      .limit(1);
    if (!org) return { code: 404 as const };
    if (org.status === "archived") return { code: 409 as const, reason: "archived" as const };

    if (nextSeatLimit !== undefined) {
      const floor = await activeSeatFloor(tx, orgId);
      if (nextSeatLimit < floor) {
        return { code: 409 as const, floor };
      }
    }

    const set: Record<string, unknown> = {};
    if (nextStatus !== undefined) set.status = nextStatus;
    if (nextSeatLimit !== undefined) set.seatLimit = nextSeatLimit;

    const [updated] = await tx
      .update(organizationsTable)
      .set(set)
      .where(eq(organizationsTable.id, orgId))
      .returning();

    if (nextStatus !== undefined && nextStatus !== org.status) {
      await tx.insert(organizationAuditTable).values({
        organizationId: org.id,
        organizationName: org.name,
        actorUserId: req.dbUser.id,
        actorName: actorDisplayName(req.dbUser),
        eventType: "organization_status_changed",
        beforeState: { status: org.status },
        afterState: { status: updated.status },
      });
    }
    if (nextSeatLimit !== undefined && nextSeatLimit !== org.seatLimit) {
      await tx.insert(organizationAuditTable).values({
        organizationId: org.id,
        organizationName: org.name,
        actorUserId: req.dbUser.id,
        actorName: actorDisplayName(req.dbUser),
        eventType: "seat_limit_changed",
        beforeState: { seatLimit: org.seatLimit },
        afterState: { seatLimit: updated.seatLimit },
      });
    }
    return { code: 200 as const, org: updated };
  });

  if (result.code === 404) { res.status(404).json({ error: "Organization not found" }); return; }
  if (result.code === 409 && result.reason === "archived") {
    res.status(409).json({
      error: "Archived organizations cannot be edited or unarchived.",
      code: "organization_archived",
    });
    return;
  }
  if (result.code === 409) {
    res.status(409).json({
      error: `seatLimit cannot be below the current active member count (${result.floor}).`,
      code: "seat_limit_below_active",
    });
    return;
  }
  res.json({
    id: result.org.id,
    name: result.org.name,
    status: result.org.status,
    seatLimit: result.org.seatLimit,
    activeSeats: await countActiveSeats(result.org.id),
  });
});

// ─── Archive an organization without removing its clinical history ─────────────

router.post("/platform/organizations/:orgId/archive", async (req, res): Promise<void> => {
  const orgId = parseId(req.params.orgId);
  if (orgId == null) {
    res.status(400).json({ error: "Invalid organization id" });
    return;
  }
  if (orgId === DEFAULT_ORGANIZATION_ID) {
    res.status(409).json({
      error:
        "Aspire's operating organization cannot be archived because it contains the platform's existing tenant records.",
      code: "operating_organization_cannot_be_archived",
    });
    return;
  }
  const confirmationName =
    typeof req.body?.confirmationName === "string" ? req.body.confirmationName : "";

  // This marker is deliberately committed before contacting Clerk. It prevents
  // invitation creation/acceptance paths from granting access mid-archive.
  const preparation = await db.transaction(async (tx) => {
    const [organization] = await tx
      .select()
      .from(organizationsTable)
      .where(eq(organizationsTable.id, orgId))
      .for("update")
      .limit(1);
    if (!organization) return { code: "not_found" as const };
    if (confirmationName !== organization.name) return { code: "name_mismatch" as const };
    if (organization.status === "archived") return { code: "archived" as const, organization };
    if (organization.deletionStartedAt) return { code: "deleting" as const };
    if (organization.archiveStartedAt) return { code: "archiving" as const };

    const outstandingInvitations = await tx
      .select()
      .from(organizationInvitationsTable)
      .where(and(
        eq(organizationInvitationsTable.organizationId, orgId),
        inArray(organizationInvitationsTable.status, [...OUTSTANDING_INVITATION_STATUSES]),
      ))
      .orderBy(desc(organizationInvitationsTable.createdAt));
    if (outstandingInvitations.some((invitation) => invitation.status === "provisioning")) {
      return { code: "provisioning" as const };
    }

    await tx.update(organizationsTable)
      .set({ archiveStartedAt: new Date() })
      .where(eq(organizationsTable.id, orgId));
    return { code: "ready" as const, outstandingInvitations };
  });

  if (preparation.code === "not_found") {
    res.status(404).json({ error: "Organization not found" }); return;
  }
  if (preparation.code === "name_mismatch") {
    res.status(400).json({
      error: "Type the exact organization name to confirm archival.",
      code: "organization_name_mismatch",
    }); return;
  }
  if (preparation.code === "archived") {
    res.json({
      ...(await serializeOrganization(preparation.organization)),
      alreadyArchived: true,
    }); return;
  }
  if (preparation.code === "deleting" || preparation.code === "archiving") {
    res.status(409).json({
      error: preparation.code === "deleting"
        ? "Organization deletion is already in progress."
        : "Organization archival is already in progress.",
      code: preparation.code === "deleting" ? "organization_deleting" : "organization_archiving",
    }); return;
  }
  if (preparation.code === "provisioning") {
    res.status(409).json({
      error: "An invitation has unresolved provisioning and must be resolved before archival.",
      code: "invitation_provisioning",
    }); return;
  }

  const clearArchiveStartedAt = async () => {
    await db.update(organizationsTable)
      .set({ archiveStartedAt: null })
      .where(eq(organizationsTable.id, orgId));
  };

  try {
    const clerkClient = getActiveClerkClient();
    const localClerkIds = new Set(
      preparation.outstandingInvitations.flatMap((invitation) =>
        invitation.clerkInvitationId ? [invitation.clerkInvitationId] : [],
      ),
    );
    const listMatchingInvitations = async () => {
      const matching: Array<{ id: string; status: string }> = [];
      const limit = 100;
      for (let offset = 0; ; offset += limit) {
        const page = await clerkClient.invitations.getInvitationList({ limit, offset });
        for (const invitation of page.data) {
          const metadataOrganizationId = Number(
            (invitation.publicMetadata as Record<string, unknown> | null)?.organizationId,
          );
          if (metadataOrganizationId === orgId || localClerkIds.has(invitation.id)) {
            matching.push({ id: invitation.id, status: invitation.status });
          }
        }
        if (page.data.length < limit) break;
      }
      return matching;
    };

    const beforeRevocation = await listMatchingInvitations();
    for (const invitation of beforeRevocation) {
      if (invitation.status === "pending") {
        await clerkClient.invitations.revokeInvitation(invitation.id);
      }
    }
    // Second authoritative read prevents an accept/revoke race from silently
    // leaving a pending Clerk invitation after local access is deactivated.
    const afterRevocation = await listMatchingInvitations();
    if (afterRevocation.some((invitation) => invitation.status === "pending")) {
      throw new Error("Clerk invitation remained pending after revocation");
    }
  } catch (err) {
    req.log.warn(
      { reason: sanitizeFailureReason(err) },
      "Could not reconcile Clerk invitations before organization archival",
    );
    await clearArchiveStartedAt();
    res.status(502).json({
      error: "Could not release every pending invitation. Please retry before archiving this organization.",
      code: "invitation_revocation_failed",
    });
    return;
  }

  const archive = await db.transaction(async (tx) => {
    const [organization] = await tx.select().from(organizationsTable)
      .where(eq(organizationsTable.id, orgId)).for("update").limit(1);
    if (!organization) return { code: "not_found" as const };
    if (organization.status === "archived") return { code: "already_archived" as const, organization };
    if (!organization.archiveStartedAt || organization.deletionStartedAt) {
      return { code: "interrupted" as const };
    }

    const outstanding = await tx.select().from(organizationInvitationsTable).where(and(
      eq(organizationInvitationsTable.organizationId, orgId),
      inArray(organizationInvitationsTable.status, [...OUTSTANDING_INVITATION_STATUSES]),
    ));
    const memberships = await tx.select({ id: organizationMembershipsTable.id, status: organizationMembershipsTable.status })
      .from(organizationMembershipsTable)
      .where(eq(organizationMembershipsTable.organizationId, orgId));
    const deactivatedMembershipCount = memberships.filter((membership) =>
      membership.status !== "deactivated",
    ).length;

    await tx.update(organizationInvitationsTable).set({ status: "revoked" }).where(and(
      eq(organizationInvitationsTable.organizationId, orgId),
      inArray(organizationInvitationsTable.status, [...OUTSTANDING_INVITATION_STATUSES]),
    ));
    await tx.update(organizationMembershipsTable).set({ status: "deactivated" })
      .where(eq(organizationMembershipsTable.organizationId, orgId));
    const archivedAt = new Date();
    const [updated] = await tx.update(organizationsTable).set({
      status: "archived",
      archivedAt,
      archivedByUserId: req.dbUser.id,
      archiveStartedAt: null,
    }).where(eq(organizationsTable.id, orgId)).returning();
    await tx.insert(organizationAuditTable).values({
      organizationId: organization.id,
      organizationName: organization.name,
      actorUserId: req.dbUser.id,
      actorName: actorDisplayName(req.dbUser),
      eventType: "organization_archived",
      beforeState: { status: organization.status },
      afterState: {
        status: "archived",
        revokedInvitationCount: outstanding.length,
        deactivatedMembershipCount,
      },
    });
    return { code: "archived" as const, organization: updated, revokedInvitationCount: outstanding.length, deactivatedMembershipCount };
  });

  if (archive.code === "not_found") {
    res.status(404).json({ error: "Organization not found" }); return;
  }
  if (archive.code === "interrupted") {
    res.status(409).json({ error: "Organization archival was interrupted. Please retry.", code: "organization_archiving" }); return;
  }
  if (archive.code === "already_archived") {
    res.json({
      ...(await serializeOrganization(archive.organization)),
      alreadyArchived: true,
    });
    return;
  }
  res.json({
    ...(await serializeOrganization(archive.organization)),
    revokedInvitationCount: archive.revokedInvitationCount,
    deactivatedMembershipCount: archive.deactivatedMembershipCount,
    alreadyArchived: false,
  });
});

router.post(
  "/platform/organizations/:orgId/mark-sample",
  async (req, res): Promise<void> => {
    const orgId = parseId(req.params.orgId);
    if (orgId == null) {
      res.status(400).json({ error: "Invalid organization id" });
      return;
    }
    if (orgId === DEFAULT_ORGANIZATION_ID) {
      res.status(409).json({
        error:
          "Aspire's operating organization cannot be converted to sample data.",
        code: "operating_organization_protected",
      });
      return;
    }
    const confirmationName =
      typeof req.body?.confirmationName === "string"
        ? req.body.confirmationName.trim()
        : "";

    const result = await db.transaction(async (tx) => {
      const [organization] = await tx
        .select()
        .from(organizationsTable)
        .where(eq(organizationsTable.id, orgId))
        .for("update")
        .limit(1);
      if (!organization) return { code: "not_found" as const };
      if (organization.status === "archived") return { code: "archived" as const };
      if (confirmationName !== organization.name) {
        return { code: "name_mismatch" as const };
      }
      if (organization.deletionStartedAt) {
        return { code: "deleting" as const };
      }
      if (organization.isSample) {
        return { code: "marked" as const, organization };
      }

      const blocker = await findSampleDeletionBlocker(tx, orgId);
      if (blocker) return { code: "not_empty" as const, blocker };

      const [updated] = await tx
        .update(organizationsTable)
        .set({ isSample: true })
        .where(eq(organizationsTable.id, orgId))
        .returning();
      await tx.insert(organizationAuditTable).values({
        organizationId: organization.id,
        organizationName: organization.name,
        actorUserId: req.dbUser.id,
        actorName: actorDisplayName(req.dbUser),
        eventType: "organization_marked_sample",
        beforeState: { isSample: false },
        afterState: { isSample: true },
      });
      return { code: "marked" as const, organization: updated };
    });

    if (result.code === "not_found") {
      res.status(404).json({ error: "Organization not found" });
      return;
    }
    if (result.code === "archived") {
      res.status(409).json({
        error: "Archived organizations cannot be edited.",
        code: "organization_archived",
      });
      return;
    }
    if (result.code === "name_mismatch") {
      res.status(400).json({
        error: "Type the exact organization name to confirm it is sample data.",
        code: "organization_name_mismatch",
      });
      return;
    }
    if (result.code === "deleting") {
      res.status(409).json({
        error: "Organization deletion is already in progress.",
        code: "organization_deleting",
      });
      return;
    }
    if (result.code === "not_empty") {
      res.status(409).json({
        error: `This organization cannot be marked as sample because it contains ${result.blocker}.`,
        code: "organization_not_empty",
      });
      return;
    }

    res.json({
      id: result.organization.id,
      name: result.organization.name,
      status: result.organization.status,
      seatLimit: result.organization.seatLimit,
      isSample: result.organization.isSample,
      activeSeats: await countActiveSeats(result.organization.id),
      createdAt: result.organization.createdAt,
    });
  },
);

// ─── Delete an empty sample organization ───────────────────────────────────────

router.delete("/platform/organizations/:orgId", async (req, res): Promise<void> => {
  const orgId = parseId(req.params.orgId);
  if (orgId == null) {
    res.status(400).json({ error: "Invalid organization id" });
    return;
  }
  if (orgId === DEFAULT_ORGANIZATION_ID) {
    res.status(409).json({
      error:
        "Aspire's operating organization cannot be deleted because it contains the platform's existing tenant records.",
      code: "operating_organization_protected",
    });
    return;
  }

  // An accepted invitation may have established a clinical relationship even if
  // a membership reconciliation failed. Never delete that organization as a
  // "sample" record.
  const eligibility = await db.transaction(async (tx) => {
    const [organization] = await tx
      .select()
      .from(organizationsTable)
      .where(eq(organizationsTable.id, orgId))
      .for("update")
      .limit(1);
    if (!organization) return { code: "not_found" as const };
    if (organization.status === "archived") return { code: "archived" as const };

    if (!organization.isSample) return { code: "not_sample" as const };
    const blocker = await findSampleDeletionBlocker(tx, orgId);
    if (blocker) return { code: "not_empty" as const, blocker };

    if (!organization.deletionStartedAt) {
      await tx
        .update(organizationsTable)
        .set({ deletionStartedAt: new Date() })
        .where(eq(organizationsTable.id, orgId));
    }

    const outstandingInvitations = await tx
      .select()
      .from(organizationInvitationsTable)
      .where(
        and(
          eq(organizationInvitationsTable.organizationId, orgId),
          inArray(
            organizationInvitationsTable.status,
            [...OUTSTANDING_INVITATION_STATUSES],
          ),
        ),
      )
      .orderBy(desc(organizationInvitationsTable.createdAt));

    return { code: "eligible" as const, outstandingInvitations };
  });

  if (eligibility.code === "not_found") {
    res.status(404).json({ error: "Organization not found" });
    return;
  }
  if (eligibility.code === "archived") {
    res.status(409).json({
      error: "Archived organizations are retained and cannot be deleted.",
      code: "organization_archived",
    });
    return;
  }
  if (eligibility.code === "not_empty") {
    res.status(409).json({
      error:
        `Only empty sample organizations can be deleted. This organization contains ${eligibility.blocker}.`,
      code: "organization_not_empty",
    });
    return;
  }
  if (eligibility.code === "not_sample") {
    res.status(409).json({
      error:
        "Mark this organization as sample data before deleting it.",
      code: "organization_not_sample",
    });
    return;
  }

  const unresolvedProvisioning = eligibility.outstandingInvitations.some(
    (invitation) => invitation.status === "provisioning",
  );
  if (unresolvedProvisioning) {
    res.status(409).json({
      error:
        "An invitation has unresolved provisioning. Retry the invitation cleanup before deleting this organization.",
      code: "invitation_provisioning",
    });
    return;
  }

  // Reconcile against Clerk itself, not only stored Clerk ids. Every invitation
  // carries organizationId in server-controlled public metadata, so a Clerk
  // success followed by a failed local bind is still discoverable and revocable.
  try {
    const clerkClient = getActiveClerkClient();
    const localClerkIds = new Set(
      eligibility.outstandingInvitations.flatMap((invitation) =>
        invitation.clerkInvitationId ? [invitation.clerkInvitationId] : [],
      ),
    );
    const listMatchingNonRevokedInvitations = async () => {
      const matching: Array<{
        id: string;
        status: string;
      }> = [];
      const limit = 100;
      let offset = 0;
      while (true) {
        const page = await clerkClient.invitations.getInvitationList({
          limit,
          offset,
        });
        for (const invitation of page.data) {
          const metadataOrganizationId = Number(
            (invitation.publicMetadata as Record<string, unknown> | null)
              ?.organizationId,
          );
          if (
            metadataOrganizationId === orgId ||
            localClerkIds.has(invitation.id)
          ) {
            matching.push({
              id: invitation.id,
              status: invitation.status,
            });
          }
        }
        if (page.data.length < limit) break;
        offset += limit;
      }
      return matching;
    };

    const beforeRevocation = await listMatchingNonRevokedInvitations();
    if (beforeRevocation.some((invitation) => invitation.status === "accepted")) {
      res.status(409).json({
        error:
          "This organization has an accepted invitation and cannot be deleted as sample data.",
        code: "organization_not_empty",
      });
      return;
    }
    const nonRevocableBefore = beforeRevocation.find(
      (invitation) =>
        invitation.status !== "pending" && invitation.status !== "expired",
    );
    if (nonRevocableBefore) {
      res.status(409).json({
        error:
          "An invitation is in a non-terminal state and must be resolved before deletion.",
        code: "pending_invitation",
      });
      return;
    }
    for (const invitation of beforeRevocation) {
      if (invitation.status === "pending") {
        await clerkClient.invitations.revokeInvitation(invitation.id);
      }
    }

    // Clerk's list endpoint returns non-revoked invitations. A second read after
    // revocation closes the accept-between-list-and-revoke race: accepted is a
    // hard blocker, pending is an incomplete cleanup, and absence means revoked.
    const afterRevocation = await listMatchingNonRevokedInvitations();
    if (afterRevocation.some((invitation) => invitation.status === "accepted")) {
      res.status(409).json({
        error:
          "This organization has an accepted invitation and cannot be deleted as sample data.",
        code: "organization_not_empty",
      });
      return;
    }
    if (
      afterRevocation.some(
        (invitation) =>
          invitation.status !== "expired" && invitation.status !== "revoked",
      )
    ) {
      res.status(502).json({
        error:
          "Could not verify that every pending invitation was released. Please retry.",
        code: "invitation_revocation_failed",
      });
      return;
    }
  } catch (err) {
    req.log.warn(
      { reason: sanitizeFailureReason(err) },
      "Could not reconcile Clerk invitations before organization deletion",
    );
    res.status(502).json({
      error:
        "Could not release every pending invitation. Please retry before deleting this organization.",
      code: "invitation_revocation_failed",
    });
    return;
  }

  await db
    .update(organizationInvitationsTable)
    .set({ status: "revoked" })
    .where(and(
      eq(organizationInvitationsTable.organizationId, orgId),
      inArray(
        organizationInvitationsTable.status,
        [...OUTSTANDING_INVITATION_STATUSES],
      ),
    ));

  // Re-check under a fresh lock after the external Clerk calls. A real tenant
  // can never be removed if a member or learner appears during deletion.
  const deletion = await db.transaction(async (tx) => {
    const [organization] = await tx
      .select()
      .from(organizationsTable)
      .where(eq(organizationsTable.id, orgId))
      .for("update")
      .limit(1);
    if (!organization) return { code: "not_found" as const };

    if (!organization.isSample || !organization.deletionStartedAt) {
      return { code: "not_sample" as const };
    }
    const blocker = await findSampleDeletionBlocker(tx, orgId);
    if (blocker) {
      await tx
        .update(organizationsTable)
        .set({ deletionStartedAt: null })
        .where(eq(organizationsTable.id, orgId));
      return { code: "not_empty" as const, blocker };
    }

    const [pendingInvitation] = await tx
      .select({ id: organizationInvitationsTable.id })
      .from(organizationInvitationsTable)
      .where(and(
        eq(organizationInvitationsTable.organizationId, orgId),
        inArray(
          organizationInvitationsTable.status,
          [...OUTSTANDING_INVITATION_STATUSES],
        ),
      ))
      .limit(1);
    if (pendingInvitation) return { code: "pending_invitation" as const };

    // Audit rows can retain invitation email snapshots. For an explicitly
    // classified sample organization, remove those snapshots as part of cleanup.
    await tx
      .delete(organizationAuditTable)
      .where(eq(organizationAuditTable.organizationId, orgId));
    await tx.delete(organizationsTable).where(eq(organizationsTable.id, orgId));
    return { code: "deleted" as const, organizationName: organization.name };
  });

  if (deletion.code === "not_found") {
    res.status(404).json({ error: "Organization not found" });
    return;
  }
  if (deletion.code === "not_empty") {
    res.status(409).json({
      error:
        "The organization changed while deletion was in progress and was not deleted.",
      code: "organization_not_empty",
    });
    return;
  }
  if (deletion.code === "not_sample") {
    res.status(409).json({
      error: "Organization is not classified as sample data.",
      code: "organization_not_sample",
    });
    return;
  }
  if (deletion.code === "pending_invitation") {
    res.status(409).json({
      error:
        "A pending invitation appeared while deletion was in progress. Retry deletion.",
      code: "pending_invitation",
    });
    return;
  }

  res.json({
    deletedOrganizationId: orgId,
    deletedOrganizationName: deletion.organizationName,
  });
});

// ─── Invitation status list ───────────────────────────────────────────────────

router.get("/platform/organizations/:orgId/invitations", async (req, res): Promise<void> => {
  const orgId = parseId(req.params.orgId);
  if (orgId == null) { res.status(400).json({ error: "Invalid organization id" }); return; }

  const rows = await db
    .select()
    .from(organizationInvitationsTable)
    .where(eq(organizationInvitationsTable.organizationId, orgId))
    .orderBy(desc(organizationInvitationsTable.createdAt));
  res.json({ invitations: rows.map(publicInvitation) });
});

// ─── Resend invitation ────────────────────────────────────────────────────────

router.post(
  "/platform/organizations/:orgId/invitations/:invitationId/resend",
  async (req, res): Promise<void> => {
    const orgId = parseId(req.params.orgId);
    const invitationId = parseId(req.params.invitationId);
    if (orgId == null || invitationId == null) {
      res.status(400).json({ error: "Invalid id" }); return;
    }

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
      res.status(409).json({ error: "Invitation already accepted." }); return;
    }

    // Never create a replacement while the prior external invitation may still
    // be usable.
    if (existing.clerkInvitationId) {
      const revoked = await revokeClerkInvitationById(
        existing.clerkInvitationId,
        (reason) => req.log.warn({ reason }, "Failed to revoke prior Clerk invitation on resend"),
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
          // Carry forward intendedBtLevel from the original invitation.
          intendedBtLevel: (existing as any).intendedBtLevel ?? null,
          status: "pending",
          invitedByUserId: req.dbUser.id,
        })
        .returning();

      await tx.insert(organizationAuditTable).values({
        organizationId: existing.organizationId,
        actorUserId: req.dbUser.id,
        actorName: actorDisplayName(req.dbUser),
        eventType: "invitation_resent",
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
  },
);

// ─── Organization audit history ───────────────────────────────────────────────

router.get("/platform/organizations/:orgId/audit", async (req, res): Promise<void> => {
  const orgId = parseId(req.params.orgId);
  if (orgId == null) { res.status(400).json({ error: "Invalid organization id" }); return; }

  const rows = await db
    .select({
      id: organizationAuditTable.id,
      organizationId: organizationAuditTable.organizationId,
      organizationName: organizationAuditTable.organizationName,
      actorUserId: organizationAuditTable.actorUserId,
      actorName: organizationAuditTable.actorName,
      eventType: organizationAuditTable.eventType,
      beforeState: organizationAuditTable.beforeState,
      afterState: organizationAuditTable.afterState,
      createdAt: organizationAuditTable.createdAt,
    })
    .from(organizationAuditTable)
    .where(eq(organizationAuditTable.organizationId, orgId))
    .orderBy(desc(organizationAuditTable.createdAt), desc(organizationAuditTable.id));
  res.json({ events: rows });
});

export default router;
