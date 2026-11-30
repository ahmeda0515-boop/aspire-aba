-- Airtable sync: learner operational fields, staff roster, and record links.
-- Additive; no existing data changes.
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "client_status" text;
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "service_start_date" date;
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "service_setting" text;
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "transportation_needed" boolean;
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "dietary_form_on_file" boolean;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "airtable_links" (
  "id" serial PRIMARY KEY,
  "organization_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "entity_type" text NOT NULL,
  "airtable_record_id" text NOT NULL,
  "local_id" text,
  "ignored" boolean NOT NULL DEFAULT false,
  "settings" jsonb,
  "last_synced_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "airtable_links_entity_type_check" CHECK ("entity_type" IN ('learner', 'authorization', 'supervision'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "airtable_links_org_entity_record_unique" ON "airtable_links" ("organization_id", "entity_type", "airtable_record_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "airtable_links_org_entity_local_idx" ON "airtable_links" ("organization_id", "entity_type", "local_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "staff_roster" (
  "id" serial PRIMARY KEY,
  "organization_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "airtable_record_id" text NOT NULL,
  "name" text NOT NULL,
  "email" text,
  "role" text,
  "status" text,
  "hire_date" date,
  "background_study_status" text,
  "background_study_date" date,
  "cpr_expires_on" date,
  "first_aid_expires_on" date,
  "annual_training_hours" numeric(7, 2),
  "provides_observation_direction" boolean NOT NULL DEFAULT false,
  "last_synced_at" timestamp with time zone NOT NULL DEFAULT now(),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "staff_roster_org_record_unique" ON "staff_roster" ("organization_id", "airtable_record_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_roster_org_email_idx" ON "staff_roster" ("organization_id", "email");
