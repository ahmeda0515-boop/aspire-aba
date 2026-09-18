ALTER TABLE "appointments"
  ADD COLUMN IF NOT EXISTS "reminder_revision" integer NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE "appointments"
  DROP CONSTRAINT IF EXISTS "appointments_reminder_revision_chk";
--> statement-breakpoint
ALTER TABLE "appointments"
  ADD CONSTRAINT "appointments_reminder_revision_chk" CHECK ("reminder_revision" > 0);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "appointment_reminder_preferences" (
  "organization_id" integer PRIMARY KEY NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "enabled" boolean DEFAULT false NOT NULL,
  "lead_minutes" integer DEFAULT 60 NOT NULL,
  "updated_by_user_id" varchar REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "appointment_reminder_preferences_lead_minutes_chk"
    CHECK ("lead_minutes" BETWEEN 5 AND 10080)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "appointment_reminder_email_outbox" (
  "id" serial PRIMARY KEY NOT NULL,
  "organization_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "appointment_id" integer REFERENCES "appointments"("id") ON DELETE set null,
  "appointment_revision" integer NOT NULL,
  "recipient_user_id" varchar REFERENCES "users"("id") ON DELETE set null,
  "recipient_email" varchar,
  "scheduled_for" timestamp with time zone NOT NULL,
  "deduplication_key" text NOT NULL,
  "payload" jsonb NOT NULL,
  "attempt_count" integer DEFAULT 0 NOT NULL,
  "next_attempt_at" timestamp with time zone NOT NULL,
  "claimed_at" timestamp with time zone,
  "claim_token" varchar,
  "first_attempt_at" timestamp with time zone,
  "sent_at" timestamp with time zone,
  "cancelled_at" timestamp with time zone,
  "failed_at" timestamp with time zone,
  "provider_message_id" varchar,
  "last_error" text,
  "reconciliation_required" boolean DEFAULT false NOT NULL,
  "reconciled_outcome" text,
  "reconciled_at" timestamp with time zone,
  "reconciled_by_user_id" varchar REFERENCES "users"("id") ON DELETE set null,
  "reconciliation_note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "appointment_reminder_email_outbox_attempt_count_chk" CHECK ("attempt_count" >= 0),
  CONSTRAINT "appointment_reminder_email_outbox_revision_chk" CHECK ("appointment_revision" > 0),
  CONSTRAINT "appointment_reminder_email_outbox_reconciled_outcome_chk"
    CHECK ("reconciled_outcome" IS NULL OR "reconciled_outcome" IN ('delivered','not_delivered'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "appointment_reminder_email_outbox_dedupe_key"
  ON "appointment_reminder_email_outbox" ("deduplication_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "appointment_reminder_email_outbox_due_idx"
  ON "appointment_reminder_email_outbox" ("sent_at", "cancelled_at", "failed_at", "next_attempt_at", "claimed_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "appointment_reminder_email_outbox_org_created_idx"
  ON "appointment_reminder_email_outbox" ("organization_id", "created_at");