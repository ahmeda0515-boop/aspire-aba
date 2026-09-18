ALTER TABLE "organizations" ADD COLUMN "archive_started_at" timestamp with time zone;
ALTER TABLE "organizations" ADD COLUMN "archived_at" timestamp with time zone;
ALTER TABLE "organizations" ADD COLUMN "archived_by_user_id" varchar;

ALTER TABLE "organizations"
  ADD CONSTRAINT "organizations_archived_by_user_id_users_id_fk"
  FOREIGN KEY ("archived_by_user_id")
  REFERENCES "public"."users"("id")
  ON DELETE set null
  ON UPDATE no action;