ALTER TABLE "appointments"
  ADD COLUMN IF NOT EXISTS "service_type" varchar(40) NOT NULL DEFAULT 'direct_therapy';
--> statement-breakpoint
ALTER TABLE "appointments"
  DROP CONSTRAINT IF EXISTS "appointments_service_type_chk";
--> statement-breakpoint
ALTER TABLE "appointments"
  ADD CONSTRAINT "appointments_service_type_chk"
  CHECK ("service_type" IN (
    'direct_therapy',
    'bcba_supervision',
    'caregiver_training',
    'assessment',
    'treatment_planning',
    'team_meeting',
    'other'
  ));