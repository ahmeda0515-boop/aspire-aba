import { pgTable, serial, text, boolean, timestamp, integer, index } from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";

export const programTemplatesTable = pgTable("program_templates", {
  id: serial("id").primaryKey(),
  /**
   * Tenant owner. NULL means a global, built-in curriculum template that is
   * visible to every organization (see isBuiltIn). Organization-created
   * templates carry the owning organizationId and are tenant-isolated.
   */
  organizationId: integer("organization_id").references(
    () => organizationsTable.id,
    { onDelete: "cascade" },
  ),
  name: text("name").notNull(),
  category: text("category").notNull().default("other"),
  method: text("method").notNull().default("DTT"),
  description: text("description").notNull().default(""),
  notes: text("notes"),
  isActive: boolean("is_active").notNull().default(true),
  // Curriculum library fields
  curriculum: text("curriculum"),          // e.g. 'VB-MAPP', 'ABLLS-R', 'AFLS', 'EIBI', 'Life Skills', 'Custom'
  skillArea: text("skill_area"),           // sub-group within curriculum (e.g. 'Mand', 'Tact')
  targetBehavior: text("target_behavior"), // what the learner will do
  teachingProcedure: text("teaching_procedure"), // how to deliver the program
  materials: text("materials"),            // items / equipment needed
  isBuiltIn: boolean("is_built_in").notNull().default(false), // true = system-seeded (global)
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  index("program_templates_organization_idx").on(t.organizationId),
]);

export type ProgramTemplate = typeof programTemplatesTable.$inferSelect;
export type NewProgramTemplate = typeof programTemplatesTable.$inferInsert;
