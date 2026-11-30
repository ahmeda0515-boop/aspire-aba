import { Router, type IRouter, type Request } from "express";
import { desc, eq, max } from "drizzle-orm";
import { airtableLinksTable, db, staffRosterTable } from "@workspace/db";
import { requireOrgAdmin } from "../lib/rbac";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";
import { AirtableError, airtableConfig } from "../lib/airtable/client";
import { buildSyncPlan, parseSyncDecisions } from "../lib/airtable/plan";
import { applySyncPlan, loadAirtableSnapshot, loadPortiaState } from "../lib/airtable/sync";

/**
 * Airtable (ACCS OPERATIONS) → Portia sync. Organization administrators only.
 * Preview never writes; sync recomputes the plan on the server from fresh
 * Airtable data plus the administrator's decisions, then applies it.
 */
const router: IRouter = Router();
router.use(["/integrations/airtable", "/staff-roster"], requireAuth, requireTenant, requireOrgAdmin);

function airtableFailure(error: unknown): { status: number; message: string } | null {
  if (error instanceof AirtableError) return { status: 502, message: error.message };
  return null;
}

router.get("/integrations/airtable", async (req, res): Promise<void> => {
  const config = airtableConfig();
  const [row] = await db.select({ lastSyncedAt: max(airtableLinksTable.lastSyncedAt) })
    .from(airtableLinksTable)
    .where(eq(airtableLinksTable.organizationId, req.tenant!.organization.id));
  res.json({ configured: config != null, baseId: config?.baseId ?? null, lastSyncedAt: row?.lastSyncedAt ?? null });
});

async function plan(req: Request) {
  const config = airtableConfig();
  if (!config) return { error: { status: 409, message: "Airtable is not connected. Add AIRTABLE_TOKEN in Replit Secrets." } };
  const parsed = parseSyncDecisions(req.body?.decisions);
  if (!parsed.ok) return { error: { status: 400, message: parsed.error } };
  const orgId = req.tenant!.organization.id;
  const [snapshot, state] = await Promise.all([loadAirtableSnapshot(config), loadPortiaState(orgId)]);
  return { plan: buildSyncPlan(snapshot, state, parsed.decisions), learners: state.learners };
}

router.post("/integrations/airtable/preview", async (req, res): Promise<void> => {
  try {
    const result = await plan(req);
    if ("error" in result && result.error) { res.status(result.error.status).json({ error: result.error.message }); return; }
    res.json({ plan: result.plan, learners: result.learners });
  } catch (error) {
    const failure = airtableFailure(error);
    if (!failure) throw error;
    res.status(failure.status).json({ error: failure.message });
  }
});

router.post("/integrations/airtable/sync", async (req, res): Promise<void> => {
  try {
    const result = await plan(req);
    if ("error" in result && result.error) { res.status(result.error.status).json({ error: result.error.message }); return; }
    if (result.plan!.conflicts.learnersLinkedTwice.length > 0) {
      res.status(400).json({ error: "A Portia learner is matched to more than one Airtable client. Fix the matches and try again." });
      return;
    }
    const summary = await applySyncPlan(result.plan!, req.tenant!.organization.id, req.dbUser.id);
    req.log?.info?.({ summary }, "Airtable sync applied");
    res.json({ result: summary });
  } catch (error) {
    const failure = airtableFailure(error);
    if (!failure) throw error;
    res.status(failure.status).json({ error: failure.message });
  }
});

router.get("/staff-roster", async (req, res): Promise<void> => {
  const roster = await db.select().from(staffRosterTable)
    .where(eq(staffRosterTable.organizationId, req.tenant!.organization.id))
    .orderBy(desc(staffRosterTable.status), staffRosterTable.name);
  res.json({ roster });
});

export default router;
