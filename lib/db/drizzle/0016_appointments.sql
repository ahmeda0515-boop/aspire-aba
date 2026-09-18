CREATE TABLE IF NOT EXISTS "appointments" (
  "id" serial PRIMARY KEY NOT NULL,
  "organization_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "learner_id" integer NOT NULL REFERENCES "clients"("id") ON DELETE cascade,
  "title" text NOT NULL,
  "starts_at" timestamp with time zone NOT NULL,
  "ends_at" timestamp with time zone NOT NULL,
  "timezone" varchar(100) NOT NULL,
  "location" text,
  "notes" text,
  "status" varchar(20) DEFAULT 'scheduled' NOT NULL,
  "recurrence_series_id" uuid,
  "created_by_user_id" varchar NOT NULL REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "appointments_status_chk" CHECK ("status" IN ('scheduled','completed','cancelled')),
  CONSTRAINT "appointments_time_order_chk" CHECK ("ends_at" > "starts_at")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "appointments_org_time_idx"
  ON "appointments" ("organization_id", "starts_at", "ends_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "appointments_org_learner_time_idx"
  ON "appointments" ("organization_id", "learner_id", "starts_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "appointments_recurrence_series_idx"
  ON "appointments" ("recurrence_series_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "appointment_participants" (
  "appointment_id" integer NOT NULL REFERENCES "appointments"("id") ON DELETE cascade,
  "user_id" varchar NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "appointment_participants_appointment_user_pk"
    PRIMARY KEY ("appointment_id", "user_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "appointment_participants_user_idx"
  ON "appointment_participants" ("user_id", "appointment_id");