-- Additive identity bridge for a controlled Clerk-tenant migration.
--
-- One stable Aspire user may be linked to both the existing Replit-managed
-- Clerk subject and the replacement external Clerk subject. No application
-- user IDs or dependent clinical/organization foreign keys are rewritten.

BEGIN;

CREATE TABLE IF NOT EXISTS "clerk_user_identity_links" (
  "clerk_user_id" varchar PRIMARY KEY NOT NULL,
  "user_id" varchar NOT NULL,
  "link_method" varchar NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "clerk_user_identity_links_user_id_users_id_fk"
    FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade
);

CREATE INDEX IF NOT EXISTS "clerk_user_identity_links_user_idx"
  ON "clerk_user_identity_links" ("user_id");

COMMIT;
