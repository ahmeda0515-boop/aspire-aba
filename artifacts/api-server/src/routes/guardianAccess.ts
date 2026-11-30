import { Router, type IRouter } from "express";
import { and, desc, eq } from "drizzle-orm";
import { clientsTable, db, guardianAccessTable } from "@workspace/db";
import { requireTenantBcbaOrAdmin } from "../lib/rbac";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";
import { parseGuardianGrant } from "../lib/guardianGrant";

/**
 * Staff management of family-portal access (BCBA / administrators).
 */
const router: IRouter = Router();
router.use(
  ["/learners/:learnerId/guardian-access", "/guardian-access"],
  requireAuth, requireTenant, requireTenantBcbaOrAdmin,
);

function positiveInt(value: unknown): number | null {
  const parsed = Number(value);
  return typeof value === "string" && Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

async function learnerInOrganization(learnerId: number, organizationId: number): Promise<boolean> {
  const [learner] = await db.select({ id: clientsTable.id }).from(clientsTable)
    .where(and(eq(clientsTable.id, learnerId), eq(clientsTable.organizationId, organizationId)));
  return Boolean(learner);
}

function publicGrant(row: typeof guardianAccessTable.$inferSelect) {
  return {
    id: row.id,
    learnerId: row.learnerId,
    email: row.email,
    guardianName: row.guardianName,
    relationship: row.relationship,
    status: row.status,
    claimed: row.userId != null,
    grantedAt: row.grantedAt,
    claimedAt: row.claimedAt,
    lastViewedAt: row.lastViewedAt,
    revokedAt: row.revokedAt,
  };
}

router.get("/learners/:learnerId/guardian-access", async (req, res): Promise<void> => {
  const learnerId = positiveInt(req.params.learnerId);
  const orgId = req.tenant!.organization.id;
  if (!learnerId || !(await learnerInOrganization(learnerId, orgId))) {
    res.status(404).json({ error: "Learner not found" });
    return;
  }
  const rows = await db.select().from(guardianAccessTable)
    .where(and(eq(guardianAccessTable.organizationId, orgId), eq(guardianAccessTable.learnerId, learnerId)))
    .orderBy(desc(guardianAccessTable.grantedAt));
  res.json({ access: rows.map(publicGrant) });
});

router.post("/learners/:learnerId/guardian-access", async (req, res): Promise<void> => {
  const learnerId = positiveInt(req.params.learnerId);
  const orgId = req.tenant!.organization.id;
  if (!learnerId || !(await learnerInOrganization(learnerId, orgId))) {
    res.status(404).json({ error: "Learner not found" });
    return;
  }
  const parsed = parseGuardianGrant(req.body ?? {});
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const [existing] = await db.select({ id: guardianAccessTable.id }).from(guardianAccessTable)
    .where(and(
      eq(guardianAccessTable.learnerId, learnerId),
      eq(guardianAccessTable.email, parsed.value.email),
      eq(guardianAccessTable.status, "active"),
    ));
  if (existing) {
    res.status(409).json({ error: "This email already has portal access for this learner" });
    return;
  }
  const [row] = await db.insert(guardianAccessTable).values({
    organizationId: orgId,
    learnerId,
    ...parsed.value,
    grantedById: req.dbUser.id,
  }).returning();
  res.status(201).json({ access: publicGrant(row) });
});

router.post("/guardian-access/:id/revoke", async (req, res): Promise<void> => {
  const id = positiveInt(req.params.id);
  if (!id) {
    res.status(404).json({ error: "Access not found" });
    return;
  }
  const [row] = await db.update(guardianAccessTable)
    .set({ status: "revoked", revokedAt: new Date(), revokedById: req.dbUser.id })
    .where(and(
      eq(guardianAccessTable.id, id),
      eq(guardianAccessTable.organizationId, req.tenant!.organization.id),
      eq(guardianAccessTable.status, "active"),
    ))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Active access not found" });
    return;
  }
  res.json({ access: publicGrant(row) });
});

export default router;
