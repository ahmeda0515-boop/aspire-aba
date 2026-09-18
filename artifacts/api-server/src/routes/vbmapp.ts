import { Router, type IRouter } from "express";
import { eq, and } from "drizzle-orm";
import { db, vbmappAssessmentsTable, vbmappDomainScoresTable } from "@workspace/db";
import { canAccessLearner, requireTenantBcbaOrAdmin } from "../lib/rbac";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";

const router: IRouter = Router();
router.use(requireAuth, requireTenant);

/**
 * Read domain scores for an assessment, tenant-scoped by joining through the
 * already tenant-validated parent assessment. vbmapp_domain_scores has no
 * organizationId column, so this join enforces the tenant boundary in-query.
 */
async function getScoresForAssessment(assessmentId: number, organizationId: number) {
  const rows = await db
    .select({ score: vbmappDomainScoresTable })
    .from(vbmappDomainScoresTable)
    .innerJoin(
      vbmappAssessmentsTable,
      eq(vbmappDomainScoresTable.assessmentId, vbmappAssessmentsTable.id),
    )
    .where(and(
      eq(vbmappDomainScoresTable.assessmentId, assessmentId),
      eq(vbmappAssessmentsTable.organizationId, organizationId),
    ));
  return rows.map((r) => r.score);
}

// List assessments — any role (filtered by access)
router.get("/learners/:learnerId/vbmapp", async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId as string, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const assessments = await db.select().from(vbmappAssessmentsTable)
    .where(and(
      eq(vbmappAssessmentsTable.learnerId, learnerId),
      eq(vbmappAssessmentsTable.organizationId, req.tenant!.organization.id),
    ))
    .orderBy(vbmappAssessmentsTable.assessmentDate);
  res.json({ assessments });
});

// Create — bcba/admin only
router.post("/learners/:learnerId/vbmapp", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId as string, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const { assessmentDate, notes, scores } = req.body;
  if (!assessmentDate) { res.status(400).json({ error: "assessmentDate is required" }); return; }
  const [assessment] = await db.insert(vbmappAssessmentsTable)
    .values({ organizationId: req.tenant!.organization.id, learnerId, assessorId: req.dbUser.id, assessmentDate, notes })
    .returning();
  if (scores && typeof scores === "object") {
    const rows = Object.entries(scores as Record<string, { level1: number; level2: number; level3: number }>)
      .map(([domain, s]) => ({ assessmentId: assessment.id, domain, level1: s.level1 ?? 0, level2: s.level2 ?? 0, level3: s.level3 ?? 0 }));
    if (rows.length > 0) await db.insert(vbmappDomainScoresTable).values(rows);
  }
  const domainScores = await getScoresForAssessment(assessment.id, req.tenant!.organization.id);
  res.status(201).json({ assessment: { ...assessment, scores: domainScores } });
});

// Get single — any role (access-checked)
router.get("/learners/:learnerId/vbmapp/:assessmentId", async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId as string, 10);
  const assessmentId = parseInt(req.params.assessmentId as string, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const [assessment] = await db.select().from(vbmappAssessmentsTable)
    .where(and(
      eq(vbmappAssessmentsTable.id, assessmentId),
      eq(vbmappAssessmentsTable.learnerId, learnerId),
      eq(vbmappAssessmentsTable.organizationId, req.tenant!.organization.id),
    ));
  if (!assessment) { res.status(404).json({ error: "Assessment not found" }); return; }
  const scores = await getScoresForAssessment(assessmentId, req.tenant!.organization.id);
  res.json({ assessment: { ...assessment, scores } });
});

// Update — bcba/admin only
router.patch("/learners/:learnerId/vbmapp/:assessmentId", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId as string, 10);
  const assessmentId = parseInt(req.params.assessmentId as string, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const { assessmentDate, notes, scores } = req.body;
  // Update is org-scoped; a null result means the assessment is not in this
  // tenant, so we never touch its child scores.
  const [assessment] = await db.update(vbmappAssessmentsTable)
    .set({ ...(assessmentDate && { assessmentDate }), notes })
    .where(and(
      eq(vbmappAssessmentsTable.id, assessmentId),
      eq(vbmappAssessmentsTable.learnerId, learnerId),
      eq(vbmappAssessmentsTable.organizationId, req.tenant!.organization.id),
    ))
    .returning();
  if (!assessment) { res.status(404).json({ error: "Assessment not found" }); return; }
  if (scores && typeof scores === "object") {
    // The parent assessment is now tenant-validated, so scoping the scores
    // delete/insert by assessmentId stays within the tenant.
    await db.delete(vbmappDomainScoresTable)
      .where(eq(vbmappDomainScoresTable.assessmentId, assessmentId));
    const rows = Object.entries(scores as Record<string, { level1: number; level2: number; level3: number }>)
      .map(([domain, s]) => ({ assessmentId, domain, level1: s.level1 ?? 0, level2: s.level2 ?? 0, level3: s.level3 ?? 0 }));
    if (rows.length > 0) await db.insert(vbmappDomainScoresTable).values(rows);
  }
  const domainScores = await getScoresForAssessment(assessmentId, req.tenant!.organization.id);
  res.json({ assessment: { ...assessment, scores: domainScores } });
});

// Delete — bcba/admin only
router.delete("/learners/:learnerId/vbmapp/:assessmentId", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const learnerId = parseInt(req.params.learnerId as string, 10);
  const assessmentId = parseInt(req.params.assessmentId as string, 10);
  if (!(await canAccessLearner(req, learnerId))) { res.status(403).json({ error: "Access denied" }); return; }
  const [deleted] = await db.delete(vbmappAssessmentsTable)
    .where(and(
      eq(vbmappAssessmentsTable.id, assessmentId),
      eq(vbmappAssessmentsTable.learnerId, learnerId),
      eq(vbmappAssessmentsTable.organizationId, req.tenant!.organization.id),
    ))
    .returning();
  if (!deleted) { res.status(404).json({ error: "Assessment not found" }); return; }
  res.sendStatus(204);
});

export default router;
