# Portia (Aspire ABA)

Practice-management platform for Aspire Counseling and Consulting Services, a
Minnesota EIDBI/ABA autism therapy clinic: learners, scheduling, session notes
and data collection, treatment plans, authorizations, billing prep, EIDBI
compliance, payroll hours, and a read-only family portal. Built multi-tenant
so other clinics can be licensed onto it.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (needs `PORT`; Replit sets it)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL` (Postgres), `PORT`, Clerk keys (`CLERK_SECRET_KEY` and a publishable key); optional `RESEND_API_KEY` for emails, `AIRTABLE_TOKEN` for the Airtable sync, `BOOTSTRAP_ADMIN_EMAIL` for the first admin

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/api-server/` — Express API. Routes in `src/routes/` (registered in
  `src/routes/index.ts`), pure business logic in `src/lib/` (unit tested next to
  each file), route tests in `src/routes/__tests__/` with a mocked `@workspace/db`.
- `artifacts/portia-site/` — staff web app (`src/pages/app/`), family portal
  (`src/pages/portal/`), marketing pages (`src/pages/*.tsx`). Hand-written API
  client in `src/lib/api.ts`; generated React Query hooks come from
  `@workspace/api-client-react`.
- `artifacts/portia-mobile/` — Expo app for RBTs (schedule, programs, notes,
  offline sync).
- `artifacts/portia-video/` — promo video; `artifacts/mockup-sandbox/` — design
  mockups. Neither is a launch artifact.
- `lib/db/src/schema/` — Drizzle schema, the source of truth for Replit.
  `lib/db/drizzle/*.sql` — matching hand-written migrations for non-Replit
  deployments (numbered; additive and idempotent).
- `lib/api-spec/openapi.yaml` — API contract; `lib/api-zod` and
  `lib/api-client-react` are generated from it (do not edit generated files).
- `docs/build-out-plan.md` — roadmap and the rules the owner still has to
  confirm; `docs/testing-checklist.md` — manual click-through test.

## Architecture decisions

- External Clerk is the identity provider; Aspire's PostgreSQL records remain
  authoritative for tenant membership, roles, clinical access, and audit data.
- `aspireaba.net` is the marketing domain. The application and all sign-in
  traffic use `https://app.aspireaba.net`.
- Authorization usage is maintained by API transactions. Production correctness
  must not depend on PostgreSQL functions or triggers that Replit Publish does
  not install from the declarative schema.

## Product

Roles: `org_admin`/`admin`, `bcba`, `rbt` (organization members), and
guardians (not members; family portal only).

- Learners: profile with payer (MA ID, hidden from RBTs), guardian contact,
  preferred language, and CMDE / ITP review / consent dates with due-date
  alerts on the home page.
- Schedule with recurring appointments and email reminders.
- Session notes (web and offline mobile), program trials, VB-MAPP, curriculum
  library, treatment plans with approval workflow, ITP import.
- Service authorizations with utilization alerts.
- Reports: session notes audit, billing worksheet (claim readiness per
  session), staff hours for payroll (admins), EIDBI 1:16 supervision mandate
  computed from 97153/97154 notes.
- Family portal (`/portal`): per-learner access granted by email; upcoming
  sessions, goals with progress, approved treatment plan.

## User preferences

- Work on a feature branch; the owner reviews and tests before anything is
  merged or published.
- Clinical rules that are assumptions (unit rounding, CMDE/ITP intervals,
  1:16 codes, payroll workweek) live as named constants and are listed in
  `docs/build-out-plan.md` for the owner to confirm.

## Gotchas

### Launch release source

Publish only the registered Replit artifacts in `artifacts/portia-site` and
`artifacts/api-server`. Root-level `*.tar.gz`, `gcp/`, and `infra/` deployment
material is retained historical tooling and is not an Aspire launch source.

### First-admin bootstrap
New sign-ins default to `role=rbt, status=pending` and cannot access the app until an admin activates them. This creates a chicken-and-egg problem for the very first account.

**Solution:** set the `BOOTSTRAP_ADMIN_EMAIL` environment variable before deploying. When this is set and the users table is **empty**, the first sign-in whose Clerk primary email matches that address is automatically provisioned as `admin/active`. The window closes the moment any user row exists — all subsequent sign-ins go through the normal pending queue.

```
BOOTSTRAP_ADMIN_EMAIL=you@example.com
```

The bootstrap fires once, logs clearly (`Bootstrap: first admin account auto-provisioned`), and requires no code changes or temporary backdoor endpoints. After the first admin is in, remove the env var (or leave it — it is a no-op once users exist).

### Schema changes on Replit

Replit applies `lib/db/src/schema` on Publish. In the development workspace run
`pnpm --filter @workspace/db run push` after pulling schema changes, or pages
that select the new columns fail with "column does not exist". If push offers
to drop or rename anything, stop: some older objects were created by the SQL
migrations, not the schema.

### Route order and the family portal

Clinical routers install a pathless `requireTenant`, which rejects everyone
who is not an active organization member, including guardians. The portal
router must stay registered before the first clinical router in
`src/routes/index.ts`. Every portal route checks the learner against the
caller's active `guardian_access` grants and returns 404 otherwise.

### Codegen

After editing `openapi.yaml`, run `pnpm --filter @workspace/api-spec run codegen`.
The current Orval emits zod 4's `zod.uuid()` while the generated schemas use
zod 3; `lib/api-spec/fix-zod-uuid.mjs` rewrites it to `zod.string().uuid()` as
part of the codegen script.

### Marketing images

`attached_assets/portia-logo.png` and `attached_assets/generated_images/`
(`data_vis.png`, `therapy_session.png`) are imported via `@assets` by the
marketing pages and the promo video. Only these files are committed; the other
files in the Replit workspace's `attached_assets/` are screenshots and
documents that may contain client information and must stay out of git.

### Tests that need a database

Six API test files (email delivery, notifications, identity repository, ITP
import concurrency, route composition) need `DATABASE_URL` and fail without
it. Everything else runs with `pnpm --filter @workspace/api-server exec vitest run`
and `pnpm run test:portia-site`.

### Airtable sync

`artifacts/api-server/src/lib/airtable/mapping.ts` references Airtable tables
and fields by ID. If a field is deleted and recreated in Airtable, its ID
changes and must be updated there. The sync only reads Airtable.

### Unused code

`lib/integrations-openai-ai-react` is not imported anywhere and does not
typecheck on its own (no React dependency); it is left out of the root build.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
