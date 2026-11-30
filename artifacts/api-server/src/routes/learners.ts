import { Router, type IRouter } from "express";
import { eq, and, inArray } from "drizzle-orm";
import { db, clientsTable, learnerAssignmentsTable } from "@workspace/db";
import { isPrivileged, isOrgAdmin, requireTenantBcbaOrAdmin } from "../lib/rbac";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";
import { parseLearnerProfile, shapeLearnerForRole } from "../lib/learnerProfile";
import { complianceAttention, learnerComplianceItems } from "../lib/learnerCompliance";

const today = () => new Date().toISOString().slice(0, 10);

const router: IRouter = Router();
router.use(requireAuth, requireTenant);

// GET /learners — org-scoped. org_admin/bcba: all org learners; rbt: assigned only
router.get("/learners", async (req, res): Promise<void> => {
  const orgId = req.tenant!.organization.id;
  let learners;
  if (isPrivileged(req.tenant!.membership.role)) {
    learners = await db.select().from(clientsTable)
      .where(eq(clientsTable.organizationId, orgId))
      .orderBy(clientsTable.name);
  } else {
    const assignments = await db
      .select({ learnerId: learnerAssignmentsTable.learnerId })
      .from(learnerAssignmentsTable)
      .where(eq(learnerAssignmentsTable.therapistId, req.dbUser.id));
    const ids = assignments.map((a) => a.learnerId);
    learners = ids.length > 0
      ? await db.select().from(clientsTable)
          .where(and(eq(clientsTable.organizationId, orgId), inArray(clientsTable.id, ids)))
          .orderBy(clientsTable.name)
      : [];
  }
  const privileged = isPrivileged(req.tenant!.membership.role);
  res.json({ learners: learners.map((learner) => shapeLearnerForRole(learner, privileged)) });
});

// GET /learners/compliance — bcba/admin. Learners with CMDE, ITP review,
// consent or MA ID items that are overdue, missing, or due within 30 days.
// Registered before /learners/:id so "compliance" is not read as an id.
router.get("/learners/compliance", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const learners = await db.select().from(clientsTable)
    .where(eq(clientsTable.organizationId, req.tenant!.organization.id))
    .orderBy(clientsTable.name);
  const date = today();
  const items = learners
    .map((learner) => ({
      learnerId: learner.id,
      learnerName: learner.name,
      items: complianceAttention(learnerComplianceItems(learner, date)),
    }))
    .filter((learner) => learner.items.length > 0);
  res.json({ learners: items });
});

// POST /learners — bcba/admin only
router.post("/learners", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const { name, dateOfBirth, diagnosis, notes } = req.body;
  if (!name) { res.status(400).json({ error: "name is required" }); return; }
  const profile = parseLearnerProfile(req.body ?? {}, today());
  if (!profile.ok) { res.status(400).json({ error: profile.error }); return; }
  const [learner] = await db.insert(clientsTable)
    .values({
      organizationId: req.tenant!.organization.id,
      therapistId: req.dbUser.id,
      name,
      dateOfBirth,
      diagnosis,
      notes,
      ...profile.values,
    })
    .returning();
  res.status(201).json({ learner });
});

// GET /learners/:id — org-scoped; role-checked inline
router.get("/learners/:id", async (req, res): Promise<void> => {
  const id = parseInt(req.params.id as string, 10);
  const [learner] = await db.select().from(clientsTable)
    .where(and(eq(clientsTable.id, id), eq(clientsTable.organizationId, req.tenant!.organization.id)));
  if (!learner) { res.status(404).json({ error: "Learner not found" }); return; }

  if (!isPrivileged(req.tenant!.membership.role)) {
    const [assignment] = await db.select({ learnerId: learnerAssignmentsTable.learnerId })
      .from(learnerAssignmentsTable)
      .where(and(eq(learnerAssignmentsTable.learnerId, id), eq(learnerAssignmentsTable.therapistId, req.dbUser.id)));
    if (!assignment) { res.status(403).json({ error: "Access denied" }); return; }
  }

  const privileged = isPrivileged(req.tenant!.membership.role);
  res.json({
    learner: shapeLearnerForRole(learner, privileged),
    compliance: privileged ? learnerComplianceItems(learner, today()) : undefined,
  });
});

// PATCH /learners/:id — bcba/admin only
router.patch("/learners/:id", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const id = parseInt(req.params.id as string, 10);
  const { name, dateOfBirth, diagnosis, notes } = req.body;
  const profile = parseLearnerProfile(req.body ?? {}, today());
  if (!profile.ok) { res.status(400).json({ error: profile.error }); return; }
  const [learner] = await db.update(clientsTable)
    .set({ ...(name && { name }), dateOfBirth, diagnosis, notes, ...profile.values })
    .where(and(eq(clientsTable.id, id), eq(clientsTable.organizationId, req.tenant!.organization.id)))
    .returning();
  if (!learner) { res.status(404).json({ error: "Learner not found" }); return; }
  res.json({ learner });
});

// DELETE /learners/:id — org admin only
router.delete("/learners/:id", async (req, res): Promise<void> => {
  if (!isOrgAdmin(req.tenant!.membership.role)) { res.status(403).json({ error: "Organization administrators only" }); return; }
  const id = parseInt(req.params.id as string, 10);
  const [deleted] = await db.delete(clientsTable)
    .where(and(eq(clientsTable.id, id), eq(clientsTable.organizationId, req.tenant!.organization.id)))
    .returning();
  if (!deleted) { res.status(404).json({ error: "Learner not found" }); return; }
  res.sendStatus(204);
});

export default router;
