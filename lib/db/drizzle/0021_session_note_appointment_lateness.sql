ALTER TABLE "session_notes"
  ADD COLUMN IF NOT EXISTS "appointment_id" integer,
  ADD COLUMN IF NOT EXISTS "submitted_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "appointment_end_at_snapshot" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "is_late" boolean;

DO $$
BEGIN
  ALTER TABLE "session_notes"
    ADD CONSTRAINT "session_notes_appointment_id_fk"
    FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id")
    ON DELETE SET NULL;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS "session_notes_appointment_idx"
  ON "session_notes" ("organization_id", "appointment_id");
CREATE INDEX IF NOT EXISTS "session_notes_late_idx"
  ON "session_notes" ("organization_id", "is_late");