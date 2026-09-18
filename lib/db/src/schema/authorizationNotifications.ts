import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";
import { usersTable } from "./auth";
import { clientsTable } from "./clients";
import { organizationsTable } from "./organizations";
import { serviceAuthorizationsTable } from "./serviceAuthorizations";

export const authorizationNotificationPreferencesTable = pgTable(
  "authorization_notification_preferences",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id").notNull()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    recipientUserId: varchar("recipient_user_id").notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(false),
    cadence: text("cadence").notNull().default("immediate"),
    immediateEmailEnabled: boolean("immediate_email_enabled").notNull().default(false),
    dailyDigestEmailEnabled: boolean("daily_digest_email_enabled").notNull().default(false),
    dailyDigestHour: integer("daily_digest_hour").notNull().default(8),
    lastGeneratedAt: timestamp("last_generated_at", { withTimezone: true }),
    generationClaimedAt: timestamp("generation_claimed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("authorization_notification_preferences_recipient_key")
      .on(t.organizationId, t.recipientUserId),
    check("authorization_notification_preferences_cadence_check",
      sql`${t.cadence} in ('immediate', 'daily_digest')`),
    check("authorization_notification_preferences_hour_check",
      sql`${t.dailyDigestHour} between 0 and 23`),
  ],
);

export type AuthorizationNotificationEmailPayload = {
  subject: string;
  heading: string;
  summary: string;
  notifications: Array<{
    learnerName: string;
    serviceCode: string;
    severity: "warning" | "critical";
    reasons: string[];
    remainingUnits: number;
    daysUntilExpiration: number;
  }>;
};

export const authorizationNotificationEmailOutboxTable = pgTable(
  "authorization_notification_email_outbox",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id").notNull()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    recipientUserId: varchar("recipient_user_id").notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    recipientEmail: varchar("recipient_email"),
    deliveryType: text("delivery_type").notNull(),
    deduplicationKey: text("deduplication_key").notNull(),
    payload: jsonb("payload").$type<AuthorizationNotificationEmailPayload>().notNull(),
    attemptCount: integer("attempt_count").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    claimToken: varchar("claim_token"),
    firstAttemptAt: timestamp("first_attempt_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    failedAt: timestamp("failed_at", { withTimezone: true }),
    providerMessageId: varchar("provider_message_id"),
    lastError: text("last_error"),
    reconciliationRequired: boolean("reconciliation_required").notNull().default(false),
    reconciledOutcome: text("reconciled_outcome"),
    reconciledAt: timestamp("reconciled_at", { withTimezone: true }),
    reconciledByUserId: varchar("reconciled_by_user_id")
      .references(() => usersTable.id, { onDelete: "set null" }),
    reconciliationNote: text("reconciliation_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("authorization_notification_email_outbox_dedupe_key")
      .on(t.deduplicationKey),
    index("authorization_notification_email_outbox_due_idx")
      .on(t.sentAt, t.failedAt, t.nextAttemptAt, t.claimedAt),
    check("authorization_notification_email_outbox_delivery_type_check",
      sql`${t.deliveryType} in ('immediate', 'daily_digest')`),
    check("authorization_notification_email_outbox_attempt_count_check",
      sql`${t.attemptCount} >= 0`),
    check("authorization_notification_email_outbox_reconciled_outcome_check",
      sql`${t.reconciledOutcome} is null or ${t.reconciledOutcome} in ('delivered', 'not_delivered')`),
  ],
);

export const authorizationNotificationEventsTable = pgTable(
  "authorization_notification_events",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id").notNull()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    recipientUserId: varchar("recipient_user_id").notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    authorizationId: integer("authorization_id").notNull()
      .references(() => serviceAuthorizationsTable.id, { onDelete: "cascade" }),
    learnerId: integer("learner_id").notNull()
      .references(() => clientsTable.id, { onDelete: "cascade" }),
    learnerName: text("learner_name").notNull(),
    serviceCode: text("service_code").notNull(),
    severity: text("severity").notNull(),
    reasons: jsonb("reasons").$type<string[]>().notNull(),
    remainingUnits: doublePrecision("remaining_units").notNull(),
    daysUntilExpiration: integer("days_until_expiration").notNull(),
    emailDeliveryVersion: integer("email_delivery_version").notNull().default(1),
    readAt: timestamp("read_at", { withTimezone: true }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("authorization_notification_events_current_key")
      .on(t.organizationId, t.recipientUserId, t.authorizationId),
    index("authorization_notification_events_feed_idx")
      .on(t.organizationId, t.recipientUserId, t.resolvedAt, t.updatedAt),
    check("authorization_notification_events_severity_check",
      sql`${t.severity} in ('warning', 'critical')`),
    check("authorization_notification_events_remaining_check", sql`${t.remainingUnits} >= 0`),
    check("authorization_notification_events_email_delivery_version_check",
      sql`${t.emailDeliveryVersion} > 0`),
  ],
);

export type AuthorizationNotificationPreference =
  typeof authorizationNotificationPreferencesTable.$inferSelect;
export type AuthorizationNotificationEvent =
  typeof authorizationNotificationEventsTable.$inferSelect;
export type AuthorizationNotificationEmailOutbox =
  typeof authorizationNotificationEmailOutboxTable.$inferSelect;