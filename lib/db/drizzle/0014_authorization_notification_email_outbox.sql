ALTER TABLE "authorization_notification_preferences"
  ADD COLUMN IF NOT EXISTS "immediate_email_enabled" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "authorization_notification_preferences"
  ADD COLUMN IF NOT EXISTS "daily_digest_email_enabled" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "authorization_notification_events"
  ADD COLUMN IF NOT EXISTS "email_delivery_version" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "authorization_notification_events"
    ADD CONSTRAINT "authorization_notification_events_email_delivery_version_check"
    CHECK ("email_delivery_version" > 0);
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "authorization_notification_email_outbox" (
  "id" serial PRIMARY KEY NOT NULL,
  "organization_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "recipient_user_id" varchar NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "recipient_email" varchar,
  "delivery_type" text NOT NULL,
  "deduplication_key" text NOT NULL,
  "payload" jsonb NOT NULL,
  "attempt_count" integer DEFAULT 0 NOT NULL,
  "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
  "claimed_at" timestamp with time zone,
  "claim_token" varchar,
  "first_attempt_at" timestamp with time zone,
  "sent_at" timestamp with time zone,
  "failed_at" timestamp with time zone,
  "provider_message_id" varchar,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "authorization_notification_email_outbox_delivery_type_check"
    CHECK ("delivery_type" in ('immediate', 'daily_digest')),
  CONSTRAINT "authorization_notification_email_outbox_attempt_count_check"
    CHECK ("attempt_count" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "authorization_notification_email_outbox_dedupe_key"
  ON "authorization_notification_email_outbox" USING btree ("deduplication_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "authorization_notification_email_outbox_due_idx"
  ON "authorization_notification_email_outbox" USING btree ("sent_at","failed_at","next_attempt_at","claimed_at");
--> statement-breakpoint
ALTER TABLE "authorization_notification_email_outbox"
  ALTER COLUMN "recipient_email" DROP NOT NULL;