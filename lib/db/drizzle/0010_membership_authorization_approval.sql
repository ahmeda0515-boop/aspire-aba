ALTER TABLE "organization_memberships"
  ADD COLUMN IF NOT EXISTS "approved_at" timestamp with time zone DEFAULT now();

ALTER TABLE "organization_memberships"
  ALTER COLUMN "approved_at" SET DEFAULT now();

ALTER TABLE "organization_memberships"
  ADD COLUMN IF NOT EXISTS "approved_by_user_id" varchar;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'organization_memberships_approved_by_user_id_fk'
  ) THEN
    ALTER TABLE "organization_memberships"
      ADD CONSTRAINT "organization_memberships_approved_by_user_id_fk"
      FOREIGN KEY ("approved_by_user_id")
      REFERENCES "users"("id")
      ON DELETE SET NULL;
  END IF;
END $$;

-- Adding approved_at with DEFAULT now() marks pre-existing memberships approved.
-- Invitation acceptance explicitly writes NULL for newly joined members.