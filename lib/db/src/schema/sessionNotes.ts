import { pgTable, serial, text, varchar, date, timestamp, integer, boolean, unique, index, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./auth";
import { clientsTable } from "./clients";
import { organizationsTable } from "./organizations";
import { appointmentsTable } from "./appointments";

export const sessionNotesTable = pgTable(
  "session_notes",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    clientId: integer("client_id")
      .notNull()
      .references(() => clientsTable.id, { onDelete: "cascade" }),
    therapistId: varchar("therapist_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    /**
     * The appointment selected for this note.  The appointment relationship is
     * tenant/learner/provider validated by the API before it is stored.
     * Submitted notes also retain an end-time snapshot below so appointment
     * edits cannot rewrite the historical late/on-time result.
     */
    appointmentId: integer("appointment_id")
      .references(() => appointmentsTable.id, { onDelete: "set null" }),
    // Snapshot the tenant role at time of service so later promotions or role
    // changes cannot rewrite the historical meaning of clinic reports.
    authorRole: varchar("author_role"),
    sessionDate: date("session_date", { mode: "string" }).notNull(),
    content: text("content").notNull().default(""),
    targetsAddressed: text("targets_addressed"),
    nextSteps: text("next_steps"),
    /**
     * Idempotency key supplied by the mobile offline queue.
     * Allows the server to detect and discard duplicate submissions
     * caused by a mid-sync app kill followed by a retry on next launch.
     */
    idempotencyKey: varchar("idempotency_key", { length: 128 }),
    billingCodes: text("billing_codes"), // JSON array, e.g. '["97155","97156"]'
    durationMinutes: integer("duration_minutes"),
    signature: text("signature"),        // base64 data URL of therapist's drawn signature
    /**
     * Workflow state for newly-created notes. This is intentionally nullable:
     * rows written before the documentation workflow was introduced are legacy
     * records and must remain readable/editable without being retroactively
     * blocked by the new BT/RBT completion rule.
     */
    status: varchar("status"),
    /**
     * Set only by the server on the first transition to submitted.  A null
     * value on a legacy row means submission timing is unknown.
     */
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    /** Appointment end captured at first submission; never recalculated. */
    appointmentEndAtSnapshot: timestamp("appointment_end_at_snapshot", { withTimezone: true }),
    /**
     * Immutable late determination made against submittedAt and the captured
     * appointment end. Null means unlinked/legacy/otherwise unknown.
     */
    isLate: boolean("is_late"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  // Uniqueness is scoped per-therapist so that:
  //  1. Two different therapists can never share/collide on the same key.
  //  2. A global key lookup cannot expose another therapist's notes.
  (t) => [
    unique("session_notes_idempotency_key_therapist_unique").on(t.idempotencyKey, t.therapistId),
    index("session_notes_organization_idx").on(t.organizationId),
    index("session_notes_org_client_date_idx").on(t.organizationId, t.clientId, t.sessionDate),
    index("session_notes_appointment_idx").on(t.organizationId, t.appointmentId),
    index("session_notes_late_idx").on(t.organizationId, t.isLate),
    check("session_notes_duration_minutes_check", sql`${t.durationMinutes} IS NULL OR ${t.durationMinutes} > 0`),
  ],
);

export const insertSessionNoteSchema = createInsertSchema(sessionNotesTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertSessionNote = z.infer<typeof insertSessionNoteSchema>;
export type SessionNote = typeof sessionNotesTable.$inferSelect;
