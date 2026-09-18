import { pgTable, serial, text, date, timestamp, integer, varchar, uniqueIndex, index } from "drizzle-orm/pg-core";
import { usersTable } from "./auth";
import { clientsTable } from "./clients";
import { organizationsTable } from "./organizations";

export const programsTable = pgTable("programs", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id")
    .notNull()
    .references(() => organizationsTable.id, { onDelete: "cascade" }),
  learnerId: integer("learner_id")
    .notNull()
    .references(() => clientsTable.id, { onDelete: "cascade" }),
  therapistId: varchar("therapist_id")
    .notNull()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  domain: text("domain"),                   // e.g. "Mand", "Tact", "Listener Responding"
  targetDescription: text("target_description"),
  promptLevel: text("prompt_level"),        // full_physical | partial_physical | gestural | modeling | verbal | none
  masteryCriteria: text("mastery_criteria"),
  masteryPct: integer("mastery_pct"),          // e.g. 80 (percent correct required)
  masterySessions: integer("mastery_sessions"), // e.g. 3 (consecutive sessions required)
  phase: text("phase"),                     // acquisition | fluency | maintenance | generalization
  status: text("status").notNull().default("active"), // active | mastered | on_hold | discontinued
  notes: text("notes"),
  startDate: date("start_date", { mode: "string" }),
  masteredDate: date("mastered_date", { mode: "string" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
}, (t) => [
  index("programs_organization_idx").on(t.organizationId),
]);

export type Program = typeof programsTable.$inferSelect;

// Trial-by-trial data for each ABA program session
export const programTrialsTable = pgTable("program_trials", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id")
    .notNull()
    .references(() => organizationsTable.id, { onDelete: "cascade" }),
  programId: integer("program_id")
    .notNull()
    .references(() => programsTable.id, { onDelete: "cascade" }),
  learnerId: integer("learner_id")
    .notNull()
    .references(() => clientsTable.id, { onDelete: "cascade" }),
  therapistId: varchar("therapist_id")
    .notNull()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  sessionDate: date("session_date", { mode: "string" }).notNull(),
  correct: integer("correct").notNull().default(0),
  incorrect: integer("incorrect").notNull().default(0),
  prompted: integer("prompted").notNull().default(0),
  notes: text("notes"),
  /**
   * Client-generated idempotency key (from the offline queue localId).
   * The server uses this to de-duplicate retries caused by an app crash
   * mid-sync: a second POST with the same key returns the already-saved trial
   * instead of inserting a duplicate.  Nullable so existing rows are unaffected.
   */
  idempotencyKey: varchar("idempotency_key", { length: 128 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
}, (t) => [
  // NULL idempotencyKey rows are always distinct in PostgreSQL unique indexes,
  // so this safely de-duplicates retries without affecting rows that pre-date
  // the offline-queue feature (which have NULL idempotencyKey).
  uniqueIndex("program_trials_idempotency_key_therapist_unique")
    .on(t.therapistId, t.idempotencyKey),
  index("program_trials_organization_idx").on(t.organizationId),
]);

export type ProgramTrial = typeof programTrialsTable.$inferSelect;
