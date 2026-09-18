import { Router, type IRouter } from "express";
import { eq, and, gte, lte, desc, sql } from "drizzle-orm";
import { db, usersTable, organizationMembershipsTable, eidbiDirectHoursTable, eidbiSupervisionLogsTable } from "@workspace/db";
import { requireTenantBcbaOrAdmin } from "../lib/rbac";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";

const router: IRouter = Router();
router.use(requireAuth, requireTenant);

const MANDATE_RATIO = 16;

/**
 * Confirm a client-supplied user ID is an ACTIVE member of the caller's
 * organization. Prevents logging EIDBI direct hours / supervision against a
 * practitioner or supervisee that belongs to another org (or is inactive).
 */
async function isActiveOrgMember(userId: string, organizationId: number): Promise<boolean> {
  const [row] = await db
    .select({ userId: organizationMembershipsTable.userId })
    .from(organizationMembershipsTable)
    .where(and(
      eq(organizationMembershipsTable.userId, userId),
      eq(organizationMembershipsTable.organizationId, organizationId),
      eq(organizationMembershipsTable.status, "active"),
    ));
  return Boolean(row);
}

/* ─── GET /api/eidbi/summary ─── */
router.get("/eidbi/summary", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const now = new Date();
  const defaultStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const defaultEnd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${lastDay}`;
  const periodStart: string = typeof req.query.start === "string" ? req.query.start : defaultStart;
  const periodEnd: string   = typeof req.query.end   === "string" ? req.query.end   : defaultEnd;

  const orgId = req.tenant!.organization.id;

  // Therapists are the active members of the caller's organization.
  const therapists = await db.select({
    id: usersTable.id,
    email: usersTable.email,
    firstName: usersTable.firstName,
    lastName: usersTable.lastName,
    role: organizationMembershipsTable.role,
  }).from(organizationMembershipsTable)
    .innerJoin(usersTable, eq(usersTable.id, organizationMembershipsTable.userId))
    .where(and(
      eq(organizationMembershipsTable.organizationId, orgId),
      eq(organizationMembershipsTable.status, "active"),
    ));

  const directRows = await db.select({
    therapistId: eidbiDirectHoursTable.therapistId,
    total: sql<string>`SUM(${eidbiDirectHoursTable.directHours})`.as("total"),
  }).from(eidbiDirectHoursTable)
    .where(and(eq(eidbiDirectHoursTable.organizationId, orgId), gte(eidbiDirectHoursTable.periodEnd, periodStart), lte(eidbiDirectHoursTable.periodStart, periodEnd)))
    .groupBy(eidbiDirectHoursTable.therapistId);

  const supRows = await db.select({
    superviseeId: eidbiSupervisionLogsTable.superviseeId,
    totalMinutes: sql<string>`SUM(${eidbiSupervisionLogsTable.durationMinutes})`.as("total_minutes"),
  }).from(eidbiSupervisionLogsTable)
    .where(and(eq(eidbiSupervisionLogsTable.organizationId, orgId), gte(eidbiSupervisionLogsTable.supervisionDate, periodStart), lte(eidbiSupervisionLogsTable.supervisionDate, periodEnd)))
    .groupBy(eidbiSupervisionLogsTable.superviseeId);

  const directMap = new Map(directRows.map((r) => [r.therapistId, parseFloat(r.total)]));
  const supMap    = new Map(supRows.map((r) => [r.superviseeId, Math.round(Number(r.totalMinutes) / 60 * 100) / 100]));

  const summary = therapists.filter((t) => t.role === "rbt").map((t) => {
    const directHours      = directMap.get(t.id) ?? 0;
    const supHours         = supMap.get(t.id)    ?? 0;
    const requiredSupHours = Math.ceil((directHours / MANDATE_RATIO) * 100) / 100;
    const compliant        = supHours >= requiredSupHours;
    const shortfallHours   = Math.max(0, Math.round((requiredSupHours - supHours) * 100) / 100);
    return {
      therapist: { id: t.id, email: t.email, firstName: t.firstName, lastName: t.lastName },
      directHours, supHours, requiredSupHours, compliant, shortfallHours,
      ratio: directHours > 0 ? Math.round((directHours / Math.max(supHours, 0.01)) * 10) / 10 : 0,
    };
  });

  res.json({ summary, periodStart, periodEnd, mandateRatio: MANDATE_RATIO });
});

/* ─── GET /api/eidbi/therapist/:therapistId ─── */
router.get("/eidbi/therapist/:therapistId", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const therapistId = req.params.therapistId as string;
  const now = new Date();
  const defaultStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const defaultEnd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${lastDay}`;
  const periodStart: string = typeof req.query.start === "string" ? req.query.start : defaultStart;
  const periodEnd: string   = typeof req.query.end   === "string" ? req.query.end   : defaultEnd;

  const orgId = req.tenant!.organization.id;
  const [directHours, supervisionLogs] = await Promise.all([
    db.select().from(eidbiDirectHoursTable)
      .where(and(eq(eidbiDirectHoursTable.organizationId, orgId), eq(eidbiDirectHoursTable.therapistId, therapistId), gte(eidbiDirectHoursTable.periodEnd, periodStart), lte(eidbiDirectHoursTable.periodStart, periodEnd)))
      .orderBy(desc(eidbiDirectHoursTable.periodStart)),
    db.select().from(eidbiSupervisionLogsTable)
      .where(and(eq(eidbiSupervisionLogsTable.organizationId, orgId), eq(eidbiSupervisionLogsTable.superviseeId, therapistId), gte(eidbiSupervisionLogsTable.supervisionDate, periodStart), lte(eidbiSupervisionLogsTable.supervisionDate, periodEnd)))
      .orderBy(desc(eidbiSupervisionLogsTable.supervisionDate)),
  ]);
  res.json({ directHours, supervisionLogs, periodStart, periodEnd });
});

/* ─── POST /api/eidbi/direct-hours ─── */
router.post("/eidbi/direct-hours", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const { therapistId, periodStart, periodEnd, directHours, notes } = req.body as {
    therapistId: string; periodStart: string; periodEnd: string; directHours: number; notes?: string;
  };
  if (!therapistId || !periodStart || !periodEnd || directHours == null) {
    res.status(400).json({ error: "therapistId, periodStart, periodEnd, and directHours are required" });
    return;
  }
  if (!(await isActiveOrgMember(therapistId, req.tenant!.organization.id))) {
    res.status(400).json({ error: "therapistId is not an active member of this organization" });
    return;
  }
  const [row] = await db.insert(eidbiDirectHoursTable).values({
    organizationId: req.tenant!.organization.id,
    therapistId,
    loggedById: req.dbUser.id,
    periodStart,
    periodEnd,
    directHours: String(directHours),
    notes: notes ?? null,
  }).returning();
  res.status(201).json({ directHours: row });
});

/* ─── PATCH /api/eidbi/direct-hours/:id ─── */
router.patch("/eidbi/direct-hours/:id", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const id = parseInt(req.params.id as string);
  const { directHours, periodStart, periodEnd, notes } = req.body as Partial<{ directHours: number; periodStart: string; periodEnd: string; notes: string; }>;
  const updates: Record<string, unknown> = {};
  if (directHours != null) updates.directHours = String(directHours);
  if (periodStart)         updates.periodStart  = periodStart;
  if (periodEnd)           updates.periodEnd    = periodEnd;
  if (notes !== undefined) updates.notes        = notes;
  const [row] = await db.update(eidbiDirectHoursTable).set(updates)
    .where(and(eq(eidbiDirectHoursTable.id, id), eq(eidbiDirectHoursTable.organizationId, req.tenant!.organization.id)))
    .returning();
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  res.json({ directHours: row });
});

/* ─── DELETE /api/eidbi/direct-hours/:id ─── */
router.delete("/eidbi/direct-hours/:id", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  await db.delete(eidbiDirectHoursTable)
    .where(and(eq(eidbiDirectHoursTable.id, parseInt(req.params.id as string)), eq(eidbiDirectHoursTable.organizationId, req.tenant!.organization.id)));
  res.status(204).send();
});

/* ─── POST /api/eidbi/supervision ─── */
router.post("/eidbi/supervision", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const { superviseeId, supervisionDate, durationMinutes, supervisionType, notes } = req.body as {
    superviseeId: string; supervisionDate: string; durationMinutes: number; supervisionType?: string; notes?: string;
  };
  if (!superviseeId || !supervisionDate || !durationMinutes) {
    res.status(400).json({ error: "superviseeId, supervisionDate, and durationMinutes are required" });
    return;
  }
  if (!(await isActiveOrgMember(superviseeId, req.tenant!.organization.id))) {
    res.status(400).json({ error: "superviseeId is not an active member of this organization" });
    return;
  }
  const [row] = await db.insert(eidbiSupervisionLogsTable).values({
    organizationId: req.tenant!.organization.id,
    supervisorId: req.dbUser.id,
    superviseeId,
    supervisionDate,
    durationMinutes,
    supervisionType: supervisionType ?? "individual",
    notes: notes ?? null,
  }).returning();
  res.status(201).json({ supervisionLog: row });
});

/* ─── PATCH /api/eidbi/supervision/:id ─── */
router.patch("/eidbi/supervision/:id", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  const id = parseInt(req.params.id as string);
  const { supervisionDate, durationMinutes, supervisionType, notes } = req.body as Partial<{ supervisionDate: string; durationMinutes: number; supervisionType: string; notes: string; }>;
  const updates: Record<string, unknown> = {};
  if (supervisionDate)         updates.supervisionDate  = supervisionDate;
  if (durationMinutes != null) updates.durationMinutes = durationMinutes;
  if (supervisionType)         updates.supervisionType  = supervisionType;
  if (notes !== undefined)     updates.notes            = notes;
  const [row] = await db.update(eidbiSupervisionLogsTable).set(updates)
    .where(and(eq(eidbiSupervisionLogsTable.id, id), eq(eidbiSupervisionLogsTable.organizationId, req.tenant!.organization.id)))
    .returning();
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  res.json({ supervisionLog: row });
});

/* ─── DELETE /api/eidbi/supervision/:id ─── */
router.delete("/eidbi/supervision/:id", requireTenantBcbaOrAdmin, async (req, res): Promise<void> => {
  await db.delete(eidbiSupervisionLogsTable)
    .where(and(eq(eidbiSupervisionLogsTable.id, parseInt(req.params.id as string)), eq(eidbiSupervisionLogsTable.organizationId, req.tenant!.organization.id)));
  res.status(204).send();
});

export default router;
