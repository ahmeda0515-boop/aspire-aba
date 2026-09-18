import { randomUUID } from "node:crypto";
import {
  and,
  eq,
  gt,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import {
  appointmentParticipantsTable,
  appointmentReminderEmailOutboxTable,
  appointmentReminderPreferencesTable,
  appointmentsTable,
  clientsTable,
  db,
  organizationMembershipsTable,
  organizationsTable,
  usersTable,
  type AppointmentReminderEmailPayload,
} from "@workspace/db";
import { getActiveClerkClient } from "./clerkConfig";
import { findClerkUserIdByUserId } from "./userIdentityRepository";
import { currentVerifiedPrimaryEmail } from "./authorizationNotificationEmailDelivery";
import { logger } from "./logger";

const CLAIM_LEASE_MS = 5 * 60_000;
const PROVIDER_IDEMPOTENCY_WINDOW_MS = 23 * 60 * 60_000;
const BATCH_SIZE = 50;

export class AppointmentReminderDeliveryError extends Error {
  constructor(message: string, readonly mayHaveBeenAccepted: boolean) {
    super(message);
  }
}

export function appointmentReminderRetryDelayMinutes(attemptCount: number): number {
  return Math.min(24 * 60, 2 ** Math.min(Math.max(attemptCount, 1), 10));
}

export function appointmentReminderDeduplicationKey(
  appointmentId: number,
  participantId: string,
  appointmentRevision: number,
): string {
  return `appointment-reminder:${appointmentId}:${participantId}:${appointmentRevision}`;
}

export function validAppointmentReminderPreference(value: unknown):
  | { enabled: boolean; leadMinutes: number }
  | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((key) => !["enabled", "leadMinutes"].includes(key))) return null;
  if (typeof input.enabled !== "boolean" ||
      !Number.isInteger(input.leadMinutes) ||
      Number(input.leadMinutes) < 5 ||
      Number(input.leadMinutes) > 10_080) return null;
  return { enabled: input.enabled, leadMinutes: Number(input.leadMinutes) };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;",
  })[character] ?? character);
}

function renderEmail(payload: AppointmentReminderEmailPayload): string {
  const when = new Intl.DateTimeFormat("en-US", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: payload.timezone,
  }).format(new Date(payload.startsAt));
  return `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#172033">
    <div style="max-width:640px;margin:0 auto;padding:24px">
      <h1 style="font-size:22px">Upcoming appointment</h1>
      <p>Hello ${escapeHtml(payload.participantName)},</p>
      <p>This is a reminder for <strong>${escapeHtml(payload.title)}</strong> with ${escapeHtml(payload.learnerName)}.</p>
      <p><strong>When:</strong> ${escapeHtml(when)} (${escapeHtml(payload.timezone)})</p>
      ${payload.location ? `<p><strong>Location:</strong> ${escapeHtml(payload.location)}</p>` : ""}
      <p style="color:#64748b;font-size:12px;margin-top:24px">Open Portia for current appointment details.</p>
    </div>
  </body></html>`;
}

async function sendEmail(
  recipientEmail: string,
  payload: AppointmentReminderEmailPayload,
  idempotencyKey: string,
): Promise<string | null> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.APPOINTMENT_REMINDER_EMAIL_FROM ??
    process.env.AUTHORIZATION_EMAIL_FROM;
  if (!apiKey || !from) {
    throw new AppointmentReminderDeliveryError("Appointment reminder email delivery is not configured", false);
  }
  let response: Response;
  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({
        from,
        to: [recipientEmail],
        subject: `Reminder: ${payload.title}`,
        html: renderEmail(payload),
      }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    throw new AppointmentReminderDeliveryError(
      error instanceof Error ? error.message : "Email provider request failed",
      true,
    );
  }
  if (!response.ok) {
    const body = (await response.text()).slice(0, 500);
    throw new AppointmentReminderDeliveryError(
      `Email provider returned ${response.status}: ${body}`,
      false,
    );
  }
  const result = await response.json() as { id?: unknown };
  return typeof result.id === "string" ? result.id : null;
}

export async function cancelPendingAppointmentReminders(
  executor: any,
  appointmentId: number,
  reason: string,
): Promise<void> {
  const now = new Date();
  await executor.update(appointmentReminderEmailOutboxTable).set({
    cancelledAt: now,
    claimedAt: null,
    claimToken: null,
    lastError: reason,
    updatedAt: now,
  }).where(and(
    eq(appointmentReminderEmailOutboxTable.appointmentId, appointmentId),
    isNull(appointmentReminderEmailOutboxTable.sentAt),
    isNull(appointmentReminderEmailOutboxTable.cancelledAt),
    isNull(appointmentReminderEmailOutboxTable.failedAt),
  ));
}

export async function generateDueAppointmentReminderEmails(now = new Date()): Promise<number> {
  const rows = await db.select({
    appointment: appointmentsTable,
    learnerName: clientsTable.name,
    participantId: usersTable.id,
    firstName: usersTable.firstName,
    lastName: usersTable.lastName,
    email: usersTable.email,
    leadMinutes: appointmentReminderPreferencesTable.leadMinutes,
  }).from(appointmentsTable)
    .innerJoin(clientsTable, eq(clientsTable.id, appointmentsTable.learnerId))
    .innerJoin(appointmentReminderPreferencesTable, and(
      eq(appointmentReminderPreferencesTable.organizationId, appointmentsTable.organizationId),
      eq(appointmentReminderPreferencesTable.enabled, true),
    ))
    .innerJoin(organizationsTable, and(
      eq(organizationsTable.id, appointmentsTable.organizationId),
      eq(organizationsTable.status, "active"),
    ))
    .innerJoin(appointmentParticipantsTable,
      eq(appointmentParticipantsTable.appointmentId, appointmentsTable.id))
    .innerJoin(organizationMembershipsTable, and(
      eq(organizationMembershipsTable.organizationId, appointmentsTable.organizationId),
      eq(organizationMembershipsTable.userId, appointmentParticipantsTable.userId),
      eq(organizationMembershipsTable.status, "active"),
    ))
    .innerJoin(usersTable, and(
      eq(usersTable.id, appointmentParticipantsTable.userId),
      eq(usersTable.status, "active"),
    ))
    .where(and(
      eq(appointmentsTable.status, "scheduled"),
      gt(appointmentsTable.startsAt, now),
      lte(
        appointmentsTable.startsAt,
        sql`${now}::timestamptz + (${appointmentReminderPreferencesTable.leadMinutes} * interval '1 minute')`,
      ),
      sql`not exists (
        select 1 from ${appointmentReminderEmailOutboxTable} existing_reminder
        where existing_reminder.appointment_id = ${appointmentsTable.id}
          and existing_reminder.recipient_user_id = ${usersTable.id}
          and existing_reminder.appointment_revision = ${appointmentsTable.reminderRevision}
      )`,
    ))
    .limit(BATCH_SIZE);

  let created = 0;
  for (const row of rows) {
    const participantName = [row.firstName, row.lastName].filter(Boolean).join(" ") ||
      row.email || "team member";
    const payload: AppointmentReminderEmailPayload = {
      appointmentId: row.appointment.id,
      appointmentRevision: row.appointment.reminderRevision,
      startsAt: row.appointment.startsAt.toISOString(),
      endsAt: row.appointment.endsAt.toISOString(),
      timezone: row.appointment.timezone,
      title: row.appointment.title,
      learnerName: row.learnerName,
      participantName,
      location: row.appointment.location,
    };
    const deduplicationKey = appointmentReminderDeduplicationKey(
      row.appointment.id,
      row.participantId,
      row.appointment.reminderRevision,
    );
    const inserted = await db.insert(appointmentReminderEmailOutboxTable).values({
      organizationId: row.appointment.organizationId,
      appointmentId: row.appointment.id,
      appointmentRevision: row.appointment.reminderRevision,
      recipientUserId: row.participantId,
      scheduledFor: new Date(row.appointment.startsAt.getTime() - row.leadMinutes * 60_000),
      nextAttemptAt: now,
      deduplicationKey,
      payload,
    }).onConflictDoNothing({
      target: appointmentReminderEmailOutboxTable.deduplicationKey,
    }).returning({ id: appointmentReminderEmailOutboxTable.id });
    created += inserted.length;
  }
  return created;
}

async function eligibleRecipientEmail(
  row: typeof appointmentReminderEmailOutboxTable.$inferSelect,
  now: Date,
): Promise<string | null> {
  if (!row.appointmentId || !row.recipientUserId) return null;
  const [eligible] = await db.select({ userId: usersTable.id })
    .from(appointmentsTable)
    .innerJoin(appointmentParticipantsTable, and(
      eq(appointmentParticipantsTable.appointmentId, appointmentsTable.id),
      eq(appointmentParticipantsTable.userId, row.recipientUserId),
    ))
    .innerJoin(appointmentReminderPreferencesTable, and(
      eq(appointmentReminderPreferencesTable.organizationId, appointmentsTable.organizationId),
      eq(appointmentReminderPreferencesTable.enabled, true),
    ))
    .innerJoin(organizationMembershipsTable, and(
      eq(organizationMembershipsTable.organizationId, appointmentsTable.organizationId),
      eq(organizationMembershipsTable.userId, row.recipientUserId),
      eq(organizationMembershipsTable.status, "active"),
    ))
    .innerJoin(organizationsTable, and(
      eq(organizationsTable.id, appointmentsTable.organizationId),
      eq(organizationsTable.status, "active"),
    ))
    .innerJoin(usersTable, and(
      eq(usersTable.id, row.recipientUserId),
      eq(usersTable.status, "active"),
    ))
    .where(and(
      eq(appointmentsTable.id, row.appointmentId),
      eq(appointmentsTable.organizationId, row.organizationId),
      eq(appointmentsTable.status, "scheduled"),
      gt(appointmentsTable.startsAt, now),
      eq(appointmentsTable.startsAt, new Date(row.payload.startsAt)),
      eq(appointmentsTable.reminderRevision, row.appointmentRevision),
      eq(appointmentsTable.reminderRevision, row.payload.appointmentRevision),
    )).limit(1);
  if (!eligible) return null;
  const clerkUserId = await findClerkUserIdByUserId(row.recipientUserId);
  if (!clerkUserId) {
    throw new AppointmentReminderDeliveryError("Current verified recipient email is unavailable", false);
  }
  try {
    return currentVerifiedPrimaryEmail(
      await getActiveClerkClient().users.getUser(clerkUserId),
    );
  } catch {
    throw new AppointmentReminderDeliveryError("Current verified recipient email could not be resolved", false);
  }
}

export type AppointmentReminderDeliveryDependencies = {
  now?: () => Date;
  createClaimToken?: () => string;
  resolveRecipientEmail?: typeof eligibleRecipientEmail;
  send?: typeof sendEmail;
};

export async function deliverDueAppointmentReminderEmails(
  dependencies: AppointmentReminderDeliveryDependencies = {},
): Promise<void> {
  const now = dependencies.now ?? (() => new Date());
  const resolveRecipientEmail = dependencies.resolveRecipientEmail ?? eligibleRecipientEmail;
  const send = dependencies.send ?? sendEmail;
  const createClaimToken = dependencies.createClaimToken ?? randomUUID;
  const startedAt = now();
  const due = await db.select().from(appointmentReminderEmailOutboxTable).where(and(
    isNull(appointmentReminderEmailOutboxTable.sentAt),
    isNull(appointmentReminderEmailOutboxTable.cancelledAt),
    isNull(appointmentReminderEmailOutboxTable.failedAt),
    lte(appointmentReminderEmailOutboxTable.scheduledFor, startedAt),
    lte(appointmentReminderEmailOutboxTable.nextAttemptAt, startedAt),
    or(
      isNull(appointmentReminderEmailOutboxTable.claimedAt),
      lte(appointmentReminderEmailOutboxTable.claimedAt,
        new Date(startedAt.getTime() - CLAIM_LEASE_MS)),
    ),
  )).limit(BATCH_SIZE);

  for (const candidate of due) {
    const token = createClaimToken();
    const claimTime = now();
    const [claimed] = await db.update(appointmentReminderEmailOutboxTable).set({
      claimToken: token,
      claimedAt: claimTime,
      updatedAt: claimTime,
    }).where(and(
      eq(appointmentReminderEmailOutboxTable.id, candidate.id),
      isNull(appointmentReminderEmailOutboxTable.sentAt),
      isNull(appointmentReminderEmailOutboxTable.cancelledAt),
      isNull(appointmentReminderEmailOutboxTable.failedAt),
      or(
        isNull(appointmentReminderEmailOutboxTable.claimedAt),
        lte(appointmentReminderEmailOutboxTable.claimedAt,
          new Date(claimTime.getTime() - CLAIM_LEASE_MS)),
      ),
    )).returning();
    if (!claimed) continue;

    let firstAttemptAt = claimed.firstAttemptAt;
    try {
      const recipientEmail = await resolveRecipientEmail(claimed, now());
      if (!recipientEmail) {
        await cancelClaim(claimed.id, token, now(),
          "Delivery cancelled because the appointment or participant is no longer eligible");
        continue;
      }
      const persistedAt = now();
      const [persistedAttempt] = await db.update(appointmentReminderEmailOutboxTable).set({
        recipientEmail,
        firstAttemptAt: sql`coalesce(${appointmentReminderEmailOutboxTable.firstAttemptAt}, ${persistedAt})`,
        updatedAt: persistedAt,
      }).where(and(
        eq(appointmentReminderEmailOutboxTable.id, claimed.id),
        eq(appointmentReminderEmailOutboxTable.claimToken, token),
        isNull(appointmentReminderEmailOutboxTable.sentAt),
        isNull(appointmentReminderEmailOutboxTable.cancelledAt),
        isNull(appointmentReminderEmailOutboxTable.failedAt),
      )).returning({ firstAttemptAt: appointmentReminderEmailOutboxTable.firstAttemptAt });
      if (!persistedAttempt?.firstAttemptAt) continue;
      firstAttemptAt = persistedAttempt.firstAttemptAt;
      await db.transaction(async (tx) => {
        // Keep the claimed outbox row locked through provider dispatch. An
        // appointment edit/delete cancelling this row therefore linearizes
        // either before this permit (no send) or after the send is persisted.
        const attemptTime = now();
        const [permit] = await tx.update(appointmentReminderEmailOutboxTable).set({
          claimedAt: attemptTime,
          updatedAt: attemptTime,
        }).where(and(
          eq(appointmentReminderEmailOutboxTable.id, claimed.id),
          eq(appointmentReminderEmailOutboxTable.claimToken, token),
          isNull(appointmentReminderEmailOutboxTable.sentAt),
          isNull(appointmentReminderEmailOutboxTable.cancelledAt),
          isNull(appointmentReminderEmailOutboxTable.failedAt),
        )).returning({ firstAttemptAt: appointmentReminderEmailOutboxTable.firstAttemptAt });
        if (!permit?.firstAttemptAt) return;
        if (attemptTime.getTime() >= permit.firstAttemptAt.getTime() + PROVIDER_IDEMPOTENCY_WINDOW_MS) {
          await tx.update(appointmentReminderEmailOutboxTable).set({
            failedAt: attemptTime,
            reconciliationRequired: true,
            claimedAt: null,
            claimToken: null,
            lastError: "Delivery stopped because the provider idempotency window expired",
            updatedAt: attemptTime,
          }).where(and(
            eq(appointmentReminderEmailOutboxTable.id, claimed.id),
            eq(appointmentReminderEmailOutboxTable.claimToken, token),
          ));
          return;
        }
        const providerMessageId = await send(
          recipientEmail,
          claimed.payload,
          claimed.deduplicationKey,
        );
        const sentAt = now();
        await tx.update(appointmentReminderEmailOutboxTable).set({
          sentAt,
          providerMessageId,
          claimToken: null,
          claimedAt: null,
          lastError: null,
          updatedAt: sentAt,
        }).where(and(
          eq(appointmentReminderEmailOutboxTable.id, claimed.id),
          eq(appointmentReminderEmailOutboxTable.claimToken, token),
          isNull(appointmentReminderEmailOutboxTable.cancelledAt),
        ));
      });
    } catch (error) {
      const failureTime = now();
      const attemptCount = claimed.attemptCount + 1;
      const retryAt = new Date(failureTime.getTime() +
        appointmentReminderRetryDelayMinutes(attemptCount) * 60_000);
      const initialAttempt = firstAttemptAt ?? failureTime;
      const ambiguous = !(error instanceof AppointmentReminderDeliveryError) ||
        error.mayHaveBeenAccepted;
      const mustReconcile = ambiguous &&
        retryAt >= new Date(initialAttempt.getTime() + PROVIDER_IDEMPOTENCY_WINDOW_MS);
      await db.update(appointmentReminderEmailOutboxTable).set({
        attemptCount,
        nextAttemptAt: retryAt,
        claimedAt: null,
        claimToken: null,
        failedAt: mustReconcile ? failureTime : null,
        reconciliationRequired: mustReconcile,
        lastError: error instanceof Error ? error.message.slice(0, 1000) : "Unknown delivery failure",
        updatedAt: failureTime,
      }).where(and(
        eq(appointmentReminderEmailOutboxTable.id, claimed.id),
        eq(appointmentReminderEmailOutboxTable.claimToken, token),
      ));
      logger.warn({ error, outboxId: claimed.id, attemptCount },
        "Appointment reminder email delivery failed");
    }
  }
}

async function cancelClaim(id: number, token: string, at: Date, reason: string): Promise<void> {
  await db.update(appointmentReminderEmailOutboxTable).set({
    cancelledAt: at,
    claimedAt: null,
    claimToken: null,
    lastError: reason,
    updatedAt: at,
  }).where(and(
    eq(appointmentReminderEmailOutboxTable.id, id),
    eq(appointmentReminderEmailOutboxTable.claimToken, token),
  ));
}
