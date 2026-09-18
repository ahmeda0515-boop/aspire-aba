ALTER TABLE "appointments"
  ADD COLUMN IF NOT EXISTS "recurrence_weekdays" jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE "appointments"
  DROP CONSTRAINT IF EXISTS "appointments_recurrence_weekdays_chk";
--> statement-breakpoint
ALTER TABLE "appointments"
  ADD CONSTRAINT "appointments_recurrence_weekdays_chk"
  CHECK (jsonb_typeof("recurrence_weekdays") = 'array'
    AND jsonb_array_length("recurrence_weekdays") BETWEEN 0 AND 7
    AND "recurrence_weekdays" <@ '[0,1,2,3,4,5,6]'::jsonb);
