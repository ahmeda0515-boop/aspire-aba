import { pgTable, serial, text, date, integer, timestamp, varchar, index } from "drizzle-orm/pg-core";
import { usersTable } from "./auth";
import { clientsTable } from "./clients";
import { organizationsTable } from "./organizations";

export const vbmappAssessmentsTable = pgTable("vbmapp_assessments", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id")
    .notNull()
    .references(() => organizationsTable.id, { onDelete: "cascade" }),
  learnerId: integer("learner_id")
    .notNull()
    .references(() => clientsTable.id, { onDelete: "cascade" }),
  assessorId: varchar("assessor_id")
    .notNull()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  assessmentDate: date("assessment_date", { mode: "string" }).notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
}, (t) => [
  index("vbmapp_assessments_organization_idx").on(t.organizationId),
]);

// One row per domain per assessment — 16 domains × 3 levels
export const vbmappDomainScoresTable = pgTable("vbmapp_domain_scores", {
  id: serial("id").primaryKey(),
  assessmentId: integer("assessment_id")
    .notNull()
    .references(() => vbmappAssessmentsTable.id, { onDelete: "cascade" }),
  domain: text("domain").notNull(), // e.g. "mand", "tact", ...
  level1: integer("level1").notNull().default(0), // 0-5
  level2: integer("level2").notNull().default(0),
  level3: integer("level3").notNull().default(0),
});

export type VbmappAssessment = typeof vbmappAssessmentsTable.$inferSelect;
export type VbmappDomainScore = typeof vbmappDomainScoresTable.$inferSelect;
