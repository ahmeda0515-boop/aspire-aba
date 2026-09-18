import { Router, type IRouter, type Request, type Response } from "express";
import { and, desc, eq, isNull } from "drizzle-orm";
import {
  authorizationNotificationEmailOutboxTable,
  authorizationNotificationEventsTable,
  authorizationNotificationPreferencesTable,
  db,
  organizationAuditTable,
} from "@workspace/db";
import {
  MarkAuthorizationNotificationReadBody,
  ReconcileAuthorizationNotificationEmailBody,
  UpdateAuthorizationNotificationPreferencesBody,
} from "@workspace/api-zod";
import { requireAuth, requireTenant } from "../middlewares/requireAuth";
import {
  isAuthorizationNotificationManager,
  generateAuthorizationNotifications,
  parseNotificationId,
  toAuthorizationNotification,
} from "../lib/authorizationNotifications";
import { actorDisplayName } from "../lib/clerkInvitationService";

const router: IRouter = Router();
router.use(requireAuth, requireTenant);

function managerScope(req: Request, res: Response): boolean {
  if (!isAuthorizationNotificationManager(req.tenant!.membership.role)) {
    res.status(403).json({ error: "Clinic managers only" });
    return false;
  }
  return true;
}

async function preference(organizationId: number, recipientUserId: string) {
  const [stored] = await db.select().from(authorizationNotificationPreferencesTable)
    .where(and(
      eq(authorizationNotificationPreferencesTable.organizationId, organizationId),
      eq(authorizationNotificationPreferencesTable.recipientUserId, recipientUserId),
    ));
  return stored ?? {
    enabled: false,
    cadence: "immediate",
    immediateEmailEnabled: false,
    dailyDigestEmailEnabled: false,
    dailyDigestHour: 8,
    lastGeneratedAt: null,
    generationClaimedAt: null,
  };
}

router.get("/authorization-notifications/preferences", async (req, res): Promise<void> => {
  if (!managerScope(req, res)) return;
  const stored = await preference(req.tenant!.organization.id, req.dbUser.id);
  res.json({
    enabled: stored.enabled,
    cadence: stored.cadence,
    immediateEmailEnabled: stored.immediateEmailEnabled,
    dailyDigestEmailEnabled: stored.dailyDigestEmailEnabled,
    dailyDigestHour: stored.dailyDigestHour,
    lastGeneratedAt: stored.lastGeneratedAt,
  });
});

router.put("/authorization-notifications/preferences", async (req, res): Promise<void> => {
  if (!managerScope(req, res)) return;
  const parsed = UpdateAuthorizationNotificationPreferencesBody.safeParse(req.body);
  if (!parsed.success || !Number.isInteger(parsed.data.dailyDigestHour)) {
    res.status(400).json({ error: parsed.success ? "dailyDigestHour must be an integer" : parsed.error.message });
    return;
  }
  const organizationId = req.tenant!.organization.id;
  const recipientUserId = req.dbUser.id;
  const [stored] = await db.insert(authorizationNotificationPreferencesTable).values({
    organizationId,
    recipientUserId,
    ...parsed.data,
  }).onConflictDoUpdate({
    target: [
      authorizationNotificationPreferencesTable.organizationId,
      authorizationNotificationPreferencesTable.recipientUserId,
    ],
    set: { ...parsed.data, updatedAt: new Date() },
  }).returning();
  if (!stored.enabled) {
    await generateAuthorizationNotifications({ ...stored, organizationId, recipientUserId });
  }
  res.json({
    enabled: stored.enabled,
    cadence: stored.cadence,
    immediateEmailEnabled: stored.immediateEmailEnabled,
    dailyDigestEmailEnabled: stored.dailyDigestEmailEnabled,
    dailyDigestHour: stored.dailyDigestHour,
    lastGeneratedAt: stored.lastGeneratedAt,
  });
});

router.get("/authorization-notifications", async (req, res): Promise<void> => {
  if (!managerScope(req, res)) return;
  const organizationId = req.tenant!.organization.id;
  const recipientUserId = req.dbUser.id;
  const stored = await preference(organizationId, recipientUserId);
  const events = await generateAuthorizationNotifications({
    ...stored,
    organizationId,
    recipientUserId,
  });
  res.json({
    notifications: events.map(toAuthorizationNotification),
    unreadCount: events.filter((event) => event.readAt === null).length,
  });
});

router.put("/authorization-notifications/:notificationId/read", async (req, res): Promise<void> => {
  if (!managerScope(req, res)) return;
  const notificationId = parseNotificationId(req.params.notificationId);
  if (notificationId === null) {
    res.status(400).json({ error: "notificationId must be a positive integer" });
    return;
  }
  const parsed = MarkAuthorizationNotificationReadBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [event] = await db.update(authorizationNotificationEventsTable)
    .set({ readAt: parsed.data.read ? new Date() : null, updatedAt: new Date() })
    .where(and(
      eq(authorizationNotificationEventsTable.id, notificationId),
      eq(authorizationNotificationEventsTable.organizationId, req.tenant!.organization.id),
      eq(authorizationNotificationEventsTable.recipientUserId, req.dbUser.id),
      isNull(authorizationNotificationEventsTable.resolvedAt),
    )).returning();
  if (!event) {
    res.status(404).json({ error: "Notification not found" });
    return;
  }
  res.json(toAuthorizationNotification(event));
});

router.get("/authorization-notification-email-reconciliations", async (req, res): Promise<void> => {
  if (!managerScope(req, res)) return;
  const rows = await db.select({
    id: authorizationNotificationEmailOutboxTable.id,
    recipientEmail: authorizationNotificationEmailOutboxTable.recipientEmail,
    deliveryType: authorizationNotificationEmailOutboxTable.deliveryType,
    attemptCount: authorizationNotificationEmailOutboxTable.attemptCount,
    createdAt: authorizationNotificationEmailOutboxTable.createdAt,
    failedAt: authorizationNotificationEmailOutboxTable.failedAt,
    firstAttemptAt: authorizationNotificationEmailOutboxTable.firstAttemptAt,
    lastError: authorizationNotificationEmailOutboxTable.lastError,
  }).from(authorizationNotificationEmailOutboxTable).where(and(
    eq(authorizationNotificationEmailOutboxTable.organizationId, req.tenant!.organization.id),
    eq(authorizationNotificationEmailOutboxTable.reconciliationRequired, true),
    isNull(authorizationNotificationEmailOutboxTable.reconciledAt),
  )).orderBy(desc(authorizationNotificationEmailOutboxTable.failedAt));

  res.json({
    reconciliations: rows.map((row) => ({
      id: row.id,
      recipient: row.recipientEmail ?? "Recipient unavailable",
      deliveryType: row.deliveryType,
      attemptCount: row.attemptCount,
      createdAt: row.createdAt,
      failedAt: row.failedAt,
      firstAttemptAt: row.firstAttemptAt,
      lastError: row.lastError ?? "Provider delivery outcome is unknown",
    })),
  });
});

router.put("/authorization-notification-email-reconciliations/:outboxId", async (req, res): Promise<void> => {
  if (!managerScope(req, res)) return;
  const outboxId = parseNotificationId(req.params.outboxId);
  const parsed = ReconcileAuthorizationNotificationEmailBody.safeParse(req.body);
  if (outboxId === null) {
    res.status(400).json({ error: "outboxId must be a positive integer" });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const reconciledAt = new Date();
  const result = await db.transaction(async (tx) => {
    const [row] = await tx.update(authorizationNotificationEmailOutboxTable).set({
      reconciledOutcome: parsed.data.outcome,
      reconciliationNote: parsed.data.note?.trim() || null,
      reconciledAt,
      reconciledByUserId: req.dbUser.id,
      updatedAt: reconciledAt,
    }).where(and(
      eq(authorizationNotificationEmailOutboxTable.id, outboxId),
      eq(authorizationNotificationEmailOutboxTable.organizationId, req.tenant!.organization.id),
      eq(authorizationNotificationEmailOutboxTable.reconciliationRequired, true),
      isNull(authorizationNotificationEmailOutboxTable.reconciledAt),
    )).returning({ id: authorizationNotificationEmailOutboxTable.id });
    if (!row) return null;

    await tx.insert(organizationAuditTable).values({
      organizationId: req.tenant!.organization.id,
      organizationName: req.tenant!.organization.name,
      actorUserId: req.dbUser.id,
      actorName: actorDisplayName(req.dbUser),
      eventType: "authorization_email_reconciled",
      beforeState: { outboxId, status: "awaiting_reconciliation" },
      afterState: { outboxId, status: "reconciled", outcome: parsed.data.outcome },
    });
    return row;
  });
  if (!result) {
    res.status(404).json({ error: "Reconciliation entry not found" });
    return;
  }
  res.json({ id: result.id, outcome: parsed.data.outcome, reconciledAt });
});

export default router;