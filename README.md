# Aspire ABA

Full-stack web app scaffold.

## Stack

- [Next.js](https://nextjs.org) (App Router, TypeScript, Turbopack)
- [Tailwind CSS](https://tailwindcss.com)
- [Prisma](https://www.prisma.io) + PostgreSQL (via `@prisma/adapter-pg`)
- [Vitest](https://vitest.dev) + Testing Library
- ESLint + Prettier

## Getting started

```bash
npm install --legacy-peer-deps
```

> `--legacy-peer-deps` works around an npm 10.x arborist bug
> (`Cannot read properties of null (reading 'edgesOut')`) triggered by this
> dependency graph. It is not a project requirement otherwise.

Copy the env file and point it at a real Postgres database:

```bash
cp .env.example .env
```

Apply the schema and generate the Prisma client (also runs automatically via
`postinstall`):

```bash
npm run prisma:migrate
```

Run the dev server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Scripts

| Command                   | Description                  |
| ------------------------- | ---------------------------- |
| `npm run dev`             | Start the dev server         |
| `npm run build`           | Production build             |
| `npm run start`           | Run the production build     |
| `npm run lint`            | ESLint                       |
| `npm run typecheck`       | `tsc --noEmit`               |
| `npm run test`            | Run tests once               |
| `npm run test:watch`      | Run tests in watch mode      |
| `npm run format`          | Format with Prettier         |
| `npm run format:check`    | Check formatting             |
| `npm run prisma:generate` | Regenerate the Prisma client |
| `npm run prisma:migrate`  | Create/apply a dev migration |

## Project structure

- `src/app` — Next.js App Router pages
- `src/lib/prisma.ts` — shared Prisma client singleton
- `prisma/schema.prisma` — database schema (replace the placeholder `User`
  model with real domain models)
- `prisma7.config.ts` — Prisma CLI config (migrations path, datasource URL)
- `.github/workflows/ci.yml` — lint, typecheck, format check, test, build on
  every push/PR
- `.claude/hooks/session-start.sh` — installs dependencies for Claude Code on
  the web sessions

## Notes

- Prisma 7 requires an explicit [driver adapter](https://pris.ly/d/prisma7-client-config)
  instead of reading `DATABASE_URL` straight from `schema.prisma`; see
  `src/lib/prisma.ts`.
- `npm audit` reports advisories in Prisma's own dev-tooling dependencies
  (`mysql2`, `deepmerge-ts`). They're unused at runtime for this
  PostgreSQL-only project; `npm audit fix --force` would downgrade Prisma to
  an older major version, so it's left alone pending an upstream fix.
