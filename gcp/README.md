# Aspire Pro — Google Cloud Deployment Guide

## Architecture

| Component | GCP Service | Why |
|-----------|------------|-----|
| API server | Cloud Run (`aspire-api`) | Serverless, scales to zero |
| Database | Cloud SQL (PostgreSQL 16) | Managed, encrypted at rest, daily backups |
| Frontend | Cloud Run (`aspire-frontend`, nginx) | Single-command redeploy, no Firebase dependency |
| Container images | Artifact Registry (`us-central1-docker.pkg.dev/aspire-pro-aba/aspire/`) | gcr.io is retired |
| Secrets | Secret Manager | Encrypted, audited, no env files |

## Prerequisites

- [gcloud CLI](https://cloud.google.com/sdk/docs/install) authenticated to the `aspire-pro-aba` project
- Billing enabled on the project
- Cloud Build, Artifact Registry, and Cloud Run APIs enabled (done once by `gcp/setup.sh`)

> **No local Docker required.** The deploy script uses `gcloud builds submit` (Cloud Build) to
> build and push the image, which avoids the `docker push` connection errors seen in Cloud Shell.

## One-time setup

```bash
export CLERK_PUBLISHABLE_KEY="pk_live_..."
export CLERK_SECRET_KEY="sk_live_..."
bash gcp/setup.sh
```

`setup.sh` enables APIs, creates Cloud SQL, stores secrets in Secret Manager, and deploys the API.
Save the output — it prints the API URL and database password.

It will (in order):
1. Enable GCP APIs
2. Create a Cloud SQL PostgreSQL instance (~5 min)
3. Create the database and user
4. Store secrets in Secret Manager
5. Build and push the Docker image
6. Run database migrations (via `gcp/migrate.sh`)
7. Deploy the API to Cloud Run

### How database migrations work

`gcp/migrate.sh` uses **pre-generated SQL files** (in `lib/db/drizzle/`) applied
via `psql`, instead of `drizzle-kit push`.  This is necessary because Cloud Shell
blocks the esbuild install scripts that drizzle-kit needs to process TypeScript,
and pnpm workspace resolution also fails without the full monorepo.

**Running migrations (initial deploy or after schema changes):**

```bash
# Requirement: psql must be installed
# Cloud Shell:  sudo apt-get install -y postgresql-client
# macOS:        brew install libpq && brew link --force libpq

export DB_PASSWORD="<password from setup.sh output>"
bash gcp/migrate.sh
```

The script is **idempotent** — it tracks applied migrations in a
`_drizzle_migrations` table and skips files that have already run.  Re-running
it after a partial failure or a fresh deploy is always safe.

**When you change the database schema** (add a table, column, index, etc.):

```bash
# Step 1 — Generate SQL on Replit (where drizzle-kit works):
cd lib/db && npx drizzle-kit generate
# Commit the new *.sql file that appears in lib/db/drizzle/

# Step 2 — Apply in Cloud Shell:
export DB_PASSWORD="<password>"
bash gcp/migrate.sh
```

## Deploying the frontend (one command, idempotent)

```bash
export CLERK_PUBLISHABLE_KEY="pk_live_..."
bash gcp/deploy-frontend.sh
```

The script:
1. Builds the Vite site (`NODE_ENV=production`, `BASE_PATH=/`)
2. Stages a minimal Cloud Build context: `dist/public` + `nginx.conf` + `Dockerfile`
3. Runs `gcloud builds submit` → pushes `aspire-frontend:latest` to Artifact Registry
4. Deploys (or updates) the `aspire-frontend` Cloud Run service in `us-central1`

Run it again any time code changes — it is fully idempotent.

## nginx proxy

The Cloud Run container runs nginx on port 8080. It:
- Serves the SPA from `/usr/share/nginx/html` with an `index.html` fallback
- Proxies `/api/*` → `https://aspire-api-712787018400.us-central1.run.app` with
  `proxy_ssl_server_name on` and a `Host` header override (required for Cloud Run mTLS)
- Sets long-lived `Cache-Control: immutable` on `/assets/` (hashed filenames)

The nginx config is generated inline by `deploy-frontend.sh`; edit the heredoc there to change proxy targets or add headers.

## Redeploying the API after code changes

```bash
# Build & push via Cloud Build, then roll out
gcloud builds submit . \
  --tag=us-central1-docker.pkg.dev/aspire-pro-aba/aspire/aspire-api:latest \
  --project=aspire-pro-aba

gcloud run deploy aspire-api \
  --image=us-central1-docker.pkg.dev/aspire-pro-aba/aspire/aspire-api:latest \
  --region=us-central1
```

> Do **not** use `gcr.io` — it is retired. Use Artifact Registry (`us-central1-docker.pkg.dev/...`).

## Mapping aspireaba.net (first deploy only)

```bash
gcloud run domain-mappings create \
  --service=aspire-frontend \
  --domain=aspireaba.net \
  --region=us-central1
```

Follow the DNS instructions printed by the command (add a CNAME or A record at your registrar).
SSL is provisioned automatically once DNS propagates (~1 hour).

## Activating your admin account (first deploy only)

```bash
gcloud sql connect aspire-db --user=aspire --database=aspire_pro
```

```sql
UPDATE users SET role = 'admin', status = 'active'
WHERE email = 'admin@aspirehealmn.com';
```

## Sign the HIPAA BAA

1. Go to https://console.cloud.google.com/iam-admin/hipaa
2. Accept Google Cloud's HIPAA Business Associate Amendment
3. Save a copy for compliance documentation

## Estimated monthly cost

| Service | Est. cost |
|---------|-----------|
| Cloud Run — API (low traffic) | $0–10 |
| Cloud Run — Frontend (low traffic) | $0–5 |
| Cloud SQL db-f1-micro | $7–10 |
| Artifact Registry | <$1 |
| Secret Manager | <$1 |
| Cloud Build | ~$0 (free tier) |
| **Total** | **~$10–25/mo** |

## HIPAA checklist (after deployment)

- [ ] HIPAA BAA signed with Google Cloud (see above)
- [ ] HIPAA BAA signed with Clerk (contact sales@clerk.com) or replace with self-hosted auth
- [ ] Owner badge shows Administrator and one-time bootstrap binding is removed
- [ ] Cloud SQL automated backups and PITR verified with `bash gcp/production-readiness.sh audit`
- [ ] Fresh backup and temporary restore drill completed before real client data
- [ ] Cloud SQL encryption at rest confirmed (on by default)
- [ ] Access logs enabled in Cloud Run (on by default)
- [ ] Written Risk Assessment completed
- [ ] Workforce training documented
- [ ] Incident Response Policy written
- [ ] Business Associate Agreement template ready for sub-contractors

Validate the production-readiness helper after changing it:

```bash
bash gcp/tests/production-readiness.test.sh
```
