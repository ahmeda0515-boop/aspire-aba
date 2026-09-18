import { pgTable, serial, varchar, text, timestamp, integer, uniqueIndex } from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";

/**
 * Clinic-level branding settings — now tenant-scoped.
 *
 * Each organization has at most one settings row (enforced by a unique index
 * on organizationId). The legacy single id=1 row is backfilled to the default
 * organization by migration. Callers must always upsert keyed by
 * organizationId, never a hard-coded id.
 */
export const clinicSettingsTable = pgTable("clinic_settings", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id")
    .notNull()
    .references(() => organizationsTable.id, { onDelete: "cascade" }),
  clinicName: varchar("clinic_name", { length: 255 }),
  /** Base64-encoded logo image (data URI prefix included) or a URL */
  logoData: text("logo_data"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
}, (t) => [
  uniqueIndex("clinic_settings_organization_unique").on(t.organizationId),
]);

export type ClinicSettings = typeof clinicSettingsTable.$inferSelect;
export type UpsertClinicSettings = typeof clinicSettingsTable.$inferInsert;
