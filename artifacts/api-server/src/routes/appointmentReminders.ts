import { Router, type IRouter } from "express";
import { and, desc, eq, isNull } from "drizzle-orm";
import {
  appointmentReminderEmailOutboxTable,
  appointmentReminderPreferencesTable,
  db,
  organizationAuditTable,
} from "@workspace/db";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";
import { isPrivileged } from "../lib/rbac";
import { actorDisplayName } from "../lib/clerkInvitationService";
import { validAppointmentReminderPreference } from "../lib/appointmentReminderDelivery";

const router: IRouter = Router();
router.use(requireAuth, requireTenant);

function managerScope(req: any, res: any): boolean {
  if (!isPrivileged(req.tenant!.membership.role)) {
    res.status(403).json({ error: "Clinic managers only" });
    return false;
  }
  return true;
}

router.get("/appointment-reminders/preferences", async (req, res): Promise<void> => {
  if (!managerScope(req, res)) return;
  const [preference] = await db.select().from(appointmentReminderPreferencesTable)
    .where(eq(
      appointmentReminderPreferencesTable.organizationId,
      req.tenant!.organization.id,
    ));
  res.json({
    enabled: preference?.enabled ?? false,
    leadMinutes: preference?.leadMinutes ?? 60,
    updatedAt: preference?.updatedAt ?? null,
  });
});

router.put("/appointment-reminders/preferences", async (req, res): Promise<void> => {
  if (!managerScope(req, res)) return;
  const input = validAppointmentReminderPreference(req.body);
  if (!input) {
    res.status(400).json({
      error: "enabled must be a boolean and leadMinutes must be an integer from 5 to 10080",
    });
    return;
  }
  const organizationId = req.tenant!.organization.id;
  const updatedAt = new Date();
  const stored = await db.transaction(async (tx) => {
    const [before] = await tx.select().from(appointmentReminderPreferencesTable)
      .where(eq(appointmentReminderPreferencesTable.organizationId, organizationId));
    const [after] = await tx.insert(appointmentReminderPreferencesTable).values({
      organizationId,
      ...input,
      updatedByUserId: req.dbUser.id,
      updatedAt,
    }).onConflictDoUpdate({
      target: appointmentReminderPreferencesTable.organizationId,
      set: { ...input, updatedByUserId: req.dbUser.id, updatedAt },
    }).returning();
    await tx.insert(organizationAuditTable).values({
      organizationId,
      organizationName: req.tenant!.organization.name,
      actorUserId: req.dbUser.id,
      actorName: actorDisplayName(req.dbUser),
      eventType: "appointment_reminder_preferences_updated",
      beforeState: before
        ? { enabled: before.enabled, leadMinutes: before.leadMinutes }
        : null,
      afterState: input,
    });
    return after;
  });
  res.json({
    enabled: stored.enabled,
    leadMinutes: stored.leadMinutes,
    updatedAt: stored.updatedAt,
  });
});

router.get("/appointment-reminders/deliveries", async (req, res): Promise<void> => {
  if (!managerScope(req, res)) return;
  const rows = await db.select().from(appointmentReminderEmailOutboxTable)
    .where(eq(
      appointmentReminderEmailOutboxTable.organizationId,
      req.tenant!.organization.id,
    ))
    .orderBy(desc(appointmentReminderEmailOutboxTable.createdAt))
    .limit(100);
  res.json({
    deliveries: rows.map((row) => ({
      id: row.id,
      appointmentId: row.appointmentId ?? row.payload.appointmentId,
      title: row.payload.title,
      learnerName: row.payload.learnerName,
      participantName: row.payload.participantName,
      recipient: row.recipientEmail,
      startsAt: row.payload.startsAt,
      scheduledFor: row.scheduledFor,
      status: row.sentAt
        ? "sent"
        : row.cancelledAt
          ? "cancelled"
          : row.reconciledAt
            ? `reconciled_${row.reconciledOutcome}`
            : row.reconciliationRequired
              ? "awaiting_reconciliation"
              : row.failedAt
                ? "failed"
                : row.attemptCount > 0
                  ? "retrying"
                  : "pending",
      attemptCount: row.attemptCount,
      providerMessageId: row.providerMessageId,
      lastError: row.lastError,
      sentAt: row.sentAt,
      cancelledAt: row.cancelledAt,
      failedAt: row.failedAt,
      createdAt: row.createdAt,
    })),
  });
});

router.put("/appointment-reminders/deliveries/:outboxId/reconciliation", async (req, res): Promise<void> => {
  if (!managerScope(req, res)) return;
  const outboxId = Number(req.params.outboxId);
  const body = req.body as { outcome?: unknown; note?: unknown };
  if (!Number.isInteger(outboxId) || outboxId <= 0 ||
      (body.outcome !== "delivered" && body.outcome !== "not_delivered") ||
      (body.note !== undefined && (typeof body.note !== "string" || body.note.length > 500))) {
    res.status(400).json({ error: "A valid outbox id, outcome, and optional note are required" });
    return;
  }
  const outcome = body.outcome as "delivered" | "not_delivered";
  const reconciledAt = new Date();
  const result = await db.transaction(async (tx) => {
    const [row] = await tx.update(appointmentReminderEmailOutboxTable).set({
      reconciledOutcome: outcome,
      reconciliationNote: typeof body.note === "string" ? body.note.trim() || null : null,
      reconciledAt,
      reconciledByUserId: req.dbUser.id,
      updatedAt: reconciledAt,
    }).where(and(
      eq(appointmentReminderEmailOutboxTable.id, outboxId),
      eq(appointmentReminderEmailOutboxTable.organizationId,
        req.tenant!.organization.id),
      eq(appointmentReminderEmailOutboxTable.reconciliationRequired, true),
      isNull(appointmentReminderEmailOutboxTable.reconciledAt),
    )).returning({ id: appointmentReminderEmailOutboxTable.id });
    if (!row) return null;
    await tx.insert(organizationAuditTable).values({
      organizationId: req.tenant!.organization.id,
      organizationName: req.tenant!.organization.name,
      actorUserId: req.dbUser.id,
      actorName: actorDisplayName(req.dbUser),
      eventType: "appointment_reminder_email_reconciled",
      beforeState: { outboxId, status: "awaiting_reconciliation" },
      afterState: { outboxId, status: "reconciled", outcome },
    });
    return row;
  });
  if (!result) {
    res.status(404).json({ error: "Reconciliation entry not found" });
    return;
  }
  res.json({ id: result.id, outcome, reconciledAt });
});

export default router;