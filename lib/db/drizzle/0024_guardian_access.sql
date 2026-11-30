-- Family portal: per-learner guardian access grants. Additive; no existing data changes.
CREATE TABLE IF NOT EXISTS "guardian_access" (
  "id" serial PRIMARY KEY,
  "organization_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "learner_id" integer NOT NULL REFERENCES "clients"("id") ON DELETE CASCADE,
  "email" text NOT NULL,
  "guardian_name" text,
  "relationship" text,
  "user_id" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "status" text NOT NULL DEFAULT 'active',
  "granted_by_id" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "granted_at" timestamp with time zone NOT NULL DEFAULT now(),
  "claimed_at" timestamp with time zone,
  "last_viewed_at" timestamp with time zone,
  "revoked_by_id" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "revoked_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "guardian_access_status_check" CHECK ("status" IN ('active', 'revoked')),
  CONSTRAINT "guardian_access_email_check" CHECK ("email" = lower(trim("email")) AND length("email") > 3)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "guardian_access_org_learner_idx" ON "guardian_access" ("organization_id", "learner_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "guardian_access_user_idx" ON "guardian_access" ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "guardian_access_email_idx" ON "guardian_access" ("email");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "guardian_access_active_learner_email_unique"
  ON "guardian_access" ("learner_id", "email") WHERE "status" = 'active';
