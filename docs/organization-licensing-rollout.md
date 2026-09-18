# Organization Licensing Rollout Runbook

This runbook covers applying the organization-licensing foundation
(migration `lib/db/drizzle/0004_organization_licensing.sql`) and shipping the
associated API changes. The migration is **additive and non-destructive**, but
it is **not applied automatically** — follow these steps deliberately.

> Golden rule: **back up first, verify preflight, apply in one transaction,
> verify postflight, then deploy the app.** Never run schema DDL at application
> startup.

---

## 0. What this change does

- Adds new tables: `organizations`, `organization_memberships`,
  `organization_invitations`, `platform_admins`, `organization_audit`.
- Adds new columns on new tables:
  - `organization_memberships.credential_expires_on` — RBT credential expiry
    (YYYY-MM-DD string). Backfilled from `users.credential_expires_on` at
    migration time AND for any memberships added after the column is present.
  - `organization_invitations.intended_bt_level` — BT level carried through
    acceptance for RBT staff invitations.
- Adds a nullable `organization_id` column to each tenant-owned table, backfills
  it to a single default organization ("Aspire", `id = 1`), then sets it
  `NOT NULL` with a foreign key + index. Built-in curriculum templates stay
  global (`program_templates.organization_id` remains **nullable**; `NULL` = a
  global built-in).
- Seeds the default organization with
  `seat_limit = max(existing active members, 1)`.
- Backfills every existing user as an **active** member of the default org
  (existing `admin` → `org_admin`; everyone else → their legacy role).
  `credential_expires_on` is backfilled from `users` at the same time.
- Makes the configured owner (`BOOTSTRAP_ADMIN_EMAIL`, default
  `admin@aspirehealmn.com`) **both** a platform administrator **and** an explicit
  default-org member.
- Legacy `users.role` / `users.status` are retained for compatibility but are
  **no longer trusted** for authorization. Tenant membership is authoritative.

The migration is **idempotent** (safe to re-run) — every DDL uses
`IF [NOT] EXISTS` and every data step is guarded.

---

## 1. Preconditions

- [ ] A maintenance window / low-traffic period is scheduled.
- [ ] `DATABASE_URL` points at the target database.
- [ ] `BOOTSTRAP_ADMIN_EMAIL` is known; confirm the intended owner email.
- [ ] The application build that contains these API changes is ready to deploy
      **but not yet deployed** (deploy happens in step 5, after the DB is ready).
- [ ] `psql` is available (the migration uses psql conditionals and variables).

---

## 2. Back up the database (required)

Take a fresh logical backup and confirm it completed before touching schema:

```bash
pg_dump "$DATABASE_URL" --format=custom --file="pre-0004-$(date +%Y%m%d-%H%M%S).dump"
```

- [ ] Backup file exists and is non-empty.
- [ ] Backup restore procedure is understood (see step 7, Rollback).

---

## 3. Preflight verification (mutates nothing)

The migration itself runs preflight checks inside the transaction and will
`RAISE EXCEPTION` (aborting the whole transaction) if the data is not in the
expected shape. You can sanity-check the same invariants manually first:

```sql
-- Every client must reference an existing therapist (users.id).
SELECT count(*) AS orphan_clients
FROM clients c LEFT JOIN users u ON u.id = c.therapist_id
WHERE u.id IS NULL;                       -- expect 0

-- No pre-existing default organization with id = 1 that would collide.
SELECT count(*) AS existing_org_1 FROM organizations WHERE id = 1; -- if table
                                                                   -- absent, ignore
```

- [ ] `orphan_clients = 0`. If not, **stop** and investigate; do not proceed.

Before production rollout, validate the raw migration against a dedicated
disposable PostgreSQL database. The smoke test recreates that database's
`public` schema, seeds representative legacy data, runs the migration twice,
and verifies tenant, owner, compliance, and template backfills:

```bash
SMOKE_DATABASE_URL="postgresql://.../disposable_database" \
  bash lib/db/scripts/smoke-organization-migration.sh
```

- [ ] The command ends with `Organization migration smoke test passed.`
- [ ] `SMOKE_DATABASE_URL` is not the development or production database URL.

---

## 4. Apply the migration (single transaction)

Run the migration with the owner email parameter. If omitted it defaults to
`admin@aspirehealmn.com`.

```bash
psql "$DATABASE_URL" \
  -v owner_email="admin@aspirehealmn.com" \
  -f lib/db/drizzle/0004_organization_licensing.sql
```

- The script sets `\set ON_ERROR_STOP on` and wraps everything in one
  `BEGIN … COMMIT`. Any failure rolls back the entire migration with no partial
  state.
- If preflight or postflight checks fail, the transaction aborts — read the
  raised message, fix the underlying data, and re-run (it is idempotent).

> **Re-running on existing DB:** If `organization_memberships` already exists
> (from a prior partial run), the `ADD COLUMN IF NOT EXISTS` statements ensure
> that `credential_expires_on` and `intended_bt_level` are added safely. The
> backfill UPDATE for `credential_expires_on` is guarded by `WHERE
> credential_expires_on IS NULL` so it is idempotent.

> Note: the normal dev workflow uses `drizzle-kit push`. **Do not** use `push`
> for this rollout — apply the checked-in SQL so the backfill and constraints are
> applied deterministically. This migration is intentionally **not** wired into
> `_journal.json`.

---

## 5. Postflight verification

The migration performs its own postflight checks before `COMMIT`. Confirm the
end state:

```sql
-- Default organization exists and is active with a sane seat limit.
SELECT id, name, status, seat_limit FROM organizations WHERE id = 1;

-- Active members never exceed the seat limit.
SELECT o.id, o.seat_limit,
       count(*) FILTER (WHERE m.status = 'active') AS active_members
FROM organizations o
LEFT JOIN organization_memberships m ON m.organization_id = o.id
GROUP BY o.id, o.seat_limit;               -- active_members <= seat_limit

-- credential_expires_on was backfilled for RBT members.
SELECT count(*) FROM organization_memberships m
  JOIN users u ON u.id = m.user_id
  WHERE u.credential_expires_on IS NOT NULL
    AND m.credential_expires_on IS NULL;   -- expect 0

-- Owner is both a platform admin AND a default-org member.
SELECT (SELECT count(*) FROM platform_admins pa
        JOIN users u ON u.id = pa.user_id
        WHERE lower(u.email) = lower('admin@aspirehealmn.com')) AS is_platform_admin,
       (SELECT count(*) FROM organization_memberships m
        JOIN users u ON u.id = m.user_id
        WHERE m.organization_id = 1
          AND lower(u.email) = lower('admin@aspirehealmn.com')) AS is_org_member;

-- No tenant rows left unstamped (spot-check a few tables).
SELECT count(*) FROM clients        WHERE organization_id IS NULL;  -- expect 0
SELECT count(*) FROM session_notes  WHERE organization_id IS NULL;  -- expect 0
SELECT count(*) FROM programs       WHERE organization_id IS NULL;  -- expect 0

-- Built-in templates remain global (nullable org id is expected here).
SELECT count(*) FROM program_templates WHERE organization_id IS NULL; -- >= built-ins
```

- [ ] Default org row present, `status = 'active'`, `seat_limit >= 1`.
- [ ] `active_members <= seat_limit` for every org.
- [ ] `credential_expires_on` fully backfilled (0 rows missing).
- [ ] Owner is both platform admin and org member (`1` / `1`).
- [ ] All non-template tenant tables have `0` NULL `organization_id`.

---

## 6. Deploy the application

Only after the DB is verified:

- [ ] Deploy the API build with tenant-aware routes.
- [ ] Smoke test:
  - A regular member can access clinical routes (`/api/learners`, etc.).
  - `GET /api/me` returns `tenantState`, `tenant` context, `platformAdmin` flag.
  - A platform admin can reach `/api/platform/organizations` and **cannot**
    reach clinical routes without an active membership.
  - An org admin can create a staff invitation (`POST /api/invitations/staff`)
    for BCBA or RBT (RBT requires `btLevel`).
  - Accepting an invitation (`POST /api/invitations/accept`) creates an active
    membership with the correct role and `btLevel` for RBT.
  - Creating an org (`POST /api/platform/organizations`) sends a first-admin
    invitation and records an `organization_audit` `organization_created` event.
  - An unattached user receives `403` with code `unattached` on clinical routes.
  - A user attempting to accept an invitation while already a member of a
    **different** org receives `409` with code `already_member_of_different_org`.
  - Approving or reactivating a member when the org is seat-full returns `423`
    with code `license_full`.
  - Deactivating a member succeeds regardless of seat count (no seat reservation).

The application performs **no** schema DDL at startup — it only reads the
now-authoritative tables.

---

## 7. Rollback

Because the migration is additive, the safest rollback is **restore from the
backup taken in step 2**:

```bash
pg_restore --clean --if-exists --dbname "$DATABASE_URL" pre-0004-<timestamp>.dump
```

If a targeted rollback is preferred (advanced; only if no writes occurred against
the new tables), drop the new tables and the added columns in dependency order.
Prefer the backup restore unless you are certain no new-table writes happened.

- [ ] After any rollback, redeploy the previous application build.

---

## 8. Security & logging reminders

- Never log identity emails, invitation URLs, or invitation tokens. Stored
  invitation failure reasons are already sanitized
  (`sanitizeFailureReason`) — keep it that way.
- Invitations use Clerk **individual** invitations (not Clerk Organizations).
  Binding a membership on acceptance is done entirely server-side by refetching
  the authenticated Clerk user and matching the verified, normalized email.
- One organization per user is enforced by a unique index on
  `organization_memberships.user_id`; there is no org switching.
- Cross-org reassignment is blocked at the acceptance layer: users with an
  active membership in org A cannot accept an invitation to org B.
- Same-org re-acceptance is idempotent: already-active same-org members do not
  consume an additional seat.
- `GET /me` returns authoritative membership context (never legacy `users.role` /
  `users.status`) so clients can render unattached/pending/deactivated/suspended
  states correctly without additional requests.
- The Clerk invitation service is shared between platform-admin org creation and
  org-admin staff invitations — the binding logic lives solely in
  `POST /invitations/accept`.
- RBT `intendedBtLevel` is carried on the invitation record so compliance is
  applied atomically at acceptance without a separate admin step.
