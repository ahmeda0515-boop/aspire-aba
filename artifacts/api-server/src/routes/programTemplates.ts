import { Router } from "express";
import { db } from "@workspace/db";
import { programTemplatesTable, programsTable, clientsTable } from "@workspace/db/schema";
import { and, eq, isNull, or } from "drizzle-orm";
import { requireTenantBcbaOrAdmin, requireOrgAdmin } from "../lib/rbac";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";

const router = Router();
router.use(requireAuth, requireTenant);

function optionalText(value: unknown): string | null {
  return typeof value === "string" ? value.trim() || null : null;
}

// GET /api/program-templates — global built-ins (org_id NULL) + own-org templates
router.get("/program-templates", async (req, res) => {
  try {
    const orgId = req.tenant!.organization.id;
    const templates = await db
      .select()
      .from(programTemplatesTable)
      .where(or(
        isNull(programTemplatesTable.organizationId),
        eq(programTemplatesTable.organizationId, orgId),
      ))
      .orderBy(programTemplatesTable.category, programTemplatesTable.name);
    res.json(templates);
  } catch (err) {
    console.error("GET /program-templates error:", err);
    res.status(500).json({ error: "Failed to fetch program templates" });
  }
});

// POST /api/program-templates — BCBA+ (creates a tenant-owned template)
router.post("/program-templates", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  try {
    const {
      name,
      category,
      method,
      description,
      notes,
      curriculum,
      skillArea,
      targetBehavior,
      teachingProcedure,
      materials,
    } = req.body;
    if (!name?.trim()) {
      res.status(400).json({ error: "Name is required" }); return;
    }
    const [template] = await db
      .insert(programTemplatesTable)
      .values({
        organizationId: req.tenant!.organization.id,
        name: name.trim(),
        category: category ?? "other",
        method: method ?? "DTT",
        description: description ?? "",
        notes: optionalText(notes),
        curriculum: optionalText(curriculum),
        skillArea: optionalText(skillArea),
        targetBehavior: optionalText(targetBehavior),
        teachingProcedure: optionalText(teachingProcedure),
        materials: optionalText(materials),
      })
      .returning();
    res.status(201).json(template);
  } catch (err) {
    console.error("POST /program-templates error:", err);
    res.status(500).json({ error: "Failed to create program template" });
  }
});

// PATCH /api/program-templates/:id — BCBA+ (own-org templates only; built-ins are read-only)
router.patch("/program-templates/:id", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  try {
    const id = Number(req.params.id as string);
    const {
      name,
      category,
      method,
      description,
      notes,
      isActive,
      curriculum,
      skillArea,
      targetBehavior,
      teachingProcedure,
      materials,
    } = req.body;
    const [template] = await db
      .update(programTemplatesTable)
      .set({
        ...(name !== undefined && { name: name.trim() }),
        ...(category !== undefined && { category }),
        ...(method !== undefined && { method }),
        ...(description !== undefined && { description }),
        ...(notes !== undefined && { notes: optionalText(notes) }),
        ...(isActive !== undefined && { isActive }),
        ...(curriculum !== undefined && { curriculum: optionalText(curriculum) }),
        ...(skillArea !== undefined && { skillArea: optionalText(skillArea) }),
        ...(targetBehavior !== undefined && { targetBehavior: optionalText(targetBehavior) }),
        ...(teachingProcedure !== undefined && { teachingProcedure: optionalText(teachingProcedure) }),
        ...(materials !== undefined && { materials: optionalText(materials) }),
        updatedAt: new Date(),
      })
      .where(and(
        eq(programTemplatesTable.id, id),
        eq(programTemplatesTable.organizationId, req.tenant!.organization.id),
      ))
      .returning();
    if (!template) { res.status(404).json({ error: "Template not found" }); return; }
    res.json(template);
  } catch (err) {
    console.error("PATCH /program-templates error:", err);
    res.status(500).json({ error: "Failed to update program template" });
  }
});

// POST /api/program-templates/:id/assign — BCBA+ creates a learner program from this template
router.post("/program-templates/:id/assign", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  try {
    const orgId = req.tenant!.organization.id;
    const templateId = Number(req.params.id as string);
    const { learnerId } = req.body as { learnerId: number };
    if (!learnerId) { res.status(400).json({ error: "learnerId is required" }); return; }

    // Template must be a global built-in or belong to the caller's org.
    const [template] = await db.select().from(programTemplatesTable)
      .where(and(
        eq(programTemplatesTable.id, templateId),
        or(isNull(programTemplatesTable.organizationId), eq(programTemplatesTable.organizationId, orgId)),
      ));
    if (!template) { res.status(404).json({ error: "Template not found" }); return; }

    // Learner must belong to the caller's org.
    const [learner] = await db.select({ id: clientsTable.id }).from(clientsTable)
      .where(and(eq(clientsTable.id, learnerId), eq(clientsTable.organizationId, orgId)));
    if (!learner) { res.status(404).json({ error: "Learner not found" }); return; }

    const [program] = await db.insert(programsTable).values({
      organizationId: orgId,
      learnerId,
      therapistId: req.dbUser.id,
      name: template.name,
      domain: template.skillArea ?? null,
      targetDescription: template.targetBehavior ?? template.description ?? null,
      status: "active",
    }).returning();

    res.status(201).json({ program });
  } catch (err) {
    console.error("POST /program-templates/:id/assign error:", err);
    res.status(500).json({ error: "Failed to assign template to learner" });
  }
});

// DELETE /api/program-templates/:id — org admin only (own-org templates only)
router.delete("/program-templates/:id", requireOrgAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    await db.delete(programTemplatesTable).where(and(
      eq(programTemplatesTable.id, id),
      eq(programTemplatesTable.organizationId, req.tenant!.organization.id),
    ));
    res.json({ success: true });
  } catch (err) {
    console.error("DELETE /program-templates error:", err);
    res.status(500).json({ error: "Failed to delete program template" });
  }
});

export default router;
