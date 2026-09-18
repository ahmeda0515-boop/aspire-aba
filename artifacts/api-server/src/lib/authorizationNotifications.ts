import { and, desc, eq, isNull, notInArray, sql } from "drizzle-orm";
import {
  authorizationNotificationEmailOutboxTable,
  authorizationNotificationEventsTable,
  authorizationNotificationPreferencesTable,
  clientsTable,
  db,
  serviceAuthorizationsTable,
  sessionNotesTable,
} from "@workspace/db";
import { calculateAuthorizationUtilization } from "./authorizationUtilization";
type DbExecutor = Pick<Parameters<Parameters<typeof db.transaction>[0]>[0], "select" | "insert" | "update">;

export const isAuthorizationNotificationManager = (role: string) =>
  role === "org_admin" || role === "bcba";

export function isDailyDigestDue(
  now: Date,
  lastGeneratedAt: Date | null,
  dailyDigestHour: number,
): boolean {
  if (!Number.isInteger(dailyDigestHour) || dailyDigestHour < 0 || dailyDigestHour > 23) return false;
  if (now.getUTCHours() < dailyDigestHour) return false;
  if (!lastGeneratedAt) return true;
  return (
    now.getUTCFullYear() !== lastGeneratedAt.getUTCFullYear() ||
    now.getUTCMonth() !== lastGeneratedAt.getUTCMonth() ||
    now.getUTCDate() !== lastGeneratedAt.getUTCDate()
  );
}

export function canClaimDailyDigest(
  now: Date,
  lastGeneratedAt: Date | null,
  generationClaimedAt: Date | null,
  dailyDigestHour: number,
): boolean {
  return isDailyDigestDue(now, lastGeneratedAt, dailyDigestHour) &&
    (!generationClaimedAt || now.getTime() - generationClaimedAt.getTime() >= 5 * 60_000);
}

export function isImmediateRefreshDue(now: Date, lastGeneratedAt: Date | null): boolean {
  return !lastGeneratedAt || now.getTime() - lastGeneratedAt.getTime() >= 60_000;
}

export function isEligibleAuthorizationNotificationRecipient(input: {
  enabled: boolean;
  preferenceOrganizationId: number;
  membershipOrganizationId: number;
  membershipRole: string;
  membershipStatus: string;
  organizationStatus: string;
  userStatus: string;
}): boolean {
  return input.enabled &&
    input.preferenceOrganizationId === input.membershipOrganizationId &&
    isAuthorizationNotificationManager(input.membershipRole) &&
    input.membershipStatus === "active" &&
    input.organizationStatus === "active" &&
    input.userStatus === "active";
}

export function usesImmediateGenerationCadence(input: {
  cadence: string;
  immediateEmailEnabled: boolean;
}): boolean {
  return input.cadence === "immediate" || input.immediateEmailEnabled;
}

export function parseNotificationId(value: string): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

const today = () => new Date().toISOString().slice(0, 10);

export function listCurrentAuthorizationNotifications(
  organizationId: number,
  recipientUserId: string,
  executor: DbExecutor = db,
) {
  return executor.select().from(authorizationNotificationEventsTable)
    .where(and(
      eq(authorizationNotificationEventsTable.organizationId, organizationId),
      eq(authorizationNotificationEventsTable.recipientUserId, recipientUserId),
      isNull(authorizationNotificationEventsTable.resolvedAt),
    ))
    .orderBy(desc(authorizationNotificationEventsTable.updatedAt));
}

async function refreshAuthorizationNotifications(
  organizationId: number,
  recipientUserId: string,
  enabled: boolean,
  executor: DbExecutor = db,
) {
  const now = new Date();
  if (!enabled) {
    await executor.update(authorizationNotificationEventsTable)
      .set({ resolvedAt: now, updatedAt: now })
      .where(and(
        eq(authorizationNotificationEventsTable.organizationId, organizationId),
        eq(authorizationNotificationEventsTable.recipientUserId, recipientUserId),
        isNull(authorizationNotificationEventsTable.resolvedAt),
      ));
    return [];
  }

  const [learners, authorizations, notes] = await Promise.all([
    executor.select({ id: clientsTable.id, name: clientsTable.name }).from(clientsTable)
      .where(eq(clientsTable.organizationId, organizationId)),
    executor.select().from(serviceAuthorizationsTable)
      .where(eq(serviceAuthorizationsTable.organizationId, organizationId)),
    executor.select({
      clientId: sessionNotesTable.clientId,
      sessionDate: sessionNotesTable.sessionDate,
      durationMinutes: sessionNotesTable.durationMinutes,
      billingCodes: sessionNotesTable.billingCodes,
    }).from(sessionNotesTable)
      .where(eq(sessionNotesTable.organizationId, organizationId)),
  ]);

  const currentIds: number[] = [];
  for (const learner of learners) {
    const utilization = calculateAuthorizationUtilization(
      authorizations.filter((item) => item.learnerId === learner.id),
      notes.filter((item) => item.clientId === learner.id),
      today(),
    );
    for (const risk of utilization) {
      if (risk.alertSeverity === "none") continue;
      currentIds.push(risk.authorization.id);
      const reasons = [...risk.alertReasons].sort();
      await executor.insert(authorizationNotificationEventsTable).values({
        organizationId,
        recipientUserId,
        authorizationId: risk.authorization.id,
        learnerId: learner.id,
        learnerName: learner.name,
        serviceCode: risk.authorization.serviceCode,
        severity: risk.alertSeverity,
        reasons,
        remainingUnits: risk.remainingUnits,
        daysUntilExpiration: risk.daysUntilExpiration,
      }).onConflictDoUpdate({
        target: [
          authorizationNotificationEventsTable.organizationId,
          authorizationNotificationEventsTable.recipientUserId,
          authorizationNotificationEventsTable.authorizationId,
        ],
        set: {
          learnerName: learner.name,
          serviceCode: risk.authorization.serviceCode,
          severity: risk.alertSeverity,
          reasons,
          remainingUnits: risk.remainingUnits,
          daysUntilExpiration: risk.daysUntilExpiration,
          resolvedAt: null,
          readAt: sql`case when ${authorizationNotificationEventsTable.resolvedAt} is not null or ${authorizationNotificationEventsTable.severity} <> excluded.severity or ${authorizationNotificationEventsTable.reasons} <> excluded.reasons then null else ${authorizationNotificationEventsTable.readAt} end`,
          emailDeliveryVersion: sql`case when ${authorizationNotificationEventsTable.resolvedAt} is not null or ${authorizationNotificationEventsTable.learnerName} <> excluded.learner_name or ${authorizationNotificationEventsTable.serviceCode} <> excluded.service_code or ${authorizationNotificationEventsTable.severity} <> excluded.severity or ${authorizationNotificationEventsTable.reasons} <> excluded.reasons or ${authorizationNotificationEventsTable.remainingUnits} <> excluded.remaining_units or ${authorizationNotificationEventsTable.daysUntilExpiration} <> excluded.days_until_expiration then ${authorizationNotificationEventsTable.emailDeliveryVersion} + 1 else ${authorizationNotificationEventsTable.emailDeliveryVersion} end`,
          updatedAt: now,
        },
      });
    }
  }

  const scope = and(
    eq(authorizationNotificationEventsTable.organizationId, organizationId),
    eq(authorizationNotificationEventsTable.recipientUserId, recipientUserId),
    isNull(authorizationNotificationEventsTable.resolvedAt),
  );
  await executor.update(authorizationNotificationEventsTable)
    .set({ resolvedAt: now, updatedAt: now })
    .where(currentIds.length > 0
      ? and(scope, notInArray(authorizationNotificationEventsTable.authorizationId, currentIds))
      : scope);

  return listCurrentAuthorizationNotifications(organizationId, recipientUserId, executor);
}

type NotificationPreferenceInput = {
  organizationId: number;
  recipientUserId: string;
  enabled: boolean;
  cadence: string;
  dailyDigestHour: number;
  lastGeneratedAt: Date | null;
  generationClaimedAt: Date | null;
  immediateEmailEnabled: boolean;
  dailyDigestEmailEnabled: boolean;
};

function emailNotification(event: typeof authorizationNotificationEventsTable.$inferSelect) {
  return {
    learnerName: event.learnerName,
    serviceCode: event.serviceCode,
    severity: event.severity as "warning" | "critical",
    reasons: event.reasons,
    remainingUnits: event.remainingUnits,
    daysUntilExpiration: event.daysUntilExpiration,
  };
}

async function enqueueAuthorizationNotificationEmails(
  preference: NotificationPreferenceInput,
  events: Array<typeof authorizationNotificationEventsTable.$inferSelect>,
  now: Date,
  executor: DbExecutor,
): Promise<void> {
  if (!preference.immediateEmailEnabled && !preference.dailyDigestEmailEnabled) return;

  if (preference.immediateEmailEnabled) {
    for (const event of events) {
      await executor.insert(authorizationNotificationEmailOutboxTable).values({
        organizationId: preference.organizationId,
        recipientUserId: preference.recipientUserId,
        deliveryType: "immediate",
        deduplicationKey: `authorization-immediate:${preference.organizationId}:${preference.recipientUserId}:${event.id}:${event.emailDeliveryVersion}`,
        payload: {
          subject: `${event.severity === "critical" ? "Critical" : "Urgent"} authorization risk: ${event.learnerName}`,
          heading: "Authorization attention needed",
          summary: `${event.learnerName}'s ${event.serviceCode} authorization needs review.`,
          notifications: [emailNotification(event)],
        },
      }).onConflictDoNothing();
    }
  }

  if (preference.dailyDigestEmailEnabled && now.getUTCHours() >= preference.dailyDigestHour && events.length > 0) {
    const date = now.toISOString().slice(0, 10);
    await executor.insert(authorizationNotificationEmailOutboxTable).values({
      organizationId: preference.organizationId,
      recipientUserId: preference.recipientUserId,
      deliveryType: "daily_digest",
      deduplicationKey: `authorization-daily:${preference.organizationId}:${preference.recipientUserId}:${date}`,
      payload: {
        subject: `Daily authorization digest — ${date}`,
        heading: "Daily authorization digest",
        summary: `${events.length} authorization ${events.length === 1 ? "risk needs" : "risks need"} review.`,
        notifications: events.map(emailNotification),
      },
    }).onConflictDoNothing();
  }
}

export async function generateAuthorizationNotifications(
  preference: NotificationPreferenceInput,
) {
  if (!preference.enabled) {
    await refreshAuthorizationNotifications(
      preference.organizationId,
      preference.recipientUserId,
      false,
    );
    return listCurrentAuthorizationNotifications(preference.organizationId, preference.recipientUserId);
  }
  const now = new Date();
  const daily = !usesImmediateGenerationCadence(preference);
  const due = daily
    ? canClaimDailyDigest(now, preference.lastGeneratedAt, preference.generationClaimedAt, preference.dailyDigestHour)
    : isImmediateRefreshDue(now, preference.lastGeneratedAt);
  if (!due) {
    return listCurrentAuthorizationNotifications(preference.organizationId, preference.recipientUserId);
  }

  const dueSql = daily
    ? sql`extract(hour from now() at time zone 'UTC') >= ${authorizationNotificationPreferencesTable.dailyDigestHour}
      and (${authorizationNotificationPreferencesTable.lastGeneratedAt} is null or (${authorizationNotificationPreferencesTable.lastGeneratedAt} at time zone 'UTC') < date_trunc('day', now() at time zone 'UTC'))
      and (${authorizationNotificationPreferencesTable.generationClaimedAt} is null or ${authorizationNotificationPreferencesTable.generationClaimedAt} < now() - interval '5 minutes')`
    : sql`(${authorizationNotificationPreferencesTable.lastGeneratedAt} is null or ${authorizationNotificationPreferencesTable.lastGeneratedAt} < now() - interval '1 minute')
      and (${authorizationNotificationPreferencesTable.generationClaimedAt} is null or ${authorizationNotificationPreferencesTable.generationClaimedAt} < now() - interval '5 minutes')`;
  const claimed = await db.update(authorizationNotificationPreferencesTable)
    .set({ generationClaimedAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(
      eq(authorizationNotificationPreferencesTable.organizationId, preference.organizationId),
      eq(authorizationNotificationPreferencesTable.recipientUserId, preference.recipientUserId),
      eq(authorizationNotificationPreferencesTable.enabled, true),
      dueSql,
    )).returning({ id: authorizationNotificationPreferencesTable.id });
  if (claimed.length !== 1) {
    return listCurrentAuthorizationNotifications(preference.organizationId, preference.recipientUserId);
  }
  try {
    return await db.transaction(async (tx) => {
      const events = await refreshAuthorizationNotifications(
        preference.organizationId,
        preference.recipientUserId,
        true,
        tx,
      );
      await enqueueAuthorizationNotificationEmails(preference, events, now, tx);
      await tx.update(authorizationNotificationPreferencesTable).set({
        lastGeneratedAt: sql`now()`,
        generationClaimedAt: null,
        updatedAt: sql`now()`,
      }).where(and(
        eq(authorizationNotificationPreferencesTable.organizationId, preference.organizationId),
        eq(authorizationNotificationPreferencesTable.recipientUserId, preference.recipientUserId),
      ));
      return events;
    });
  } catch (error) {
    await db.update(authorizationNotificationPreferencesTable).set({
      generationClaimedAt: null,
      updatedAt: sql`now()`,
    }).where(and(
      eq(authorizationNotificationPreferencesTable.organizationId, preference.organizationId),
      eq(authorizationNotificationPreferencesTable.recipientUserId, preference.recipientUserId),
    ));
    throw error;
  }
}

export function toAuthorizationNotification(
  event: typeof authorizationNotificationEventsTable.$inferSelect,
) {
  return {
    id: event.id,
    authorizationId: event.authorizationId,
    learnerId: event.learnerId,
    learnerName: event.learnerName,
    serviceCode: event.serviceCode,
    severity: event.severity,
    reasons: event.reasons,
    remainingUnits: event.remainingUnits,
    daysUntilExpiration: event.daysUntilExpiration,
    read: event.readAt !== null,
    createdAt: event.createdAt,
    updatedAt: event.updatedAt,
  };
}