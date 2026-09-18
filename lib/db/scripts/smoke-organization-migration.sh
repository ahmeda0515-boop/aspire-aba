#!/usr/bin/env bash
set -euo pipefail

: "${SMOKE_DATABASE_URL:?Set SMOKE_DATABASE_URL to a disposable PostgreSQL database.}"

if [[ -n "${DATABASE_URL:-}" && "${SMOKE_DATABASE_URL}" == "${DATABASE_URL}" ]]; then
  echo "Refusing to run destructive migration smoke test against DATABASE_URL." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIGRATION="${SCRIPT_DIR}/../drizzle/0004_organization_licensing.sql"

# Build a representative pre-organization fixture. This database must be
# disposable because the smoke test intentionally recreates its public schema.
psql "${SMOKE_DATABASE_URL}" -v ON_ERROR_STOP=1 <<'SQL'
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;

CREATE TABLE users (
  id varchar PRIMARY KEY,
  email varchar,
  first_name varchar,
  last_name varchar,
  role varchar NOT NULL DEFAULT 'rbt',
  status varchar NOT NULL DEFAULT 'pending',
  bt_level varchar,
  credential_number varchar,
  credential_expires_on varchar,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE clients (
  id serial PRIMARY KEY,
  therapist_id varchar NOT NULL REFERENCES users(id)
);
CREATE TABLE session_notes (id serial PRIMARY KEY);
CREATE TABLE vbmapp_assessments (id serial PRIMARY KEY);
CREATE TABLE programs (id serial PRIMARY KEY);
CREATE TABLE program_trials (id serial PRIMARY KEY);
CREATE TABLE eidbi_direct_hours (id serial PRIMARY KEY);
CREATE TABLE eidbi_supervision_logs (id serial PRIMARY KEY);
CREATE TABLE compliance_audit (id serial PRIMARY KEY);
CREATE TABLE program_templates (
  id serial PRIMARY KEY,
  is_built_in boolean NOT NULL DEFAULT false
);

INSERT INTO users (
  id, email, role, status, bt_level, credential_number, credential_expires_on
) VALUES
  ('owner', 'admin@aspirehealmn.com', 'admin', 'active', NULL, NULL, NULL),
  ('rbt', 'rbt@example.test', 'rbt', 'active', '2', 'RBT-42', '2027-12-31'),
  ('pending', 'pending@example.test', 'bcba', 'pending', NULL, NULL, NULL);

INSERT INTO clients (therapist_id) VALUES ('rbt');
INSERT INTO session_notes DEFAULT VALUES;
INSERT INTO vbmapp_assessments DEFAULT VALUES;
INSERT INTO programs DEFAULT VALUES;
INSERT INTO program_trials DEFAULT VALUES;
INSERT INTO eidbi_direct_hours DEFAULT VALUES;
INSERT INTO eidbi_supervision_logs DEFAULT VALUES;
INSERT INTO compliance_audit DEFAULT VALUES;
INSERT INTO program_templates (is_built_in) VALUES (true), (false);
SQL

# First run validates the no-argument owner-email fallback. The second run
# validates idempotency and the explicit psql variable path.
psql "${SMOKE_DATABASE_URL}" -v ON_ERROR_STOP=1 -f "${MIGRATION}"
psql "${SMOKE_DATABASE_URL}" -v ON_ERROR_STOP=1 \
  -v owner_email="admin@aspirehealmn.com" -f "${MIGRATION}"

psql "${SMOKE_DATABASE_URL}" -v ON_ERROR_STOP=1 <<'SQL'
DO $$
DECLARE
  n integer;
BEGIN
  SELECT count(*) INTO n FROM organizations;
  IF n <> 1 THEN RAISE EXCEPTION 'expected one organization, got %', n; END IF;

  SELECT count(*) INTO n FROM organization_memberships;
  IF n <> 3 THEN RAISE EXCEPTION 'expected three memberships, got %', n; END IF;

  SELECT count(*) INTO n FROM platform_admins WHERE user_id = 'owner';
  IF n <> 1 THEN RAISE EXCEPTION 'owner platform-admin backfill failed'; END IF;

  SELECT count(*) INTO n
  FROM organization_memberships
  WHERE user_id = 'rbt'
    AND role = 'rbt'
    AND status = 'active'
    AND bt_level = '2'
    AND credential_number = 'RBT-42'
    AND credential_expires_on = '2027-12-31';
  IF n <> 1 THEN RAISE EXCEPTION 'membership compliance backfill failed'; END IF;

  SELECT count(*) INTO n FROM clients WHERE organization_id IS NULL;
  IF n <> 0 THEN RAISE EXCEPTION 'client tenant backfill failed'; END IF;

  SELECT count(*) INTO n
  FROM program_templates
  WHERE is_built_in = true AND organization_id IS NOT NULL;
  IF n <> 0 THEN RAISE EXCEPTION 'built-in templates must remain global'; END IF;

  SELECT count(*) INTO n
  FROM program_templates
  WHERE is_built_in = false AND organization_id = 1;
  IF n <> 1 THEN RAISE EXCEPTION 'custom template tenant backfill failed'; END IF;
END $$;
SQL

echo "Organization migration smoke test passed."