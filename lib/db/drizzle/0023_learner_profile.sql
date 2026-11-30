-- Learner payer, guardian and EIDBI compliance profile.
-- Additive and non-destructive: every column is nullable, nothing is backfilled.
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "ma_member_id" text;
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "primary_payer" text;
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "secondary_payer" text;
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "secondary_member_id" text;
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "guardian_name" text;
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "guardian_relationship" text;
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "guardian_phone" text;
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "guardian_email" text;
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "preferred_language" text;
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "cmde_date" date;
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "cmde_provider" text;
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "itp_effective_date" date;
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "consent_signed_date" date;
--> statement-breakpoint
ALTER TABLE "clients" DROP CONSTRAINT IF EXISTS "clients_preferred_language_check";
--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_preferred_language_check"
  CHECK ("preferred_language" IS NULL OR "preferred_language" IN ('english', 'somali', 'spanish', 'other'));
