ALTER TABLE "session_notes"
  ADD COLUMN IF NOT EXISTS "duration_minutes" integer;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "session_notes"
    ADD CONSTRAINT "session_notes_duration_minutes_check"
    CHECK ("duration_minutes" IS NULL OR "duration_minutes" > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "service_authorizations" (
  "id" serial PRIMARY KEY NOT NULL,
  "organization_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "learner_id" integer NOT NULL REFERENCES "clients"("id") ON DELETE cascade,
  "start_date" date NOT NULL,
  "end_date" date NOT NULL,
  "service_code" text NOT NULL,
  "approved_units" integer NOT NULL,
  "unit_minutes" integer DEFAULT 15 NOT NULL,
  "payer_reference" text,
  "remaining_unit_warning_threshold" integer DEFAULT 0 NOT NULL,
  "expiration_days_warning_threshold" integer DEFAULT 0 NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "service_authorizations_dates_check" CHECK ("end_date" >= "start_date"),
  CONSTRAINT "service_authorizations_approved_units_check" CHECK ("approved_units" > 0),
  CONSTRAINT "service_authorizations_unit_minutes_check" CHECK ("unit_minutes" > 0),
  CONSTRAINT "service_authorizations_remaining_warning_check" CHECK ("remaining_unit_warning_threshold" >= 0),
  CONSTRAINT "service_authorizations_expiration_warning_check" CHECK ("expiration_days_warning_threshold" >= 0),
  CONSTRAINT "service_authorizations_status_check" CHECK ("status" in ('active', 'archived')),
  CONSTRAINT "service_authorizations_service_code_check" CHECK (length(trim("service_code")) > 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_authorizations_org_learner_idx"
  ON "service_authorizations" ("organization_id", "learner_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_authorizations_org_status_idx"
  ON "service_authorizations" ("organization_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_authorizations_learner_period_idx"
  ON "service_authorizations" ("learner_id", "start_date", "end_date");