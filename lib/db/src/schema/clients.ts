import { pgTable, serial, text, varchar, date, timestamp, integer, index, check, boolean } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./auth";
import { organizationsTable } from "./organizations";

export const clientsTable = pgTable("clients", {
  id: serial("id").primaryKey(),
  // Tenant owner. Backfilled to the default organization by migration; NOT NULL
  // is enforced at the end of the migration once every row has a value.
  organizationId: integer("organization_id")
    .notNull()
    .references(() => organizationsTable.id, { onDelete: "cascade" }),
  therapistId: varchar("therapist_id")
    .notNull()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  dateOfBirth: date("date_of_birth", { mode: "string" }),
  diagnosis: text("diagnosis"),
  notes: text("notes"),

  // Payer details used for billing. Hidden from RBTs (minimum necessary).
  maMemberId: text("ma_member_id"),
  primaryPayer: text("primary_payer"),
  secondaryPayer: text("secondary_payer"),
  secondaryMemberId: text("secondary_member_id"),

  // Guardian contact.
  guardianName: text("guardian_name"),
  guardianRelationship: text("guardian_relationship"),
  guardianPhone: text("guardian_phone"),
  guardianEmail: text("guardian_email"),
  preferredLanguage: text("preferred_language"), // english | somali | spanish | other

  // EIDBI compliance dates. Due dates are derived, never stored.
  cmdeDate: date("cmde_date", { mode: "string" }),
  cmdeProvider: text("cmde_provider"),
  itpEffectiveDate: date("itp_effective_date", { mode: "string" }),
  consentSignedDate: date("consent_signed_date", { mode: "string" }),

  // Operational fields synced from Airtable (ACCS OPERATIONS → Clients).
  clientStatus: text("client_status"), // active | intake | on_hold | discharged
  serviceStartDate: date("service_start_date", { mode: "string" }),
  serviceSetting: text("service_setting"), // center | home | community | hybrid
  transportationNeeded: boolean("transportation_needed"),
  dietaryFormOnFile: boolean("dietary_form_on_file"),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
}, (t) => [
  index("clients_organization_idx").on(t.organizationId),
  check(
    "clients_preferred_language_check",
    sql`${t.preferredLanguage} IS NULL OR ${t.preferredLanguage} IN ('english', 'somali', 'spanish', 'other')`,
  ),
]);

export const insertClientSchema = createInsertSchema(clientsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertClient = z.infer<typeof insertClientSchema>;
export type Client = typeof clientsTable.$inferSelect;
