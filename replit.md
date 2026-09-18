# [Project name]

_Replace the heading above with the project's name, and this line with one sentence describing what this app does for users._

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL` — Postgres connection string

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

_Populate as you build — short repo map plus pointers to the source-of-truth file for DB schema, API contracts, theme files, etc._

## Architecture decisions

- External Clerk is the identity provider; Aspire's PostgreSQL records remain
  authoritative for tenant membership, roles, clinical access, and audit data.
- `aspireaba.net` is the marketing domain. The application and all sign-in
  traffic use `https://app.aspireaba.net`.
- Authorization usage is maintained by API transactions. Production correctness
  must not depend on PostgreSQL functions or triggers that Replit Publish does
  not install from the declarative schema.

## Product

_Describe the high-level user-facing capabilities of this app once they exist._

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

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

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
