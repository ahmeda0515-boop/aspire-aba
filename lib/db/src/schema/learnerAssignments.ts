import {
  pgTable, integer, varchar, timestamp, primaryKey, serial, text, jsonb, index,
} from "drizzle-orm/pg-core";
import { usersTable } from "./auth";
import { clientsTable } from "./clients";
import { organizationsTable } from "./organizations";

export const learnerAssignmentsTable = pgTable(
  "learner_assignments",
  {
    learnerId: integer("learner_id")
      .notNull()
      .references(() => clientsTable.id, { onDelete: "cascade" }),
    therapistId: varchar("therapist_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.learnerId, t.therapistId] })],
);

export type LearnerAssignment = typeof learnerAssignmentsTable.$inferSelect;

/**
 * Tenant-clinical audit history for learner-to-BT access changes.
 *
 * This intentionally does not use organization_audit, which is visible to
 * platform operators and must never contain learner/clinical identifiers.
 */
export const learnerAssignmentAuditTable = pgTable(
  "learner_assignment_audit",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    learnerId: integer("learner_id")
      .references(() => clientsTable.id, { onDelete: "set null" }),
    actorUserId: varchar("actor_user_id")
      .references(() => usersTable.id, { onDelete: "set null" }),
    eventType: text("event_type").notNull(),
    beforeState: jsonb("before_state"),
    afterState: jsonb("after_state"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("learner_assignment_audit_org_idx").on(table.organizationId),
    index("learner_assignment_audit_learner_idx").on(table.learnerId),
    index("learner_assignment_audit_created_idx").on(table.createdAt),
  ],
);

export type LearnerAssignmentAudit = typeof learnerAssignmentAuditTable.$inferSelect;
