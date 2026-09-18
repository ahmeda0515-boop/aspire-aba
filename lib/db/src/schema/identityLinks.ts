import { index, pgTable, timestamp, varchar } from "drizzle-orm/pg-core";
import { usersTable } from "./auth";

/**
 * Maps one or more Clerk identities to one stable Aspire user.
 *
 * A user may temporarily have both a Replit-managed Clerk identity and an
 * external Clerk identity during a controlled migration. Application-owned
 * organization, clinical, and audit relationships continue to reference the
 * stable users.id value rather than either Clerk subject.
 */
export const clerkUserIdentityLinksTable = pgTable(
  "clerk_user_identity_links",
  {
    clerkUserId: varchar("clerk_user_id").primaryKey(),
    userId: varchar("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    // legacy_claim | verified_email | provisioned | migration
    linkMethod: varchar("link_method").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("clerk_user_identity_links_user_idx").on(table.userId),
  ],
);

export type ClerkUserIdentityLink =
  typeof clerkUserIdentityLinksTable.$inferSelect;
