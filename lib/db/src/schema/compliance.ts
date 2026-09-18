import { pgTable, serial, text, varchar, jsonb, timestamp, index, integer } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./auth";
import { organizationsTable } from "./organizations";

/**
 * Append-only audit log of staff compliance / access changes.
 *
 * Every row records who made a change (actor), who it affected (target),
 * display-name snapshots so history stays readable even if a user is later
 * renamed or removed, the event type, and before/after JSON snapshots of the
 * mutated fields. There is intentionally no update/delete API for these rows:
 * the table is immutable audit history.
 *
 * actor / target user references use ON DELETE SET NULL so that deleting a user
 * never destroys the audit trail — the display-name snapshot preserves who it was.
 * actorName / targetName are NOT NULL: callers must always supply a name snapshot
 * at write time (built from the live user row before the mutation).
 */
export const complianceAuditTable = pgTable("compliance_audit", {
  id: serial("id").primaryKey(),
  // Tenant scope. Backfilled to the default organization by migration.
  organizationId: integer("organization_id")
    .notNull()
    .references(() => organizationsTable.id, { onDelete: "cascade" }),
  actorUserId: varchar("actor_user_id").references(() => usersTable.id, {
    onDelete: "set null",
  }),
  /** Display name of the actor at the time of the event. Never null. */
  actorName: text("actor_name").notNull(),
  targetUserId: varchar("target_user_id").references(() => usersTable.id, {
    onDelete: "set null",
  }),
  /** Display name of the target at the time of the event. Never null. */
  targetName: text("target_name").notNull(),
  // eventType: role_change | level_change | credential_change | approval |
  // membership_authorization_approval | deactivation | reactivation
  eventType: text("event_type").notNull(),
  beforeState: jsonb("before_state"),
  afterState: jsonb("after_state"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("compliance_audit_target_idx").on(t.targetUserId),
  index("compliance_audit_created_at_idx").on(t.createdAt),
  index("compliance_audit_organization_idx").on(t.organizationId),
]);

export const insertComplianceAuditSchema = createInsertSchema(complianceAuditTable).omit({
  id: true,
  createdAt: true,
});
export type InsertComplianceAudit = z.infer<typeof insertComplianceAuditSchema>;
export type ComplianceAudit = typeof complianceAuditTable.$inferSelect;
