import { pgTable, serial, varchar, integer, text, timestamp, date, numeric, index } from "drizzle-orm/pg-core";
import { usersTable } from "./auth";
import { organizationsTable } from "./organizations";

/**
 * EIDBI 1:16 Supervision Mandate
 *
 * Minnesota EIDBI regulations require 1 hour of qualified supervisor (BCBA) time
 * for every 16 hours of direct EIDBI services delivered by a practitioner.
 *
 * Two tables:
 *  1. eidbi_direct_hours  — manual entry of direct-service hours per therapist per period
 *  2. eidbi_supervision_logs — supervision sessions the BCBA provided to a therapist
 */

export const eidbiDirectHoursTable = pgTable("eidbi_direct_hours", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id")
    .notNull()
    .references(() => organizationsTable.id, { onDelete: "cascade" }),
  therapistId: varchar("therapist_id")
    .notNull()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  loggedById: varchar("logged_by_id")
    .notNull()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  periodStart: date("period_start", { mode: "string" }).notNull(),
  periodEnd: date("period_end", { mode: "string" }).notNull(),
  directHours: numeric("direct_hours", { precision: 6, scale: 2 }).notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
}, (t) => [
  index("eidbi_direct_hours_organization_idx").on(t.organizationId),
]);

export const eidbiSupervisionLogsTable = pgTable("eidbi_supervision_logs", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id")
    .notNull()
    .references(() => organizationsTable.id, { onDelete: "cascade" }),
  supervisorId: varchar("supervisor_id")
    .notNull()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  superviseeId: varchar("supervisee_id")
    .notNull()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  supervisionDate: date("supervision_date", { mode: "string" }).notNull(),
  durationMinutes: integer("duration_minutes").notNull(), // stored in minutes, displayed as hours
  supervisionType: varchar("supervision_type").notNull().default("individual"),
  // individual | group | direct_observation | case_review | phone_consultation
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
}, (t) => [
  index("eidbi_supervision_logs_organization_idx").on(t.organizationId),
]);

export type EidbiDirectHours = typeof eidbiDirectHoursTable.$inferSelect;
export type EidbiSupervisionLog = typeof eidbiSupervisionLogsTable.$inferSelect;
