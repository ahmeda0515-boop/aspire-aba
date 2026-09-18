import {
  check,
  date,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { clientsTable } from "./clients";
import { organizationsTable } from "./organizations";

export const serviceAuthorizationsTable = pgTable(
  "service_authorizations",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    learnerId: integer("learner_id")
      .notNull()
      .references(() => clientsTable.id, { onDelete: "cascade" }),
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }).notNull(),
    serviceCode: text("service_code").notNull(),
    approvedUnits: integer("approved_units").notNull(),
    unitMinutes: integer("unit_minutes").notNull().default(15),
    payerReference: text("payer_reference"),
    remainingUnitWarningThreshold: integer("remaining_unit_warning_threshold").notNull().default(0),
    expirationDaysWarningThreshold: integer("expiration_days_warning_threshold").notNull().default(0),
    status: text("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("service_authorizations_org_learner_idx").on(t.organizationId, t.learnerId),
    index("service_authorizations_org_status_idx").on(t.organizationId, t.status),
    index("service_authorizations_learner_period_idx").on(t.learnerId, t.startDate, t.endDate),
    check("service_authorizations_dates_check", sql`${t.endDate} >= ${t.startDate}`),
    check("service_authorizations_approved_units_check", sql`${t.approvedUnits} > 0`),
    check("service_authorizations_unit_minutes_check", sql`${t.unitMinutes} > 0`),
    check("service_authorizations_remaining_warning_check", sql`${t.remainingUnitWarningThreshold} >= 0`),
    check("service_authorizations_expiration_warning_check", sql`${t.expirationDaysWarningThreshold} >= 0`),
    check("service_authorizations_status_check", sql`${t.status} in ('active', 'archived')`),
    check("service_authorizations_service_code_check", sql`length(trim(${t.serviceCode})) > 0`),
  ],
);

export const insertServiceAuthorizationSchema = createInsertSchema(serviceAuthorizationsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertServiceAuthorization = z.infer<typeof insertServiceAuthorizationSchema>;
export type ServiceAuthorization = typeof serviceAuthorizationsTable.$inferSelect;