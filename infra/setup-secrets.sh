#!/usr/bin/env bash
# =============================================================================
# Aspire ABA — GCP Secret Manager Bootstrap
#
# Run this ONCE when setting up a new GCP project.
# It creates secrets and lets you paste the values interactively.
# Values are never written to disk.
#
# Usage:
#   GCP_PROJECT_ID=aspire-aba-prod ./infra/setup-secrets.sh
# =============================================================================
set -euo pipefail

GCP_PROJECT_ID="${GCP_PROJECT_ID:-aspire-aba-prod}"
REGION="${GCP_REGION:-us-central1}"

log()  { echo "[secrets] $*"; }
die()  { echo "[secrets] ERROR: $*" >&2; exit 1; }

command -v gcloud &>/dev/null || die "gcloud CLI not found"

gcloud config set project "$GCP_PROJECT_ID" --quiet

# ── Helper: create (or add a version to) a secret ────────────────────────────
upsert_secret() {
  local name="$1"
  local description="$2"

  # Create the secret resource if it doesn't exist yet
  if ! gcloud secrets describe "$name" --quiet &>/dev/null; then
    log "Creating secret: $name"
    gcloud secrets create "$name" \
      --replication-policy automatic \
      --labels "app=aspire-api,env=production" \
      --quiet
  else
    log "Secret exists, adding new version: $name"
  fi

  echo ""
  echo "──────────────────────────────────────────"
  echo "  Secret : $name"
  echo "  Desc   : $description"
  echo "──────────────────────────────────────────"
  printf "  Paste value (input hidden): "
  read -rs value
  echo ""

  [ -z "$value" ] && die "Value for $name cannot be empty."

  printf '%s' "$value" | \
    gcloud secrets versions add "$name" \
      --data-file=- \
      --quiet

  log "✓ $name stored in Secret Manager."
}

# ── Secrets required by the API server ───────────────────────────────────────
upsert_secret "DATABASE_URL" \
  "Cloud SQL PostgreSQL connection string — postgresql://user:pass@/dbname?host=/cloudsql/PROJECT:REGION:INSTANCE"

upsert_secret "EXTERNAL_CLERK_LIVE_PUBLISHABLE_KEY" \
  "External Clerk Production Publishable Key (pk_live_…) — from Clerk Dashboard > API Keys"

upsert_secret "EXTERNAL_CLERK_LIVE_SECRET_KEY" \
  "External Clerk Production Secret Key (sk_live_…) — from Clerk Dashboard > API Keys"

upsert_secret "SESSION_SECRET" \
  "Random 64-char hex string for Express session signing (openssl rand -hex 64)"

upsert_secret "BOOTSTRAP_ADMIN_EMAIL" \
  "Email address of the first admin user — auto-promoted to active/admin on first login. Remove this secret after the initial admin account is created."

# ── Grant Cloud Run service account access ────────────────────────────────────
SA_EMAIL="aspire-api-sa@${GCP_PROJECT_ID}.iam.gserviceaccount.com"

log "Granting secretAccessor role to $SA_EMAIL …"
for secret in DATABASE_URL EXTERNAL_CLERK_LIVE_PUBLISHABLE_KEY EXTERNAL_CLERK_LIVE_SECRET_KEY SESSION_SECRET BOOTSTRAP_ADMIN_EMAIL; do
  gcloud secrets add-iam-policy-binding "$secret" \
    --member="serviceAccount:$SA_EMAIL" \
    --role="roles/secretmanager.secretAccessor" \
    --quiet
done

log "✓ All secrets configured and IAM bindings set."
echo ""
echo "Next step: run ./infra/provision-gcp.sh to create Cloud SQL and VPC resources."
