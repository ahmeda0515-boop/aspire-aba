import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, clinicSettingsTable } from "@workspace/db";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";
import { requireTenantBcbaOrAdmin } from "../lib/rbac";

const router: IRouter = Router();
router.use(requireAuth, requireTenant);

// GET /api/settings/clinic — any authenticated org member can read their org's settings
router.get("/settings/clinic", async (req, res): Promise<void> => {
  const orgId = req.tenant!.organization.id;
  const [row] = await db
    .select()
    .from(clinicSettingsTable)
    .where(eq(clinicSettingsTable.organizationId, orgId));
  if (!row) {
    res.json({ clinicName: null, logoData: null });
    return;
  }
  res.json({ clinicName: row.clinicName ?? null, logoData: row.logoData ?? null });
});

// PATCH /api/settings/clinic — bcba/admin only
router.patch("/settings/clinic", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const orgId = req.tenant!.organization.id;
  const { clinicName, logoData } = req.body as { clinicName?: string | null; logoData?: string | null };

  // Validate logo: must be a recognised image data URI and under 2 MB (base64 of 2 MB ≈ 2.75 MB string)
  if (logoData) {
    const ALLOWED = ["data:image/png;base64,", "data:image/jpeg;base64,", "data:image/webp;base64,"];
    const validMime = ALLOWED.some((prefix) => logoData.startsWith(prefix));
    if (!validMime) {
      res.status(400).json({ error: "Logo must be a PNG, JPEG, WebP, or SVG image." });
      return;
    }
    if (logoData.length > 2_800_000) {
      res.status(400).json({ error: "Logo image is too large. Please upload an image under 2 MB." });
      return;
    }
  }

  const updates: Record<string, unknown> = {};
  if (clinicName !== undefined) updates.clinicName = clinicName || null;
  if (logoData !== undefined) updates.logoData = logoData || null;

  // Upsert keyed by organizationId (unique index), never a hard-coded id.
  await db
    .insert(clinicSettingsTable)
    .values({ organizationId: orgId, ...updates })
    .onConflictDoUpdate({
      target: clinicSettingsTable.organizationId,
      set: { ...updates, updatedAt: new Date() },
    });

  const [row] = await db
    .select()
    .from(clinicSettingsTable)
    .where(eq(clinicSettingsTable.organizationId, orgId));
  res.json({ clinicName: row?.clinicName ?? null, logoData: row?.logoData ?? null });
});

export default router;
