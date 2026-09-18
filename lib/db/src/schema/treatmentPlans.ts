import { pgTable, serial, text, date, integer, timestamp, uniqueIndex, index, jsonb } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./auth";
import { clientsTable } from "./clients";
import { organizationsTable } from "./organizations";

export const treatmentPlansTable = pgTable("treatment_plans", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id")
    .notNull()
    .references(() => organizationsTable.id, { onDelete: "cascade" }),
  learnerId: integer("learner_id")
    .notNull()
    .references(() => clientsTable.id, { onDelete: "cascade" }),
  createdById: text("created_by_id")
    .notNull()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  version: integer("version").notNull().default(1),
  status: text("status").notNull().default("draft"), // draft | ready_for_review | approved | superseded
  assignedBcbaId: text("assigned_bcba_id")
    .references(() => usersTable.id, { onDelete: "set null" }),
  effectiveDate: date("effective_date", { mode: "string" }).notNull(),
  reviewDate: date("review_date", { mode: "string" }),
  renewalDate: date("renewal_date", { mode: "string" }),
  approvedById: text("approved_by_id")
    .references(() => usersTable.id, { onDelete: "set null" }),
  approvedByName: text("approved_by_name"),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  approvalSignature: text("approval_signature"),
  longTermGoals: text("long_term_goals"),
  behaviorTargets: text("behavior_targets"),
  teachingMethods: text("teaching_methods"),
  reinforcementStrategies: text("reinforcement_strategies"),
  dataCollectionMethod: text("data_collection_method"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
}, (t) => [
  // Ensures no two plans for the same learner share a version number
  uniqueIndex("treatment_plans_learner_version_uidx").on(t.learnerId, t.version),
  // Ensures at most one approved plan per learner (partial unique index)
  uniqueIndex("treatment_plans_learner_approved_uidx")
    .on(t.learnerId)
    .where(sql`${t.status} = 'approved'`),
  index("treatment_plans_organization_idx").on(t.organizationId),
]);

export const treatmentPlanObjectivesTable = pgTable("treatment_plan_objectives", {
  id: serial("id").primaryKey(),
  planId: integer("plan_id")
    .notNull()
    .references(() => treatmentPlansTable.id, { onDelete: "cascade" }),
  objective: text("objective").notNull(),
  targetBehavior: text("target_behavior"),
  masteryNotes: text("mastery_notes"),
  status: text("status").notNull().default("active"), // active | mastered | discontinued
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

/** Append-only lifecycle audit trail. Application routes never update/delete it. */
export const treatmentPlanEventsTable = pgTable("treatment_plan_events", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id")
    .notNull()
    .references(() => organizationsTable.id, { onDelete: "cascade" }),
  planId: integer("plan_id")
    .references(() => treatmentPlansTable.id, { onDelete: "set null" }),
  actorUserId: text("actor_user_id")
    .references(() => usersTable.id, { onDelete: "set null" }),
  actorName: text("actor_name").notNull(),
  eventType: text("event_type").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("treatment_plan_events_plan_idx").on(t.planId),
  index("treatment_plan_events_organization_idx").on(t.organizationId),
]);

export type TreatmentPlan = typeof treatmentPlansTable.$inferSelect;
export type TreatmentPlanObjective = typeof treatmentPlanObjectivesTable.$inferSelect;
export type TreatmentPlanEvent = typeof treatmentPlanEventsTable.$inferSelect;
