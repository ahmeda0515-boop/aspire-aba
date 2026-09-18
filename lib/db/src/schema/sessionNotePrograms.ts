import { pgTable, integer, timestamp, primaryKey } from "drizzle-orm/pg-core";
import { sessionNotesTable } from "./sessionNotes";
import { programsTable } from "./programs";

export const sessionNoteProgramsTable = pgTable(
  "session_note_programs",
  {
    noteId: integer("note_id")
      .notNull()
      .references(() => sessionNotesTable.id, { onDelete: "cascade" }),
    programId: integer("program_id")
      .notNull()
      .references(() => programsTable.id, { onDelete: "cascade" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.noteId, t.programId] })]
);
