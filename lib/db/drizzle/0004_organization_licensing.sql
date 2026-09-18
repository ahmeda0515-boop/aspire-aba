-- =============================================================================
-- 0004_organization_licensing.sql
--
-- Organization licensing foundation: additive schema + non-destructive backfill.
--
-- SAFETY CONTRACT
--   * Idempotent: safe to run more than once. Every DDL uses IF [NOT] EXISTS
--     and every data step is guarded so a re-run is a no-op.
--   * Additive only: no column is dropped, no data is truncated or deleted.
--   * Backfill preserves existing access: all pre-existing users become members
--     of one active default organization; all tenant records are stamped with it.
--   * The current configured owner (BOOTSTRAP_ADMIN_EMAIL / clinic owner) is made
--     BOTH a platform administrator AND an explicit default-organization member.
--   * seat_limit for the default organization = max(existing active members, 1).
--
-- THIS MIGRATION IS NOT APPLIED AUTOMATICALLY. Apply only after a verified
-- backup and deployment review (see docs/organization-licensing-rollout.md).
--
-- Preflight consistency checks below RAISE EXCEPTION (aborting the whole
-- transaction) if the data is not in an expected shape. Nothing is mutated
-- when a check fails.
--
-- NOTE: The owner email is parameterized via a psql variable :'owner_email'.
--   Run with, e.g.:
--     psql "$DATABASE_URL" \
--       -v owner_email="admin@aspirehealmn.com" \
--       -f lib/db/drizzle/0004_organization_licensing.sql
--   If :owner_email is not supplied, it defaults to admin@aspirehealmn.com.
-- =============================================================================

\set ON_ERROR_STOP on
-- Store the owner email in a session setting that PL/pgSQL can read from
-- inside dollar-quoted DO blocks. psql does not interpolate variables inside
-- dollar-quoted strings, so direct :'owner_email' references there are invalid.
\if :{?owner_email}
SELECT set_config('aspire.owner_email', :'owner_email', false);
\else
SELECT set_config('aspire.owner_email', 'admin@aspirehealmn.com', false);
\endif

BEGIN;

-- ─── Preflight consistency checks (mutate nothing) ───────────────────────────
DO $$
DECLARE
  orphan_clients        bigint;
  dup_default_org       bigint;
BEGIN
  -- Every client must reference an existing user (therapist). If not, the
  -- backfill assumptions are unsafe; abort so a human can investigate.
  IF to_regclass('public.clients') IS NOT NULL THEN
    SELECT count(*) INTO orphan_clients
    FROM clients c
    LEFT JOIN users u ON u.id = c.therapist_id
    WHERE u.id IS NULL;
    IF orphan_clients > 0 THEN
      RAISE EXCEPTION 'Preflight failed: % clients reference a missing therapist', orphan_clients;
    END IF;
  END IF;

  -- Guard against re-running with a conflicting default org name at id=1.
  IF to_regclass('public.organizations') IS NOT NULL THEN
    SELECT count(*) INTO dup_default_org
    FROM organizations
    WHERE id = 1 AND name <> 'Aspire';
    IF dup_default_org > 0 THEN
      RAISE EXCEPTION 'Preflight failed: organization id=1 exists with an unexpected name; aborting to avoid clobbering it';
    END IF;
  END IF;
END $$;

-- ─── Tables ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "organizations" (
  "id" serial PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "status" varchar DEFAULT 'active' NOT NULL
    CONSTRAINT "organizations_status_chk" CHECK ("status" IN ('active','suspended')),
  "seat_limit" integer DEFAULT 1 NOT NULL
    CONSTRAINT "organizations_seat_limit_chk" CHECK ("seat_limit" >= 1),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "organization_memberships" (
  "id" serial PRIMARY KEY NOT NULL,
  "organization_id" integer NOT NULL,
  "user_id" varchar NOT NULL,
  "role" varchar DEFAULT 'rbt' NOT NULL
    CONSTRAINT "organization_memberships_role_chk" CHECK ("role" IN ('org_admin','bcba','rbt')),
  "status" varchar DEFAULT 'pending' NOT NULL
    CONSTRAINT "organization_memberships_status_chk" CHECK ("status" IN ('active','pending','deactivated')),
  "bt_level" varchar
    CONSTRAINT "organization_memberships_bt_level_chk" CHECK ("bt_level" IS NULL OR "bt_level" IN ('1','2')),
  "credential_number" varchar,
  -- Authoritative RBT compliance credential expiry date (YYYY-MM-DD string).
  -- Backfilled from users.credential_expires_on below.
  "credential_expires_on" varchar,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "organization_invitations" (
  "id" serial PRIMARY KEY NOT NULL,
  "organization_id" integer NOT NULL,
  "email" varchar NOT NULL,
  "role" varchar DEFAULT 'org_admin' NOT NULL
    CONSTRAINT "organization_invitations_role_chk" CHECK ("role" IN ('org_admin','bcba','rbt')),
  -- For RBT invitations: intended BT level applied at acceptance.
  "intended_bt_level" varchar
    CONSTRAINT "organization_invitations_bt_level_chk" CHECK ("intended_bt_level" IS NULL OR "intended_bt_level" IN ('1','2')),
  "status" varchar DEFAULT 'pending' NOT NULL
    CONSTRAINT "organization_invitations_status_chk" CHECK ("status" IN ('pending','accepted','expired','revoked','failed')),
  "clerk_invitation_id" varchar,
  "failure_reason" text,
  "invited_by_user_id" varchar,
  "accepted_membership_id" integer,
  "expires_at" timestamp with time zone,
  "accepted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "platform_admins" (
  "user_id" varchar PRIMARY KEY NOT NULL,
  "email" varchar,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "organization_audit" (
  "id" serial PRIMARY KEY NOT NULL,
  "organization_id" integer,
  "organization_name" text,
  "actor_user_id" varchar,
  "actor_name" text NOT NULL,
  "event_type" text NOT NULL,
  "before_state" jsonb,
  "after_state" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

-- These schema-declared tables may be absent in older push-managed databases.
-- Creating them here is additive and keeps the organization backfill
-- self-contained; IF NOT EXISTS leaves already-deployed tables untouched.
CREATE TABLE IF NOT EXISTS "clinic_settings" (
  "id" serial PRIMARY KEY NOT NULL,
  "organization_id" integer,
  "clinic_name" varchar(255),
  "logo_data" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "treatment_plans" (
  "id" serial PRIMARY KEY NOT NULL,
  "organization_id" integer,
  "learner_id" integer NOT NULL,
  "created_by_id" text NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "effective_date" date NOT NULL,
  "long_term_goals" text,
  "behavior_targets" text,
  "teaching_methods" text,
  "reinforcement_strategies" text,
  "data_collection_method" text,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "treatment_plans_learner_id_fk"
    FOREIGN KEY ("learner_id") REFERENCES "public"."clients"("id") ON DELETE cascade,
  CONSTRAINT "treatment_plans_created_by_id_fk"
    FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE cascade
);

CREATE TABLE IF NOT EXISTS "treatment_plan_objectives" (
  "id" serial PRIMARY KEY NOT NULL,
  "plan_id" integer NOT NULL,
  "objective" text NOT NULL,
  "target_behavior" text,
  "mastery_notes" text,
  "status" text DEFAULT 'active' NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "treatment_plan_objectives_plan_id_fk"
    FOREIGN KEY ("plan_id") REFERENCES "public"."treatment_plans"("id") ON DELETE cascade
);

CREATE UNIQUE INDEX IF NOT EXISTS "treatment_plans_learner_version_uidx"
  ON "treatment_plans" ("learner_id", "version");
CREATE UNIQUE INDEX IF NOT EXISTS "treatment_plans_learner_active_uidx"
  ON "treatment_plans" ("learner_id") WHERE "status" = 'active';

-- ─── Foreign keys (idempotent) ───────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organization_memberships_organization_id_fk') THEN
    ALTER TABLE "organization_memberships"
      ADD CONSTRAINT "organization_memberships_organization_id_fk"
      FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organization_memberships_user_id_fk') THEN
    ALTER TABLE "organization_memberships"
      ADD CONSTRAINT "organization_memberships_user_id_fk"
      FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organization_invitations_organization_id_fk') THEN
    ALTER TABLE "organization_invitations"
      ADD CONSTRAINT "organization_invitations_organization_id_fk"
      FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organization_invitations_invited_by_user_id_fk') THEN
    ALTER TABLE "organization_invitations"
      ADD CONSTRAINT "organization_invitations_invited_by_user_id_fk"
      FOREIGN KEY ("invited_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_admins_user_id_fk') THEN
    ALTER TABLE "platform_admins"
      ADD CONSTRAINT "platform_admins_user_id_fk"
      FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organization_audit_organization_id_fk') THEN
    ALTER TABLE "organization_audit"
      ADD CONSTRAINT "organization_audit_organization_id_fk"
      FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organization_audit_actor_user_id_fk') THEN
    ALTER TABLE "organization_audit"
      ADD CONSTRAINT "organization_audit_actor_user_id_fk"
      FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null;
  END IF;
END $$;

-- ─── Indexes for the new tables ──────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS "organizations_status_idx" ON "organizations" ("status");
CREATE UNIQUE INDEX IF NOT EXISTS "organization_memberships_user_unique" ON "organization_memberships" ("user_id");
CREATE INDEX IF NOT EXISTS "organization_memberships_org_idx" ON "organization_memberships" ("organization_id");
CREATE INDEX IF NOT EXISTS "organization_memberships_org_status_idx" ON "organization_memberships" ("organization_id","status");
CREATE INDEX IF NOT EXISTS "organization_invitations_org_idx" ON "organization_invitations" ("organization_id");
CREATE INDEX IF NOT EXISTS "organization_invitations_email_idx" ON "organization_invitations" ("email");
CREATE INDEX IF NOT EXISTS "organization_invitations_status_idx" ON "organization_invitations" ("status");
CREATE UNIQUE INDEX IF NOT EXISTS "organization_invitations_clerk_id_unique" ON "organization_invitations" ("clerk_invitation_id");
CREATE INDEX IF NOT EXISTS "organization_audit_org_idx" ON "organization_audit" ("organization_id");
CREATE INDEX IF NOT EXISTS "organization_audit_created_at_idx" ON "organization_audit" ("created_at");

-- ─── organization_id columns on tenant-owned tables (nullable first) ──────────
ALTER TABLE "clients"               ADD COLUMN IF NOT EXISTS "organization_id" integer;
ALTER TABLE "session_notes"         ADD COLUMN IF NOT EXISTS "organization_id" integer;
ALTER TABLE "vbmapp_assessments"    ADD COLUMN IF NOT EXISTS "organization_id" integer;
ALTER TABLE "programs"              ADD COLUMN IF NOT EXISTS "organization_id" integer;
ALTER TABLE "program_trials"        ADD COLUMN IF NOT EXISTS "organization_id" integer;
ALTER TABLE "treatment_plans"       ADD COLUMN IF NOT EXISTS "organization_id" integer;
ALTER TABLE "eidbi_direct_hours"    ADD COLUMN IF NOT EXISTS "organization_id" integer;
ALTER TABLE "eidbi_supervision_logs" ADD COLUMN IF NOT EXISTS "organization_id" integer;
ALTER TABLE "clinic_settings"       ADD COLUMN IF NOT EXISTS "organization_id" integer;
ALTER TABLE "compliance_audit"      ADD COLUMN IF NOT EXISTS "organization_id" integer;
-- program_templates.organization_id stays NULLABLE (NULL = global built-in).
ALTER TABLE "program_templates"     ADD COLUMN IF NOT EXISTS "organization_id" integer;
-- Additive columns on organization tables (safe to re-run after initial deploy).
ALTER TABLE "organization_memberships"  ADD COLUMN IF NOT EXISTS "credential_expires_on" varchar;
ALTER TABLE "organization_invitations"  ADD COLUMN IF NOT EXISTS "intended_bt_level" varchar;
-- Additive check constraints (idempotent via DO block).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organizations_status_chk') THEN
    ALTER TABLE "organizations" ADD CONSTRAINT "organizations_status_chk" CHECK ("status" IN ('active','suspended'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organizations_seat_limit_chk') THEN
    ALTER TABLE "organizations" ADD CONSTRAINT "organizations_seat_limit_chk" CHECK ("seat_limit" >= 1);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organization_memberships_role_chk') THEN
    ALTER TABLE "organization_memberships" ADD CONSTRAINT "organization_memberships_role_chk" CHECK ("role" IN ('org_admin','bcba','rbt'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organization_memberships_status_chk') THEN
    ALTER TABLE "organization_memberships" ADD CONSTRAINT "organization_memberships_status_chk" CHECK ("status" IN ('active','pending','deactivated'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organization_memberships_bt_level_chk') THEN
    ALTER TABLE "organization_memberships" ADD CONSTRAINT "organization_memberships_bt_level_chk" CHECK ("bt_level" IS NULL OR "bt_level" IN ('1','2'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organization_invitations_role_chk') THEN
    ALTER TABLE "organization_invitations" ADD CONSTRAINT "organization_invitations_role_chk" CHECK ("role" IN ('org_admin','bcba','rbt'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organization_invitations_bt_level_chk') THEN
    ALTER TABLE "organization_invitations" ADD CONSTRAINT "organization_invitations_bt_level_chk" CHECK ("intended_bt_level" IS NULL OR "intended_bt_level" IN ('1','2'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organization_invitations_status_chk') THEN
    ALTER TABLE "organization_invitations" ADD CONSTRAINT "organization_invitations_status_chk" CHECK ("status" IN ('pending','accepted','expired','revoked','failed'));
  END IF;
END $$;

-- ─── Seed the default organization + backfill (guarded, idempotent) ──────────
DO $$
DECLARE
  default_org_id     integer;
  active_member_ct   integer;
  computed_seat      integer;
  owner_id           varchar;
BEGIN
  -- Seed the default org exactly once.
  SELECT id INTO default_org_id FROM organizations WHERE id = 1;
  IF default_org_id IS NULL THEN
    -- Compute the seat limit BEFORE inserting memberships: existing active users.
    SELECT count(*) INTO active_member_ct FROM users WHERE status = 'active';
    computed_seat := GREATEST(active_member_ct, 1);

    INSERT INTO organizations (id, name, status, seat_limit)
    VALUES (1, 'Aspire', 'active', computed_seat);
    -- Keep the serial sequence ahead of the manual id.
    PERFORM setval(pg_get_serial_sequence('organizations','id'), GREATEST((SELECT max(id) FROM organizations), 1));
    default_org_id := 1;
  END IF;

  -- Backfill a membership for every existing user (mirrors legacy role/status).
  -- Legacy 'admin' maps to tenant 'org_admin'; other roles pass through.
  -- credential_expires_on is backfilled from users so RBT compliance is preserved.
  INSERT INTO organization_memberships (organization_id, user_id, role, status, bt_level, credential_number, credential_expires_on)
  SELECT default_org_id,
         u.id,
         CASE WHEN u.role = 'admin' THEN 'org_admin' ELSE u.role END,
         u.status,
         u.bt_level,
         u.credential_number,
         u.credential_expires_on
  FROM users u
  WHERE NOT EXISTS (
    SELECT 1 FROM organization_memberships m WHERE m.user_id = u.id
  );

  -- Resolve the configured owner by normalized email.
  SELECT id INTO owner_id
  FROM users
  WHERE lower(trim(email)) = lower(trim(current_setting('aspire.owner_email')))
  ORDER BY created_at ASC
  LIMIT 1;

  IF owner_id IS NOT NULL THEN
    -- Ensure the owner has an ACTIVE org_admin membership in the default org.
    UPDATE organization_memberships
      SET role = 'org_admin', status = 'active'
      WHERE user_id = owner_id AND organization_id = default_org_id;

    -- Grant platform-admin authority (separate from tenant role).
    INSERT INTO platform_admins (user_id, email)
    SELECT owner_id, (SELECT email FROM users WHERE id = owner_id)
    WHERE NOT EXISTS (SELECT 1 FROM platform_admins p WHERE p.user_id = owner_id);
  ELSE
    RAISE WARNING 'Owner email % not found among users; no platform admin was provisioned',
      current_setting('aspire.owner_email');
  END IF;

  -- Stamp all pre-existing tenant records with the default org where NULL.
  UPDATE clients                SET organization_id = default_org_id WHERE organization_id IS NULL;
  UPDATE session_notes          SET organization_id = default_org_id WHERE organization_id IS NULL;
  UPDATE vbmapp_assessments     SET organization_id = default_org_id WHERE organization_id IS NULL;
  UPDATE programs               SET organization_id = default_org_id WHERE organization_id IS NULL;
  UPDATE program_trials         SET organization_id = default_org_id WHERE organization_id IS NULL;
  UPDATE treatment_plans        SET organization_id = default_org_id WHERE organization_id IS NULL;
  UPDATE eidbi_direct_hours     SET organization_id = default_org_id WHERE organization_id IS NULL;
  UPDATE eidbi_supervision_logs SET organization_id = default_org_id WHERE organization_id IS NULL;
  UPDATE compliance_audit       SET organization_id = default_org_id WHERE organization_id IS NULL;
  -- clinic_settings: attach the legacy single row (id=1 / any NULL) to default org.
  UPDATE clinic_settings        SET organization_id = default_org_id WHERE organization_id IS NULL;
  -- program_templates: only NON-built-in (custom) templates become tenant-owned.
  -- Built-in (isBuiltIn = true) templates stay global (organization_id NULL).
  UPDATE program_templates      SET organization_id = default_org_id
    WHERE organization_id IS NULL AND is_built_in = false;

  -- Backfill credential_expires_on onto memberships that were created before this
  -- column was added (idempotent: only updates NULLs where user has a value).
  UPDATE organization_memberships m
    SET credential_expires_on = u.credential_expires_on
    FROM users u
    WHERE m.user_id = u.id
      AND m.credential_expires_on IS NULL
      AND u.credential_expires_on IS NOT NULL;
END $$;

-- ─── Post-backfill consistency check (mutate nothing; abort on failure) ───────
DO $$
DECLARE
  n bigint;
BEGIN
  SELECT count(*) INTO n FROM clients WHERE organization_id IS NULL;
  IF n > 0 THEN RAISE EXCEPTION 'Backfill incomplete: % clients still NULL organization_id', n; END IF;
  SELECT count(*) INTO n FROM session_notes WHERE organization_id IS NULL;
  IF n > 0 THEN RAISE EXCEPTION 'Backfill incomplete: % session_notes still NULL organization_id', n; END IF;
  SELECT count(*) INTO n FROM programs WHERE organization_id IS NULL;
  IF n > 0 THEN RAISE EXCEPTION 'Backfill incomplete: % programs still NULL organization_id', n; END IF;
  SELECT count(*) INTO n FROM users u
    WHERE NOT EXISTS (SELECT 1 FROM organization_memberships m WHERE m.user_id = u.id);
  IF n > 0 THEN RAISE EXCEPTION 'Backfill incomplete: % users without a membership', n; END IF;
END $$;

-- ─── Enforce NOT NULL now that every row is stamped ──────────────────────────
ALTER TABLE "clients"                ALTER COLUMN "organization_id" SET NOT NULL;
ALTER TABLE "session_notes"          ALTER COLUMN "organization_id" SET NOT NULL;
ALTER TABLE "vbmapp_assessments"     ALTER COLUMN "organization_id" SET NOT NULL;
ALTER TABLE "programs"               ALTER COLUMN "organization_id" SET NOT NULL;
ALTER TABLE "program_trials"         ALTER COLUMN "organization_id" SET NOT NULL;
ALTER TABLE "treatment_plans"        ALTER COLUMN "organization_id" SET NOT NULL;
ALTER TABLE "eidbi_direct_hours"     ALTER COLUMN "organization_id" SET NOT NULL;
ALTER TABLE "eidbi_supervision_logs" ALTER COLUMN "organization_id" SET NOT NULL;
ALTER TABLE "clinic_settings"        ALTER COLUMN "organization_id" SET NOT NULL;
ALTER TABLE "compliance_audit"       ALTER COLUMN "organization_id" SET NOT NULL;
-- program_templates.organization_id intentionally remains NULLABLE.

-- ─── Foreign keys for tenant columns (idempotent) ────────────────────────────
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('clients','clients_organization_id_fk','cascade'),
      ('session_notes','session_notes_organization_id_fk','cascade'),
      ('vbmapp_assessments','vbmapp_assessments_organization_id_fk','cascade'),
      ('programs','programs_organization_id_fk','cascade'),
      ('program_trials','program_trials_organization_id_fk','cascade'),
      ('treatment_plans','treatment_plans_organization_id_fk','cascade'),
      ('eidbi_direct_hours','eidbi_direct_hours_organization_id_fk','cascade'),
      ('eidbi_supervision_logs','eidbi_supervision_logs_organization_id_fk','cascade'),
      ('clinic_settings','clinic_settings_organization_id_fk','cascade'),
      ('compliance_audit','compliance_audit_organization_id_fk','cascade'),
      ('program_templates','program_templates_organization_id_fk','cascade')
    ) AS v(tbl, cname, del)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = r.cname) THEN
      EXECUTE format(
        'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON DELETE %s',
        r.tbl, r.cname, r.del);
    END IF;
  END LOOP;
END $$;

-- ─── Tenant indexes ──────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS "clients_organization_idx" ON "clients" ("organization_id");
CREATE INDEX IF NOT EXISTS "session_notes_organization_idx" ON "session_notes" ("organization_id");
CREATE INDEX IF NOT EXISTS "vbmapp_assessments_organization_idx" ON "vbmapp_assessments" ("organization_id");
CREATE INDEX IF NOT EXISTS "programs_organization_idx" ON "programs" ("organization_id");
CREATE INDEX IF NOT EXISTS "program_trials_organization_idx" ON "program_trials" ("organization_id");
CREATE INDEX IF NOT EXISTS "treatment_plans_organization_idx" ON "treatment_plans" ("organization_id");
CREATE INDEX IF NOT EXISTS "eidbi_direct_hours_organization_idx" ON "eidbi_direct_hours" ("organization_id");
CREATE INDEX IF NOT EXISTS "eidbi_supervision_logs_organization_idx" ON "eidbi_supervision_logs" ("organization_id");
CREATE INDEX IF NOT EXISTS "compliance_audit_organization_idx" ON "compliance_audit" ("organization_id");
CREATE INDEX IF NOT EXISTS "program_templates_organization_idx" ON "program_templates" ("organization_id");
CREATE UNIQUE INDEX IF NOT EXISTS "clinic_settings_organization_unique" ON "clinic_settings" ("organization_id");

COMMIT;
