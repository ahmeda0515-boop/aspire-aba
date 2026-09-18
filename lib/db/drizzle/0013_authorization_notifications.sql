CREATE TABLE IF NOT EXISTS "authorization_notification_preferences" (
  "id" serial PRIMARY KEY NOT NULL,
  "organization_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "recipient_user_id" varchar NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "enabled" boolean DEFAULT false NOT NULL,
  "cadence" text DEFAULT 'immediate' NOT NULL,
  "daily_digest_hour" integer DEFAULT 8 NOT NULL,
  "last_generated_at" timestamp with time zone,
  "generation_claimed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "authorization_notification_preferences_cadence_check" CHECK ("cadence" in ('immediate', 'daily_digest')),
  CONSTRAINT "authorization_notification_preferences_hour_check" CHECK ("daily_digest_hour" between 0 and 23)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "authorization_notification_preferences_recipient_key"
  ON "authorization_notification_preferences" USING btree ("organization_id","recipient_user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "authorization_notification_events" (
  "id" serial PRIMARY KEY NOT NULL,
  "organization_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "recipient_user_id" varchar NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "authorization_id" integer NOT NULL REFERENCES "service_authorizations"("id") ON DELETE cascade,
  "learner_id" integer NOT NULL REFERENCES "clients"("id") ON DELETE cascade,
  "learner_name" text NOT NULL,
  "service_code" text NOT NULL,
  "severity" text NOT NULL,
  "reasons" jsonb NOT NULL,
  "remaining_units" double precision NOT NULL,
  "days_until_expiration" integer NOT NULL,
  "read_at" timestamp with time zone,
  "resolved_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "authorization_notification_events_severity_check" CHECK ("severity" in ('warning', 'critical')),
  CONSTRAINT "authorization_notification_events_remaining_check" CHECK ("remaining_units" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "authorization_notification_events_current_key"
  ON "authorization_notification_events" USING btree ("organization_id","recipient_user_id","authorization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "authorization_notification_events_feed_idx"
  ON "authorization_notification_events" USING btree ("organization_id","recipient_user_id","resolved_at","updated_at");