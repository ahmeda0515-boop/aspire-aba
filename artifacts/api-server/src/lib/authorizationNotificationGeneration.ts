import { and, asc, eq, inArray } from "drizzle-orm";
import {
  authorizationNotificationPreferencesTable,
  db,
  organizationMembershipsTable,
  organizationsTable,
  usersTable,
} from "@workspace/db";
import {
  generateAuthorizationNotifications,
  isEligibleAuthorizationNotificationRecipient,
} from "./authorizationNotifications";
import { logger } from "./logger";
import { deliverDueAuthorizationNotificationEmails } from "./authorizationNotificationEmailDelivery";

const INTERVAL_MS = 60_000;
const BATCH_SIZE = 50;
let generationInFlight: Promise<void> | null = null;
let generationTimer: ReturnType<typeof setInterval> | null = null;

async function runGeneration(): Promise<void> {
  const candidates = await db.select({
    preference: authorizationNotificationPreferencesTable,
    membershipOrganizationId: organizationMembershipsTable.organizationId,
    membershipRole: organizationMembershipsTable.role,
    membershipStatus: organizationMembershipsTable.status,
    organizationStatus: organizationsTable.status,
    userStatus: usersTable.status,
  }).from(authorizationNotificationPreferencesTable)
    .innerJoin(organizationMembershipsTable, and(
      eq(organizationMembershipsTable.organizationId, authorizationNotificationPreferencesTable.organizationId),
      eq(organizationMembershipsTable.userId, authorizationNotificationPreferencesTable.recipientUserId),
    ))
    .innerJoin(organizationsTable, eq(organizationsTable.id, authorizationNotificationPreferencesTable.organizationId))
    .innerJoin(usersTable, eq(usersTable.id, authorizationNotificationPreferencesTable.recipientUserId))
    .where(and(
      eq(authorizationNotificationPreferencesTable.enabled, true),
      eq(organizationMembershipsTable.status, "active"),
      inArray(organizationMembershipsTable.role, ["org_admin", "bcba"]),
      eq(organizationsTable.status, "active"),
      eq(usersTable.status, "active"),
    ))
    .orderBy(asc(authorizationNotificationPreferencesTable.updatedAt))
    .limit(BATCH_SIZE);

  const outcomes: Record<string, number> = {};
  for (const candidate of candidates) {
    const { preference } = candidate;
    if (!isEligibleAuthorizationNotificationRecipient({
      enabled: preference.enabled,
      preferenceOrganizationId: preference.organizationId,
      membershipOrganizationId: candidate.membershipOrganizationId,
      membershipRole: candidate.membershipRole,
      membershipStatus: candidate.membershipStatus,
      organizationStatus: candidate.organizationStatus,
      userStatus: candidate.userStatus,
    })) {
      outcomes.ineligible = (outcomes.ineligible ?? 0) + 1;
      continue;
    }
    try {
      await generateAuthorizationNotifications(preference);
      outcomes.processed = (outcomes.processed ?? 0) + 1;
    } catch (err) {
      outcomes.error = (outcomes.error ?? 0) + 1;
      logger.warn(
        { err, organizationId: preference.organizationId, recipientUserId: preference.recipientUserId },
        "Authorization notification generation failed",
      );
    }
  }
  if (candidates.length > 0) {
    logger.info({ candidateCount: candidates.length, outcomes }, "Authorization notification generation pass completed");
  }
  await deliverDueAuthorizationNotificationEmails();
}

export function generateDueAuthorizationNotifications(): Promise<void> {
  if (generationInFlight) return generationInFlight;
  generationInFlight = runGeneration().finally(() => { generationInFlight = null; });
  return generationInFlight;
}

export function startAutomaticAuthorizationNotificationGeneration(): void {
  if (generationTimer) return;
  void generateDueAuthorizationNotifications().catch((err) => {
    logger.error({ err }, "Initial authorization notification generation failed");
  });
  generationTimer = setInterval(() => {
    void generateDueAuthorizationNotifications().catch((err) => {
      logger.error({ err }, "Scheduled authorization notification generation failed");
    });
  }, INTERVAL_MS);
  generationTimer.unref();
}

export function stopAutomaticAuthorizationNotificationGeneration(): void {
  if (!generationTimer) return;
  clearInterval(generationTimer);
  generationTimer = null;
}