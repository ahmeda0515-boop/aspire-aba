# Aspire ABA — GCP Migration Runbook (HIPAA)

> **STOP:** Do not process real client data until every step in Phase 0 is complete and the BAA is signed.

---

## Overview

| Layer | From | To |
|---|---|---|
| API server | Replit (Node/Express) | Cloud Run (`aspire-api`, `us-central1`) |
| Frontend | Replit static | Firebase Hosting |
| Database | Replit PostgreSQL | Cloud SQL PostgreSQL 16 |
| Secrets | Replit env vars | GCP Secret Manager |
| Auth | Clerk (dev keys) | Clerk (production keys, Enterprise BAA) |
| DNS | Replit domain | aspireaba.net → GCP load balancer |

Scripts referenced below live in `infra/`. Make them executable first:

```bash
chmod +x infra/provision-gcp.sh infra/setup-secrets.sh infra/migrate-db.sh infra/deploy.sh
```

---

## Phase 0 — HIPAA Prerequisites (human action required)

These steps **must** happen before any PHI touches GCP infrastructure.

### 0.1 Sign the GCP HIPAA BAA

1. Sign in to the [GCP Console](https://console.cloud.google.com) as the project owner.
2. Navigate to **IAM & Admin → Data Privacy**.
3. Accept the **HIPAA Business Associate Agreement**.
4. Screenshot and save the confirmation — you'll need it for your risk assessment.

GCP's BAA covers: Cloud Run, Cloud SQL, Secret Manager, Artifact Registry, Firebase Hosting, Cloud CDN, Cloud Storage. It does **not** automatically cover third-party services (e.g. Clerk).

### 0.2 Sign the Clerk BAA

Clerk requires its **Enterprise plan** for a BAA. Options:

| Option | Action |
|---|---|
| Upgrade Clerk to Enterprise | Contact Clerk sales → request BAA → upgrade plan |
| Replace Clerk with self-hosted auth | Use `replit-auth` skill to migrate to Replit Auth, or deploy Keycloak on Cloud Run |

Until a Clerk BAA is signed, **do not** store PHI in any field that flows through Clerk (user metadata, session claims, etc.). Names and emails in Clerk user profiles are PHI for your use case.

### 0.3 Create the GCP project

```bash
gcloud projects create aspire-aba-prod --name="Aspire ABA Production"
gcloud billing projects link aspire-aba-prod --billing-account=YOUR_BILLING_ACCOUNT_ID
```

Set the project ID throughout all scripts:
```bash
export GCP_PROJECT_ID=aspire-aba-prod
```

### 0.4 Policy documentation (required before go-live)

Minnesota EIDBI providers must maintain:
- **Risk Analysis** — document PHI flows, threats, safeguards (HIPAA §164.308(a)(1))
- **Workforce Training Log** — document staff training on PHI handling
- **Incident Response Plan** — procedure for breaches
- **BAA registry** — list of all business associates (GCP, Clerk, any other SaaS)

These are legal requirements, not optional. Template resources: [HHS Security Risk Assessment Tool](https://www.healthit.gov/topic/privacy-security-and-hipaa/security-risk-assessment-tool).

---

## Phase 1 — Provision GCP Infrastructure

```bash
./infra/provision-gcp.sh
```

This script:
- Enables required APIs (Cloud Run, Cloud SQL, Secret Manager, Artifact Registry, VPC Access)
- Creates Artifact Registry repository `aspire`
- Creates service account `aspire-api-sa` with least-privilege IAM roles
- Creates a VPC Serverless Connector for Cloud SQL private-IP access
- Creates Cloud SQL PostgreSQL 16 instance `aspire-db` (private IP, automated backups, PITR)
- Creates database `aspire` and user `aspire_api`

After the script completes, note the **private IP** printed at the end — you'll need it in the next step.

---

## Phase 2 — Migrate Secrets

```bash
./infra/setup-secrets.sh
```

You will be prompted to paste values for:

| Secret | Where to find it |
|---|---|
| `DATABASE_URL` | `postgresql://aspire_api:<PASSWORD>@<PRIVATE_IP>/aspire?sslmode=require` |
| `CLERK_SECRET_KEY` | Clerk Dashboard → API Keys → Secret key (`sk_live_…`) |
| `SESSION_SECRET` | Generate: `openssl rand -hex 64` |

> **Never** commit these values to git or paste them into chat.

### GitHub Actions secrets

In your GitHub repo → Settings → Secrets and variables → Actions, add:

| Secret name | Value |
|---|---|
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | Output of Workload Identity pool setup (see §2.1) |
| `GCP_DEPLOY_SA` | `github-deploy@aspire-aba-prod.iam.gserviceaccount.com` |
| `VITE_CLERK_PUBLISHABLE_KEY` | Clerk Dashboard → API Keys → Publishable key (`pk_live_…`) |
| `FIREBASE_SERVICE_ACCOUNT` | JSON key for Firebase deploy SA (see Firebase console) |

### 2.1 Workload Identity Federation (keyless CI auth)

```bash
# Create a pool
gcloud iam workload-identity-pools create github-pool \
  --location global \
  --display-name "GitHub Actions"

# Create a provider
gcloud iam workload-identity-pools providers create-oidc github-provider \
  --location global \
  --workload-identity-pool github-pool \
  --display-name "GitHub OIDC" \
  --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository" \
  --issuer-uri "https://token.actions.githubusercontent.com"

# Grant the GitHub repo permission to impersonate the deploy SA
POOL_ID=$(gcloud iam workload-identity-pools describe github-pool \
  --location global --format="value(name)")

gcloud iam service-accounts add-iam-policy-binding \
  github-deploy@aspire-aba-prod.iam.gserviceaccount.com \
  --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/$POOL_ID/attribute.repository/YOUR_ORG/YOUR_REPO"

# Print the provider resource name (paste into GitHub secret GCP_WORKLOAD_IDENTITY_PROVIDER)
gcloud iam workload-identity-pools providers describe github-provider \
  --location global \
  --workload-identity-pool github-pool \
  --format="value(name)"
```

Create the deploy SA:
```bash
gcloud iam service-accounts create github-deploy \
  --display-name "GitHub Actions deploy SA"

for role in roles/run.admin roles/artifactregistry.writer roles/firebase.admin \
            roles/secretmanager.secretAccessor roles/cloudsql.client; do
  gcloud projects add-iam-policy-binding aspire-aba-prod \
    --member="serviceAccount:github-deploy@aspire-aba-prod.iam.gserviceaccount.com" \
    --role="$role"
done
```

---

## Phase 3 — Database Migration

### 3.1 Export from Replit

In Replit's shell (while the old database is still live):

```bash
pg_dump "$DATABASE_URL" \
  --no-owner --no-acl \
  --format=custom \
  --file=aspire-$(date +%Y%m%d).dump
```

Download the `.dump` file from Replit.

### 3.2 Import to Cloud SQL

Install the Cloud SQL Auth Proxy locally:
```bash
curl -fsSL https://storage.googleapis.com/cloud-sql-connectors/cloud-sql-proxy/v2.12.0/cloud-sql-proxy.$(uname -s | tr '[:upper:]' '[:lower:]').amd64 \
  -o /usr/local/bin/cloud-sql-proxy && chmod +x /usr/local/bin/cloud-sql-proxy
```

Start the proxy and restore:
```bash
cloud-sql-proxy aspire-aba-prod:us-central1:aspire-db --port 5433 &

pg_restore \
  --host=localhost --port=5433 \
  --username=aspire_api --dbname=aspire \
  --no-owner --no-acl \
  aspire-$(date +%Y%m%d).dump

kill %1
```

### 3.3 Apply schema (Drizzle push)

```bash
./infra/migrate-db.sh
```

Verify row counts match between Replit and Cloud SQL before proceeding.

---

## Phase 4 — First Deployment

### 4.1 Connect Firebase CLI to the project

```bash
npm install -g firebase-tools
firebase login
firebase use aspire-aba-prod
```

### 4.2 Deploy everything

```bash
./infra/deploy.sh
```

Or push to `main` — GitHub Actions runs the full pipeline automatically.

### 4.3 Smoke test

```bash
# API health
curl https://aspireaba.net/api/healthz

# Sign in to the web app, create a test learner, add a session note
# Verify the note appears and data is correct
```

---

## Phase 5 — DNS Cutover

### 5.1 Get the Firebase Hosting IP

```bash
dig aspire-aba-prod.web.app A
```

Firebase Hosting serves through a shared IP range. For a custom domain with SSL:

1. **Firebase Console → Hosting → Add custom domain** → enter `aspireaba.net`
2. Follow the DNS verification steps (add a TXT record to your DNS provider)
3. Firebase provisions a managed SSL certificate automatically
4. Update DNS A records at your registrar to the IPs Firebase provides

### 5.2 TTL strategy

Before cutover, lower the TTL on `aspireaba.net` to 60 seconds. After cutover is verified, restore to 3600.

---

## Phase 6 — Retire Replit Deployment

Once DNS is propagated and end-to-end tests pass on GCP:

1. Set Replit deployment to inactive (do not delete — keep as a backup for 30 days)
2. Archive or delete the Replit database after confirming all data is on Cloud SQL
3. Remove Replit env vars containing PHI from the Replit Secrets panel
4. Update the team on the new deployment URL

---

## Ongoing Operations

### Deploy a new version

```bash
# Push to main → GitHub Actions deploys automatically
git push origin main

# Or manually:
./infra/deploy.sh --api-only   # just the API
./infra/deploy.sh --frontend-only  # just the frontend
```

### View Cloud Run logs

```bash
gcloud logging read \
  'resource.type=cloud_run_revision AND resource.labels.service_name=aspire-api' \
  --project=aspire-aba-prod \
  --limit=50 \
  --format="table(timestamp,jsonPayload.msg,jsonPayload.level)"
```

### Production availability and error alerts

Configure the production monitoring checks after the custom domain is serving
traffic. The helper is safe to rerun: it reuses the email notification channel,
uptime checks, and alert policies with the names it manages.

```bash
# Keep the recipient out of shell history where possible.
read -r -p "Production alert email: " ALERT_EMAIL
bash gcp/setup-monitoring.sh \
  --alert-email "$ALERT_EMAIL" \
  --confirm-recipient
unset ALERT_EMAIL
```

The first run creates (or finds) the Google Cloud email notification channel.
Google sends a verification code to that address; enter it at the script's
prompt. The helper does not enable alert policies until the channel reports as
verified. `--confirm-recipient` is an explicit confirmation that the supplied
address should receive production alerts.

After verification, it configures:

- HTTPS uptime checks every minute from USA, Europe, and Asia Pacific locations
  for `https://aspireaba.net/` and
  `https://aspireaba.net/api/healthz`.
- One alert policy per endpoint after two minutes of failed uptime checks.
- Separate `aspire-frontend` and `aspire-api` Cloud Run policies when 5xx
  responses exceed 2% over a five-minute evaluation window.

The helper ends by requesting both public endpoints and fails if either does
not return a successful response. It only operates in the `aspire-pro-aba`
project and all policy names and alert documentation identify services or
endpoints only.

**When an availability alert arrives**

1. Check the affected URL from a separate network and review the policy's
   incident timeline.
2. Review the impacted Cloud Run service logs and the active revision:

   ```bash
   gcloud logging read \
     'resource.type=cloud_run_revision AND resource.labels.service_name=SERVICE_NAME' \
     --project=aspire-pro-aba --limit=100 --order=desc
   gcloud run services describe SERVICE_NAME \
     --region=us-central1 --project=aspire-pro-aba
   ```

3. If a recent deployment is failing, send traffic back to the last healthy
   revision, then confirm the public URL returns HTTP 2xx.

   ```bash
   gcloud run revisions list \
     --service=SERVICE_NAME --region=us-central1 --project=aspire-pro-aba
   gcloud run services update-traffic SERVICE_NAME \
     --region=us-central1 --project=aspire-pro-aba \
     --to-revisions=HEALTHY_REVISION=100
   ```

4. Leave the incident open until the uptime check recovers from multiple
   regions.

**When a Cloud Run 5xx-rate alert arrives**

1. Read recent logs for the named service and identify the erroring route,
   exception, or upstream dependency.
2. Compare the active revision with the most recent deployment. Roll back to a
   known-good revision when the new revision is the source of the errors.
3. Confirm the service's 5xx ratio remains below 2% for the next five-minute
   window before resolving the incident.

**Test notification delivery without taking production offline**

In **Google Cloud Console → Monitoring → Alerting → Edit notification
channels**, find `aspire-frontend and aspire-api production alerts` and use its
**Test notification** action. Confirm receipt at the verified address. Do not
deliberately make the public site or API unhealthy to test alerts.

### Rollback API to previous revision

```bash
# List revisions
gcloud run revisions list --service=aspire-api --region=us-central1

# Route 100% traffic to a previous revision
gcloud run services update-traffic aspire-api \
  --region=us-central1 \
  --to-revisions=aspire-api-REVISION=100
```

### Update a secret

```bash
echo -n "new-value" | gcloud secrets versions add SECRET_NAME --data-file=-
# Cloud Run picks up the new version on the next container start.
# Force a new revision:
gcloud run services update aspire-api --region=us-central1 --quiet
```

### Backup verification

Use the production-readiness helper to audit the live owner bootstrap binding,
Cloud SQL automated backups, seven-day retention, point-in-time recovery, and
a successful backup no older than 36 hours:

```bash
bash gcp/production-readiness.sh audit
```

After confirming the signed-in owner is shown as **Administrator** in the live
app, apply the required backup policy and create a fresh on-demand backup:

```bash
bash gcp/production-readiness.sh apply
```

Enabling PITR on an existing Cloud SQL instance restarts it and can briefly
interrupt API requests. The apply mode requires explicit confirmation before
making that change.

Run a non-destructive restore drill before entering real client data and
quarterly thereafter:

```bash
bash gcp/production-readiness.sh restore-drill
```

The drill creates a temporary instance from a recent point in time, verifies
that it is runnable and contains the expected database, labels the instance as
owned by that specific drill, then deletes it. The temporary instance can incur
a small charge while it exists. If automatic cleanup fails, the script exits
with an error and prints the exact instance name and manual cleanup commands;
it never silently reports a successful drill while a clone remains.

For a valid PITR target, the helper selects a timestamp one minute behind the
current time and only continues when that point is safely after the latest
completed backup. If a backup just finished, wait two minutes and rerun the
drill. The helper submits the clone asynchronously and waits for the Cloud SQL
operation without a fixed timeout, so a slow restore is not mistaken for a
failed one. If the operation wait itself fails, the helper treats the request
as unresolved even when the destination is not visible yet. It exits nonzero
and prints the operation ID, destination name, and commands to monitor, label,
and remove any clone that appears.

---

## Cost Estimate (monthly, USD)

| Service | Config | Est. cost |
|---|---|---|
| Cloud Run | ~1,000 req/day, 512 MB, scale-to-zero | ~$0–5 |
| Cloud SQL | `db-g1-small`, 10 GB SSD | ~$25 |
| Firebase Hosting | <1 GB/month | ~$0 |
| Artifact Registry | <1 GB images | ~$0.10 |
| Secret Manager | <6 secrets, <10k accesses | ~$0.06 |
| VPC Connector | `f1-micro` | ~$7 |
| **Total** | | **~$32–40/month** |

Costs scale linearly with traffic. Cloud SQL is the dominant fixed cost.

---

## Security Checklist

- [ ] HIPAA BAA signed with Google Cloud
- [ ] HIPAA BAA signed with Clerk (or Clerk replaced with self-hosted auth)
- [ ] Cloud SQL has no public IP (private IP only via VPC connector)
- [ ] All secrets in Secret Manager (none in environment or code)
- [ ] Cloud Run service account has only minimum required IAM roles
- [ ] Artifact Registry images scanned for vulnerabilities (enable Container Analysis API)
- [ ] Cloud Audit Logs enabled for Secret Manager and Cloud SQL access
- [ ] Firebase Hosting security headers in place (X-Frame-Options, nosniff, referrer policy)
- [ ] Clerk production keys active (not development/test keys)
- [ ] Database user `aspire_api` has only SELECT/INSERT/UPDATE/DELETE, not DDL
- [ ] Automated backups and PITR verified for Cloud SQL
- [ ] Risk analysis documented and signed
- [ ] Workforce HIPAA training completed and logged
