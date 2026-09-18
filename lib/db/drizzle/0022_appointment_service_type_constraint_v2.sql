ALTER TABLE "appointments"
  DROP CONSTRAINT IF EXISTS "appointments_service_type_chk";
--> statement-breakpoint
ALTER TABLE "appointments"
  DROP CONSTRAINT IF EXISTS "appointments_service_type_v2_chk";
--> statement-breakpoint
ALTER TABLE "appointments"
  ADD CONSTRAINT "appointments_service_type_v2_chk"
  CHECK ("service_type" IN (
    'direct_therapy',
    'bcba_supervision',
    'caregiver_training',
    'assessment',
    'treatment_planning',
    'team_meeting',
    'observation',
    'direction',
    'other'
  ));