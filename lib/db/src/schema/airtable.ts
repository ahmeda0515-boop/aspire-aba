import { pgTable, serial, integer, text, date, numeric, boolean, timestamp, jsonb, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { organizationsTable } from "./organizations";

/**
 * Remembers which Portia record each Airtable record maps to, so repeated
 * syncs update instead of duplicating, and the one-time client matches made by
 * an administrator are reused.
 *
 * entityType: learner | authorization | supervision
 * localId: the Portia row id as text; null when the record is ignored.
 * settings: per-record choices, e.g. { serviceCode } for an authorization.
 */
export const airtableLinksTable = pgTable("airtable_links", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id")
    .notNull()
    .references(() => organizationsTable.id, { onDelete: "cascade" }),
  entityType: text("entity_type").notNull(),
  airtableRecordId: text("airtable_record_id").notNull(),
  localId: text("local_id"),
  ignored: boolean("ignored").notNull().default(false),
  settings: jsonb("settings"),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (t) => [
  uniqueIndex("airtable_links_org_entity_record_unique").on(t.organizationId, t.entityType, t.airtableRecordId),
  index("airtable_links_org_entity_local_idx").on(t.organizationId, t.entityType, t.localId),
  check("airtable_links_entity_type_check", sql`${t.entityType} IN ('learner', 'authorization', 'supervision')`),
]);

/**
 * Staff roster and credentials as kept in Airtable (ACCS OPERATIONS → Staff).
 * Independent of Portia accounts: a row is matched to a Portia member by email
 * when one exists.
 */
export const staffRosterTable = pgTable("staff_roster", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id")
    .notNull()
    .references(() => organizationsTable.id, { onDelete: "cascade" }),
  airtableRecordId: text("airtable_record_id").notNull(),
  name: text("name").notNull(),
  email: text("email"),
  role: text("role"), // QSP | BCBA | Level I | Level II | Level III | Admin
  status: text("status"), // Active | Onboarding | Inactive
  hireDate: date("hire_date", { mode: "string" }),
  backgroundStudyStatus: text("background_study_status"),
  backgroundStudyDate: date("background_study_date", { mode: "string" }),
  cprExpiresOn: date("cpr_expires_on", { mode: "string" }),
  firstAidExpiresOn: date("first_aid_expires_on", { mode: "string" }),
  annualTrainingHours: numeric("annual_training_hours", { precision: 7, scale: 2 }),
  providesObservationDirection: boolean("provides_observation_direction").notNull().default(false),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (t) => [
  uniqueIndex("staff_roster_org_record_unique").on(t.organizationId, t.airtableRecordId),
  index("staff_roster_org_email_idx").on(t.organizationId, t.email),
]);

export type AirtableLink = typeof airtableLinksTable.$inferSelect;
export type StaffRosterEntry = typeof staffRosterTable.$inferSelect;
