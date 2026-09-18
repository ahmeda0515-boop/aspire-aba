import {
  pgTable,
  serial,
  integer,
  varchar,
  jsonb,
  timestamp,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./auth";
import { clientsTable } from "./clients";
import { organizationsTable } from "./organizations";

/**
 * Durable idempotency receipt for a structured ITP import.
 *
 * Only sanitized result metadata (record ids, booleans, and decision counts) is
 * retained. Source objectives, rejected/deferred clinical text, and the raw
 * draft must never be written to this table.
 */
export const itpImportBatchesTable = pgTable("itp_import_batches", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id")
    .notNull()
    .references(() => organizationsTable.id, { onDelete: "cascade" }),
  actorUserId: varchar("actor_user_id")
    .notNull()
    .references(() => usersTable.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  learnerId: integer("learner_id")
    .references(() => clientsTable.id, { onDelete: "set null" }),
  resultMetadata: jsonb("result_metadata").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("itp_import_batches_org_idempotency_unique")
    .on(t.organizationId, t.idempotencyKey),
  index("itp_import_batches_org_idx").on(t.organizationId),
]);

export const insertItpImportBatchSchema = createInsertSchema(itpImportBatchesTable).omit({
  id: true,
  createdAt: true,
});
export type InsertItpImportBatch = z.infer<typeof insertItpImportBatchSchema>;
export type ItpImportBatch = typeof itpImportBatchesTable.$inferSelect;