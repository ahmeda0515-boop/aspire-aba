-- Private organization licensing workspace.
--
-- This assignment is intentionally separate from both platform administration
-- and clinical organization membership. It gives one verified Aspire user a
-- narrow licensing workspace for one organization, but no clinical access.

CREATE TABLE IF NOT EXISTS "organization_licensing_administrators" (
  "organization_id" integer PRIMARY KEY NOT NULL,
  "user_id" varchar NOT NULL,
  "assigned_by_user_id" varchar,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "organization_licensing_administrators_organization_id_fk"
    FOREIGN KEY ("organization_id")
    REFERENCES "public"."organizations"("id")
    ON DELETE cascade,
  CONSTRAINT "organization_licensing_administrators_user_id_fk"
    FOREIGN KEY ("user_id")
    REFERENCES "public"."users"("id")
    ON DELETE cascade,
  CONSTRAINT "organization_licensing_administrators_assigned_by_user_id_fk"
    FOREIGN KEY ("assigned_by_user_id")
    REFERENCES "public"."users"("id")
    ON DELETE set null
);

CREATE UNIQUE INDEX IF NOT EXISTS
  "organization_licensing_administrators_user_unique"
  ON "organization_licensing_administrators" ("user_id");
CREATE INDEX IF NOT EXISTS
  "organization_licensing_administrators_user_idx"
  ON "organization_licensing_administrators" ("user_id");