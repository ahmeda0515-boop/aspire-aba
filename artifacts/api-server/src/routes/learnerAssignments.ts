import { Router, type IRouter } from "express";
import { eq, and, inArray, sql } from "drizzle-orm";
import {
  db,
  usersTable,
  organizationMembershipsTable,
  learnerAssignmentsTable,
  learnerAssignmentAuditTable,
} from "@workspace/db";
import { canAccessLearner, requireTenantBcbaOrAdmin } from "../lib/rbac";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";

const router: IRouter = Router();
router.use(requireAuth, requireTenant);

/**
 * Only active RBT memberships in the caller's organization are eligible for a
 * learner assignment. BCBA/admin access is governed separately by tenant RBAC.
 */
async function filterActiveOrgMembers(
  executor: any,
  therapistIds: string[],
  organizationId: number,
): Promise<string[]> {
  const requested = [...new Set(therapistIds.filter((t) => typeof t === "string" && t.length > 0))];
  if (requested.length === 0) return [];
  const rows = await executor
    .select({ userId: organizationMembershipsTable.userId })
    .from(organizationMembershipsTable)
    .where(and(
      inArray(organizationMembershipsTable.userId, requested),
      eq(organizationMembershipsTable.organizationId, organizationId),
      eq(organizationMembershipsTable.status, "active"),
      eq(organizationMembershipsTable.role, "rbt"),
    ));
  return rows.map((r: { userId: string }) => r.userId);
}

// Any role can view assignments for a learner they can access
router.get("/learners/:learnerId/assignments", async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId as string, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }

  const rows = await db
    .select({
      id: usersTable.id,
      email: usersTable.email,
      firstName: usersTable.firstName,
      lastName: usersTable.lastName,
      profileImageUrl: usersTable.profileImageUrl,
      role: organizationMembershipsTable.role,
    })
    .from(learnerAssignmentsTable)
    .innerJoin(usersTable, eq(learnerAssignmentsTable.therapistId, usersTable.id))
    .innerJoin(
      organizationMembershipsTable,
      and(
        eq(organizationMembershipsTable.userId, usersTable.id),
        eq(organizationMembershipsTable.organizationId, req.tenant!.organization.id),
        eq(organizationMembershipsTable.status, "active"),
        eq(organizationMembershipsTable.role, "rbt"),
      ),
    )
    .where(eq(learnerAssignmentsTable.learnerId, learnerId));

  res.json({ therapists: rows });
});

// Replace all assignments — bcba/admin only
router.put("/learners/:learnerId/assignments", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId as string, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }

  const { therapistIds } = req.body as { therapistIds: string[] };
  if (!Array.isArray(therapistIds)) { res.status(400).json({ error: "therapistIds array required" }); return; }
  if (therapistIds.some((therapistId) =>
    typeof therapistId !== "string" ||
    therapistId.length === 0 ||
    therapistId.trim() !== therapistId
  )) {
    res.status(400).json({ error: "Every therapistId must be a non-empty string without surrounding whitespace" });
    return;
  }

  // Reject the whole request when any ID is cross-org, inactive, or not an RBT.
  const requested = [...new Set(therapistIds)];
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${learnerId})`);
    const valid = await filterActiveOrgMembers(tx, requested, req.tenant!.organization.id);
    if (valid.length !== requested.length) return { invalid: true };

    const beforeRows = await tx.select({ therapistId: learnerAssignmentsTable.therapistId })
      .from(learnerAssignmentsTable)
      .where(eq(learnerAssignmentsTable.learnerId, learnerId));
    const beforeIds = beforeRows.map((row) => row.therapistId).sort();
    const afterIds = [...valid].sort();
    if (JSON.stringify(beforeIds) === JSON.stringify(afterIds)) return { invalid: false };

    await tx.delete(learnerAssignmentsTable)
      .where(eq(learnerAssignmentsTable.learnerId, learnerId));
    if (valid.length > 0) {
      await tx.insert(learnerAssignmentsTable).values(
        valid.map((therapistId) => ({ learnerId, therapistId })),
      );
    }
    await tx.insert(learnerAssignmentAuditTable).values({
      organizationId: req.tenant!.organization.id,
      learnerId,
      actorUserId: req.dbUser.id,
      eventType: "learner_bt_assignments_changed",
      beforeState: { therapistIds: beforeIds },
      afterState: { therapistIds: afterIds },
    });
    return { invalid: false };
  });
  if (result.invalid) {
    res.status(400).json({ error: "One or more selected staff are not active BT/RBT members of this organization" });
    return;
  }
  res.json({ ok: true });
});

// Add single — bcba/admin only
router.post("/learners/:learnerId/assignments", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId as string, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }

  const { therapistId } = req.body as { therapistId: string };
  if (!therapistId) { res.status(400).json({ error: "therapistId required" }); return; }

  // The therapist must be an active RBT member of this org.
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${learnerId})`);
    const valid = await filterActiveOrgMembers(tx, [therapistId], req.tenant!.organization.id);
    if (valid.length === 0) return { invalid: true };
    const [existing] = await tx.select({ therapistId: learnerAssignmentsTable.therapistId })
      .from(learnerAssignmentsTable)
      .where(and(
        eq(learnerAssignmentsTable.learnerId, learnerId),
        eq(learnerAssignmentsTable.therapistId, valid[0]),
      ));
    if (!existing) {
      await tx.insert(learnerAssignmentsTable)
        .values({ learnerId, therapistId: valid[0] });
      await tx.insert(learnerAssignmentAuditTable).values({
        organizationId: req.tenant!.organization.id,
        learnerId,
        actorUserId: req.dbUser.id,
        eventType: "learner_bt_assignment_added",
        beforeState: { therapistId: null },
        afterState: { therapistId: valid[0] },
      });
    }
    return { invalid: false };
  });
  if (result.invalid) {
    res.status(400).json({ error: "therapistId is not an active BT/RBT member of this organization" });
    return;
  }
  res.json({ ok: true });
});

// Remove — bcba/admin only
router.delete("/learners/:learnerId/assignments/:therapistId", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId as string, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const therapistId = req.params.therapistId as string;
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${learnerId})`);
    const [existing] = await tx.select({ therapistId: learnerAssignmentsTable.therapistId })
      .from(learnerAssignmentsTable)
      .where(and(
        eq(learnerAssignmentsTable.learnerId, learnerId),
        eq(learnerAssignmentsTable.therapistId, therapistId),
      ));
    if (existing) {
      await tx.delete(learnerAssignmentsTable).where(
        and(
          eq(learnerAssignmentsTable.learnerId, learnerId),
          eq(learnerAssignmentsTable.therapistId, therapistId),
        ),
      );
      await tx.insert(learnerAssignmentAuditTable).values({
        organizationId: req.tenant!.organization.id,
        learnerId,
        actorUserId: req.dbUser.id,
        eventType: "learner_bt_assignment_removed",
        beforeState: { therapistId },
        afterState: { therapistId: null },
      });
    }
  });
  res.sendStatus(204);
});

export default router;
