import { sql } from 'drizzle-orm';
import { date, index, jsonb, pgTable, timestamp, varchar } from 'drizzle-orm/pg-core';
import { createInsertSchema } from 'drizzle-zod';
import { z } from 'zod/v4';

// (IMPORTANT) This table is mandatory for Replit Auth, don't drop it.
export const sessionsTable = pgTable(
  'sessions',
  {
    sid: varchar('sid').primaryKey(),
    sess: jsonb('sess').notNull(),
    expire: timestamp('expire').notNull(),
  },
  (table) => [index('IDX_session_expire').on(table.expire)],
);

// (IMPORTANT) This table is mandatory for Replit Auth, don't drop it.
export const usersTable = pgTable('users', {
  id: varchar('id')
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  email: varchar('email').unique(),
  firstName: varchar('first_name'),
  lastName: varchar('last_name'),
  profileImageUrl: varchar('profile_image_url'),
  // role: admin | bcba | rbt  (default bcba, first user should be promoted to admin)
  role: varchar('role').notNull().default('bcba'),
  // btLevel: '1' | '2' | null  — only relevant for rbt role; set by admin
  btLevel: varchar('bt_level'),
  // credentialNumber: staff credential / certification identifier (e.g. RBT ID)
  credentialNumber: varchar('credential_number'),
  // credentialExpiresOn: calendar date the credential expires (YYYY-MM-DD)
  credentialExpiresOn: date('credential_expires_on', { mode: 'string' }),
  // status: 'active' | 'pending' | 'deactivated'
  status: varchar('status').notNull().default('active'),
  /**
   * Timestamp of the latest successful Clerk identity sync. Missing readable
   * identity retries immediately; complete profiles refresh on a bounded TTL.
   */
  clerkIdentitySyncedAt: timestamp('clerk_identity_synced_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export type UpsertUser = typeof usersTable.$inferInsert;
export type User = typeof usersTable.$inferSelect;

// Whitelist of fields callers may set when creating/updating a user via the
// team compliance flows. Identity fields (email, names, image) and the primary
// key are provisioned from the authenticated identity, never the client.
export const insertUserSchema = createInsertSchema(usersTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertUser = z.infer<typeof insertUserSchema>;
