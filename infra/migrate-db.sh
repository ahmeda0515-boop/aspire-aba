#!/usr/bin/env bash
# =============================================================================
# Aspire ABA — Run Drizzle migrations against Cloud SQL
#
# Uses the Cloud SQL Auth Proxy so you never need to open a public IP.
# Requires: gcloud CLI authenticated, cloud-sql-proxy in PATH.
#
# Install proxy:
#   curl -fsSL https://storage.googleapis.com/cloud-sql-connectors/cloud-sql-proxy/v2.12.0/cloud-sql-proxy.$(uname -s | tr '[:upper:]' '[:lower:]').amd64 \
#     -o /usr/local/bin/cloud-sql-proxy && chmod +x /usr/local/bin/cloud-sql-proxy
#
# Usage:
#   GCP_PROJECT_ID=aspire-aba-prod ./infra/migrate-db.sh
# =============================================================================
set -euo pipefail

GCP_PROJECT_ID="${GCP_PROJECT_ID:-aspire-aba-prod}"
GCP_REGION="${GCP_REGION:-us-central1}"
DB_INSTANCE="aspire-db"
PROXY_PORT=5433   # use 5433 to avoid conflicting with a local postgres on 5432

log() { echo "[migrate] $*"; }
die() { echo "[migrate] ERROR: $*" >&2; exit 1; }

command -v gcloud         &>/dev/null || die "gcloud not found"
command -v cloud-sql-proxy &>/dev/null || die "cloud-sql-proxy not found (see script header)"
command -v pnpm           &>/dev/null || die "pnpm not found"

INSTANCE_NAME="$GCP_PROJECT_ID:$GCP_REGION:$DB_INSTANCE"

log "Fetching DATABASE_URL from Secret Manager …"
RAW_URL=$(gcloud secrets versions access latest \
  --secret=DATABASE_URL \
  --project="$GCP_PROJECT_ID")

log "Starting Cloud SQL Auth Proxy on port $PROXY_PORT …"
cloud-sql-proxy "$INSTANCE_NAME" --port "$PROXY_PORT" &
PROXY_PID=$!
cleanup() { kill "$PROXY_PID" 2>/dev/null || true; }
trap cleanup EXIT

sleep 3  # let the proxy establish the tunnel

# Rewrite the host portion to localhost:PROXY_PORT for the proxy connection
PROXY_URL=$(echo "$RAW_URL" | sed -E "s|@[^/]+/|@localhost:$PROXY_PORT/|")

log "Running Drizzle schema push …"
DATABASE_URL="$PROXY_URL" pnpm --filter @workspace/db run push

log "✓ Migrations complete."
