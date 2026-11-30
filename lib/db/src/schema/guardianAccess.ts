import { pgTable, serial, integer, text, varchar, timestamp, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { organizationsTable } from "./organizations";
import { clientsTable } from "./clients";
import { usersTable } from "./auth";

/**
 * Family portal access.
 *
 * A guardian is NOT an organization member: they have no membership row, so
 * every clinical route (requireTenant) rejects them. Their only access is via
 * an active row here, granted per learner by a BCBA or administrator.
 *
 * The grant names an email. The first time a signed-in user whose verified
 * Clerk email matches opens the portal, the row is bound to that user
 * (userId, claimedAt) and from then on only that user can use it. Revoking
 * keeps the row for history; granting again creates a new row.
 */
export const guardianAccessTable = pgTable("guardian_access", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id")
    .notNull()
    .references(() => organizationsTable.id, { onDelete: "cascade" }),
  learnerId: integer("learner_id")
    .notNull()
    .references(() => clientsTable.id, { onDelete: "cascade" }),
  /** Normalized (trimmed, lower-case) email the grant was issued to. */
  email: text("email").notNull(),
  guardianName: text("guardian_name"),
  relationship: text("relationship"),
  userId: varchar("user_id").references(() => usersTable.id, { onDelete: "set null" }),
  status: text("status").notNull().default("active"),
  grantedById: varchar("granted_by_id").references(() => usersTable.id, { onDelete: "set null" }),
  grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
  lastViewedAt: timestamp("last_viewed_at", { withTimezone: true }),
  revokedById: varchar("revoked_by_id").references(() => usersTable.id, { onDelete: "set null" }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
}, (t) => [
  index("guardian_access_org_learner_idx").on(t.organizationId, t.learnerId),
  index("guardian_access_user_idx").on(t.userId),
  index("guardian_access_email_idx").on(t.email),
  uniqueIndex("guardian_access_active_learner_email_unique")
    .on(t.learnerId, t.email)
    .where(sql`${t.status} = 'active'`),
  check("guardian_access_status_check", sql`${t.status} IN ('active', 'revoked')`),
  check("guardian_access_email_check", sql`${t.email} = lower(trim(${t.email})) AND length(${t.email}) > 3`),
]);

export type GuardianAccess = typeof guardianAccessTable.$inferSelect;
