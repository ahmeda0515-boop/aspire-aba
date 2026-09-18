import { sql } from "drizzle-orm";
import {
  boolean,
  jsonb,
  uniqueIndex,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./auth";
import { clientsTable } from "./clients";
import { organizationsTable } from "./organizations";

export const appointmentServiceTypes = [
  "direct_therapy",
  "bcba_supervision",
  "caregiver_training",
  "assessment",
  "treatment_planning",
  "team_meeting",
  "observation",
  "direction",
  "other",
] as const;
export type AppointmentServiceType = typeof appointmentServiceTypes[number];

export const appointmentsTable = pgTable(
  "appointments",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    learnerId: integer("learner_id")
      .notNull()
      .references(() => clientsTable.id, { onDelete: "cascade" }),
    serviceType: varchar("service_type", { length: 40 })
      .$type<AppointmentServiceType>()
      .notNull()
      .default("direct_therapy"),
    title: text("title").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    timezone: varchar("timezone", { length: 100 }).notNull(),
    location: text("location"),
    notes: text("notes"),
    status: varchar("status", { length: 20 }).notNull().default("scheduled"),
    recurrenceSeriesId: uuid("recurrence_series_id"),
    /**
     * ISO weekday numbers (Sunday = 0, Monday = 1, ... Saturday = 6)
     * selected for a weekly series. Non-recurring and legacy appointments
     * may have an empty array.
     */
    recurrenceWeekdays: jsonb("recurrence_weekdays")
      .$type<number[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    reminderRevision: integer("reminder_revision").notNull().default(1),
    createdByUserId: varchar("created_by_user_id")
      .notNull()
      .references(() => usersTable.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check("appointments_status_chk", sql`${t.status} IN ('scheduled','completed','cancelled')`),
     check("appointments_service_type_v2_chk", sql`${t.serviceType} IN ('direct_therapy','bcba_supervision','caregiver_training','assessment','treatment_planning','team_meeting','observation','direction','other')`),
     check("appointments_recurrence_weekdays_chk", sql`${t.recurrenceWeekdays} <@ '[0,1,2,3,4,5,6]'::jsonb AND jsonb_array_length(${t.recurrenceWeekdays}) BETWEEN 0 AND 7`),
    check("appointments_time_order_chk", sql`${t.endsAt} > ${t.startsAt}`),
    check("appointments_reminder_revision_chk", sql`${t.reminderRevision} > 0`),
    index("appointments_org_time_idx").on(t.organizationId, t.startsAt, t.endsAt),
    index("appointments_org_learner_time_idx").on(t.organizationId, t.learnerId, t.startsAt),
    index("appointments_recurrence_series_idx").on(t.recurrenceSeriesId),
  ],
);

export const appointmentParticipantsTable = pgTable(
  "appointment_participants",
  {
    appointmentId: integer("appointment_id")
      .notNull()
      .references(() => appointmentsTable.id, { onDelete: "cascade" }),
    userId: varchar("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.appointmentId, t.userId] }),
    index("appointment_participants_user_idx").on(t.userId, t.appointmentId),
  ],
);

export const appointmentReminderPreferencesTable = pgTable(
  "appointment_reminder_preferences",
  {
    organizationId: integer("organization_id").primaryKey()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(false),
    leadMinutes: integer("lead_minutes").notNull().default(60),
    updatedByUserId: varchar("updated_by_user_id")
      .references(() => usersTable.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("appointment_reminder_preferences_lead_minutes_chk",
      sql`${t.leadMinutes} between 5 and 10080`),
  ],
);

export type AppointmentReminderEmailPayload = {
  appointmentId: number;
  appointmentRevision: number;
  startsAt: string;
  endsAt: string;
  timezone: string;
  title: string;
  learnerName: string;
  participantName: string;
  location: string | null;
};

export const appointmentReminderEmailOutboxTable = pgTable(
  "appointment_reminder_email_outbox",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id").notNull()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    appointmentId: integer("appointment_id")
      .references(() => appointmentsTable.id, { onDelete: "set null" }),
    appointmentRevision: integer("appointment_revision").notNull(),
    recipientUserId: varchar("recipient_user_id")
      .references(() => usersTable.id, { onDelete: "set null" }),
    recipientEmail: varchar("recipient_email"),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }).notNull(),
    deduplicationKey: text("deduplication_key").notNull(),
    payload: jsonb("payload").$type<AppointmentReminderEmailPayload>().notNull(),
    attemptCount: integer("attempt_count").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    claimToken: varchar("claim_token"),
    firstAttemptAt: timestamp("first_attempt_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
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
    uniqueIndex("appointment_reminder_email_outbox_dedupe_key").on(t.deduplicationKey),
    index("appointment_reminder_email_outbox_due_idx")
      .on(t.sentAt, t.cancelledAt, t.failedAt, t.nextAttemptAt, t.claimedAt),
    index("appointment_reminder_email_outbox_org_created_idx")
      .on(t.organizationId, t.createdAt),
    check("appointment_reminder_email_outbox_attempt_count_chk", sql`${t.attemptCount} >= 0`),
    check("appointment_reminder_email_outbox_revision_chk", sql`${t.appointmentRevision} > 0`),
    check("appointment_reminder_email_outbox_reconciled_outcome_chk",
      sql`${t.reconciledOutcome} is null or ${t.reconciledOutcome} in ('delivered', 'not_delivered')`),
  ],
);

export const insertAppointmentSchema = createInsertSchema(appointmentsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertAppointment = z.infer<typeof insertAppointmentSchema>;
export type Appointment = typeof appointmentsTable.$inferSelect;
export type AppointmentParticipant = typeof appointmentParticipantsTable.$inferSelect;
export type AppointmentReminderPreference = typeof appointmentReminderPreferencesTable.$inferSelect;
export type AppointmentReminderEmailOutbox = typeof appointmentReminderEmailOutboxTable.$inferSelect;
