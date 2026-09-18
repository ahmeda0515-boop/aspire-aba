import { Router, type IRouter } from "express";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  db,
  organizationsTable,
  organizationAuditTable,
} from "@workspace/db";
import {
  requireAuth,
  requireLicensingWorkspace,
} from "../middlewares/requireAuth";
import { countActiveSeats } from "../lib/tenant";
import { activeSeatFloor } from "../lib/seats";
import { actorDisplayName } from "../lib/clerkInvitationService";
import {
  PRIVATE_LICENSING_AUDIT_EVENTS,
  PRIVATE_LICENSING_AUDIT_EVENT_TYPES,
} from "../lib/privateLicensingAudit";

const router: IRouter = Router();

// This workspace is independent from clinical tenant membership.
router.use("/licensing/workspace", requireAuth, requireLicensingWorkspace);

function serializeWorkspace(
  organization: {
    id: number;
    name: string;
    status: string;
    seatLimit: number;
    createdAt: Date;
  },
  activeSeats: number,
) {
  return {
    organizationId: organization.id,
    organizationName: organization.name,
    organizationStatus: organization.status,
    seatLimit: organization.seatLimit,
    activeSeats,
    availableSeats: Math.max(0, organization.seatLimit - activeSeats),
    createdAt: organization.createdAt,
  };
}

router.get("/licensing/workspace", async (req, res): Promise<void> => {
  const workspace = req.licensingWorkspace!;
  const activeSeats = await countActiveSeats(workspace.organization.id);
  res.json(serializeWorkspace(workspace.organization, activeSeats));
});

router.patch("/licensing/workspace", async (req, res): Promise<void> => {
  const rawSeatLimit = (req.body as { seatLimit?: unknown }).seatLimit;
  if (!Number.isInteger(rawSeatLimit) || (rawSeatLimit as number) < 1) {
    res.status(400).json({ error: "seatLimit must be an integer >= 1" });
    return;
  }

  const workspace = req.licensingWorkspace!;
  const nextSeatLimit = rawSeatLimit as number;
  const result = await db.transaction(async (tx) => {
    const [organization] = await tx
      .select()
      .from(organizationsTable)
      .where(eq(organizationsTable.id, workspace.organization.id))
      .for("update")
      .limit(1);

    if (!organization) return { code: 404 as const };
    if (organization.status === "archived" || organization.archiveStartedAt) {
      return {
        code: 409 as const,
        reason:
          organization.status === "archived"
            ? "organization_archived"
            : "organization_archiving",
      };
    }

    const floor = await activeSeatFloor(tx, organization.id);
    if (nextSeatLimit < floor) return { code: 409 as const, floor };

    if (nextSeatLimit === organization.seatLimit) {
      return { code: 200 as const, organization };
    }

    const [updated] = await tx
      .update(organizationsTable)
      .set({ seatLimit: nextSeatLimit })
      .where(eq(organizationsTable.id, organization.id))
      .returning();

    await tx.insert(organizationAuditTable).values({
      organizationId: organization.id,
      organizationName: organization.name,
      actorUserId: req.dbUser.id,
      actorName: actorDisplayName(req.dbUser),
      eventType: PRIVATE_LICENSING_AUDIT_EVENTS.seatLimitChanged,
      beforeState: { seatLimit: organization.seatLimit },
      afterState: { seatLimit: updated.seatLimit, source: "private_licensing_workspace" },
    });

    return { code: 200 as const, organization: updated };
  });

  if (result.code === 404) {
    res.status(404).json({ error: "Organization not found" });
    return;
  }
  if (result.code === 409) {
    if ("reason" in result) {
      res.status(409).json({
        error: "Licensing changes are unavailable while this organization is being archived.",
        code: result.reason,
      });
      return;
    }
    res.status(409).json({
      error: `seatLimit cannot be below the current active member count (${result.floor}).`,
      code: "seat_limit_below_active",
    });
    return;
  }

  const activeSeats = await countActiveSeats(result.organization.id);
  res.json(serializeWorkspace(result.organization, activeSeats));
});

router.get("/licensing/workspace/audit", async (req, res): Promise<void> => {
  const workspace = req.licensingWorkspace!;
  const events = await db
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
    .where(
      and(
        eq(
          organizationAuditTable.organizationId,
          workspace.organization.id,
        ),
        inArray(
          organizationAuditTable.eventType,
          PRIVATE_LICENSING_AUDIT_EVENT_TYPES,
        ),
      ),
    )
    .orderBy(desc(organizationAuditTable.createdAt), desc(organizationAuditTable.id))
    .limit(25);

  res.json({ events });
});

export default router;