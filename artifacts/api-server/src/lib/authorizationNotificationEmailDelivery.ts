import { and, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import {
  authorizationNotificationEmailOutboxTable,
  db,
  organizationMembershipsTable,
  organizationsTable,
  usersTable,
  type AuthorizationNotificationEmailPayload,
} from "@workspace/db";
import { getActiveClerkClient } from "./clerkConfig";
import { findClerkUserIdByUserId } from "./userIdentityRepository";
import { logger } from "./logger";

const CLAIM_LEASE_MINUTES = 5;
const BATCH_SIZE = 25;
const PROVIDER_IDEMPOTENCY_WINDOW_MS = 23 * 60 * 60_000;

class EmailDeliveryError extends Error {
  constructor(message: string, readonly mayHaveBeenAccepted: boolean) {
    super(message);
  }
}

export function authorizationEmailRetryDelayMinutes(attemptCount: number): number {
  return Math.min(24 * 60, 2 ** Math.min(Math.max(attemptCount, 1), 10));
}

export function currentVerifiedPrimaryEmail(input: {
  primaryEmailAddressId: string | null;
  emailAddresses: Array<{
    id: string;
    emailAddress: string;
    verification?: { status?: string | null } | null;
  }>;
}): string | null {
  const primaryEmail = input.emailAddresses.find(
    (email) => email.id === input.primaryEmailAddressId,
  );
  if (!primaryEmail || primaryEmail.verification?.status !== "verified") return null;
  return primaryEmail.emailAddress;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  })[character] ?? character);
}

function renderEmail(payload: AuthorizationNotificationEmailPayload): string {
  const rows = payload.notifications.map((notification) => `
    <tr>
      <td style="padding:12px;border-bottom:1px solid #e5e7eb">${escapeHtml(notification.learnerName)}</td>
      <td style="padding:12px;border-bottom:1px solid #e5e7eb">${escapeHtml(notification.serviceCode)}</td>
      <td style="padding:12px;border-bottom:1px solid #e5e7eb;text-transform:capitalize">${escapeHtml(notification.severity)}</td>
      <td style="padding:12px;border-bottom:1px solid #e5e7eb">${notification.remainingUnits}</td>
      <td style="padding:12px;border-bottom:1px solid #e5e7eb">${notification.daysUntilExpiration}</td>
    </tr>`).join("");
  return `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#172033">
    <div style="max-width:720px;margin:0 auto;padding:24px">
      <h1 style="font-size:22px">${escapeHtml(payload.heading)}</h1>
      <p>${escapeHtml(payload.summary)}</p>
      <table style="width:100%;border-collapse:collapse">
        <thead><tr><th align="left">Learner</th><th align="left">Service</th><th align="left">Severity</th><th align="left">Units left</th><th align="left">Days left</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p style="color:#64748b;font-size:12px;margin-top:24px">Open Portia for full authorization details and current utilization.</p>
    </div>
  </body></html>`;
}

async function sendEmail(
  recipientEmail: string,
  payload: AuthorizationNotificationEmailPayload,
  deduplicationKey: string,
): Promise<string | null> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.AUTHORIZATION_EMAIL_FROM;
  if (!apiKey || !from) {
    throw new EmailDeliveryError("Authorization email delivery is not configured", false);
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": deduplicationKey,
    },
    body: JSON.stringify({
      from,
      to: [recipientEmail],
      subject: payload.subject,
      html: renderEmail(payload),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const body = (await response.text()).slice(0, 500);
    throw new EmailDeliveryError(`Email provider returned ${response.status}: ${body}`, false);
  }
  const result = await response.json() as { id?: unknown };
  return typeof result.id === "string" ? result.id : null;
}

export type AuthorizationEmailDeliveryDependencies = {
  resolveRecipientEmail?: typeof resolveEligibleRecipientEmail;
  send?: typeof sendEmail;
  createClaimToken?: () => string;
  now?: () => Date;
};

function assertEmailDeliveryConfigured(): void {
  if (!process.env.RESEND_API_KEY || !process.env.AUTHORIZATION_EMAIL_FROM) {
    throw new EmailDeliveryError("Authorization email delivery is not configured", false);
  }
}

async function resolveEligibleRecipientEmail(
  organizationId: number,
  recipientUserId: string,
  deliveryType: string,
): Promise<string | null> {
  const [eligible] = await db.select({ id: usersTable.id })
    .from(usersTable)
    .innerJoin(organizationMembershipsTable, and(
      eq(organizationMembershipsTable.userId, usersTable.id),
      eq(organizationMembershipsTable.organizationId, organizationId),
    ))
    .innerJoin(organizationsTable, eq(organizationsTable.id, organizationId))
    .where(and(
      eq(usersTable.id, recipientUserId),
      eq(usersTable.status, "active"),
      eq(organizationMembershipsTable.status, "active"),
      inArray(organizationMembershipsTable.role, ["org_admin", "bcba"]),
      eq(organizationsTable.status, "active"),
      deliveryType === "immediate"
        ? sql`exists (select 1 from authorization_notification_preferences p where p.organization_id = ${organizationId} and p.recipient_user_id = ${recipientUserId} and p.enabled = true and p.immediate_email_enabled = true)`
        : sql`exists (select 1 from authorization_notification_preferences p where p.organization_id = ${organizationId} and p.recipient_user_id = ${recipientUserId} and p.enabled = true and p.daily_digest_email_enabled = true)`,
    ))
    .limit(1);
  if (!eligible) return null;

  const clerkUserId = await findClerkUserIdByUserId(recipientUserId);
  if (!clerkUserId) {
    throw new EmailDeliveryError("Current verified recipient email is unavailable", false);
  }
  try {
    const clerkUser = await getActiveClerkClient().users.getUser(clerkUserId);
    return currentVerifiedPrimaryEmail(clerkUser);
  } catch {
    throw new EmailDeliveryError("Current verified recipient email could not be resolved", false);
  }
}

export async function deliverDueAuthorizationNotificationEmails(
  dependencies: AuthorizationEmailDeliveryDependencies = {},
): Promise<void> {
  const resolveRecipientEmail =
    dependencies.resolveRecipientEmail ?? resolveEligibleRecipientEmail;
  const send = dependencies.send ?? sendEmail;
  const createClaimToken = dependencies.createClaimToken ?? randomUUID;
  const now = dependencies.now ?? (() => new Date());
  const startedAt = now();
  const due = await db.select().from(authorizationNotificationEmailOutboxTable)
    .where(and(
      isNull(authorizationNotificationEmailOutboxTable.sentAt),
      isNull(authorizationNotificationEmailOutboxTable.failedAt),
      lte(authorizationNotificationEmailOutboxTable.nextAttemptAt, startedAt),
      or(
        isNull(authorizationNotificationEmailOutboxTable.claimedAt),
        lte(authorizationNotificationEmailOutboxTable.claimedAt, new Date(startedAt.getTime() - CLAIM_LEASE_MINUTES * 60_000)),
      ),
    ))
    .limit(BATCH_SIZE);

  for (const candidate of due) {
    const claimToken = createClaimToken();
    const claimedAt = now();
    const [claimed] = await db.update(authorizationNotificationEmailOutboxTable)
      .set({
        claimedAt,
        claimToken,
        updatedAt: claimedAt,
      })
      .where(and(
        eq(authorizationNotificationEmailOutboxTable.id, candidate.id),
        isNull(authorizationNotificationEmailOutboxTable.sentAt),
        isNull(authorizationNotificationEmailOutboxTable.failedAt),
        or(
          isNull(authorizationNotificationEmailOutboxTable.claimedAt),
          lte(authorizationNotificationEmailOutboxTable.claimedAt, new Date(claimedAt.getTime() - CLAIM_LEASE_MINUTES * 60_000)),
        ),
      ))
      .returning();
    if (!claimed) continue;

    let persistedFirstAttemptAt = claimed.firstAttemptAt;
    try {
      const recipientEmail = await resolveRecipientEmail(
        claimed.organizationId,
        claimed.recipientUserId,
        claimed.deliveryType,
      );
      if (!recipientEmail) {
        await db.update(authorizationNotificationEmailOutboxTable).set({
          sentAt: now(),
          claimedAt: null,
          claimToken: null,
          lastError: "Delivery cancelled because recipient is no longer eligible",
          updatedAt: now(),
        }).where(and(
          eq(authorizationNotificationEmailOutboxTable.id, claimed.id),
          eq(authorizationNotificationEmailOutboxTable.claimToken, claimToken),
        ));
        continue;
      }
      assertEmailDeliveryConfigured();
      const [providerAttempt] = await db.update(authorizationNotificationEmailOutboxTable)
        .set({
          recipientEmail,
          firstAttemptAt: sql`coalesce(${authorizationNotificationEmailOutboxTable.firstAttemptAt}, now())`,
          updatedAt: now(),
        })
        .where(and(
          eq(authorizationNotificationEmailOutboxTable.id, claimed.id),
          eq(authorizationNotificationEmailOutboxTable.claimToken, claimToken),
        ))
        .returning({ firstAttemptAt: authorizationNotificationEmailOutboxTable.firstAttemptAt });
      if (!providerAttempt?.firstAttemptAt) continue;
      persistedFirstAttemptAt = providerAttempt.firstAttemptAt;
      await db.transaction(async (tx) => {
        // Refreshing the active claim also takes a row lock. Hold it through the
        // provider call so a reclaimed worker cannot move this row to
        // reconciliation while a stale worker is still able to send.
        const dispatchTime = now();
        const [dispatchPermit] = await tx.update(authorizationNotificationEmailOutboxTable)
          .set({ claimedAt: dispatchTime, updatedAt: dispatchTime })
          .where(and(
            eq(authorizationNotificationEmailOutboxTable.id, claimed.id),
            eq(authorizationNotificationEmailOutboxTable.claimToken, claimToken),
            isNull(authorizationNotificationEmailOutboxTable.sentAt),
            isNull(authorizationNotificationEmailOutboxTable.failedAt),
            isNull(authorizationNotificationEmailOutboxTable.reconciledAt),
          ))
          .returning({ firstAttemptAt: authorizationNotificationEmailOutboxTable.firstAttemptAt });
        if (!dispatchPermit?.firstAttemptAt) return;

        if (dispatchTime.getTime() >= dispatchPermit.firstAttemptAt.getTime() + PROVIDER_IDEMPOTENCY_WINDOW_MS) {
          await tx.update(authorizationNotificationEmailOutboxTable).set({
            failedAt: dispatchTime,
            reconciliationRequired: true,
            claimedAt: null,
            claimToken: null,
            lastError: "Delivery stopped because the provider idempotency window expired after an ambiguous attempt",
            updatedAt: dispatchTime,
          }).where(and(
            eq(authorizationNotificationEmailOutboxTable.id, claimed.id),
            eq(authorizationNotificationEmailOutboxTable.claimToken, claimToken),
          ));
          return;
        }

        const providerMessageId = await send(
          recipientEmail,
          claimed.payload,
          claimed.deduplicationKey,
        );
        const sentAt = now();
        await tx.update(authorizationNotificationEmailOutboxTable).set({
          sentAt,
          claimedAt: null,
          claimToken: null,
          providerMessageId,
          lastError: null,
          updatedAt: sentAt,
        }).where(and(
          eq(authorizationNotificationEmailOutboxTable.id, claimed.id),
          eq(authorizationNotificationEmailOutboxTable.claimToken, claimToken),
        ));
      });
    } catch (err) {
      const attemptCount = claimed.attemptCount + 1;
      const delayMinutes = authorizationEmailRetryDelayMinutes(attemptCount);
      const mayHaveBeenAccepted = err instanceof EmailDeliveryError
        ? err.mayHaveBeenAccepted
        : true;
      const failureTime = now();
      const firstAttemptAt = persistedFirstAttemptAt ?? failureTime;
      const idempotencyExpiresAt = new Date(firstAttemptAt.getTime() + PROVIDER_IDEMPOTENCY_WINDOW_MS);
      const nextAttemptAt = new Date(failureTime.getTime() + delayMinutes * 60_000);
      const mustStopToAvoidDuplicate = mayHaveBeenAccepted && nextAttemptAt >= idempotencyExpiresAt;
      await db.update(authorizationNotificationEmailOutboxTable).set({
        attemptCount,
        nextAttemptAt,
        claimedAt: null,
        claimToken: null,
        failedAt: mustStopToAvoidDuplicate ? failureTime : null,
        reconciliationRequired: mustStopToAvoidDuplicate,
        lastError: err instanceof Error ? err.message.slice(0, 1000) : "Unknown email delivery failure",
        updatedAt: failureTime,
      }).where(and(
        eq(authorizationNotificationEmailOutboxTable.id, claimed.id),
        eq(authorizationNotificationEmailOutboxTable.claimToken, claimToken),
      ));
      logger.warn({ err, outboxId: claimed.id, attemptCount }, "Authorization notification email delivery failed");
    }
  }
}