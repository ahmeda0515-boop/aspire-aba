#!/usr/bin/env bash
# =============================================================================
# Aspire ABA — GCP Resource Provisioning
#
# Creates all GCP infrastructure that must exist before the first deployment:
#   • Artifact Registry repository
#   • Service account + IAM roles
#   • VPC connector (for Cloud SQL private IP)
#   • Cloud SQL PostgreSQL 16 instance
#   • Cloud SQL database + user
#
# IMPORTANT: Sign the HIPAA BAA in the GCP console BEFORE running this script.
# (GCP Console → IAM & Admin → Data Privacy → HIPAA Business Associate Agreement)
#
# Usage:
#   GCP_PROJECT_ID=aspire-aba-prod ./infra/provision-gcp.sh
# =============================================================================
set -euo pipefail

GCP_PROJECT_ID="${GCP_PROJECT_ID:-aspire-aba-prod}"
REGION="${GCP_REGION:-us-central1}"
DB_INSTANCE="aspire-db"
DB_NAME="aspire"
DB_USER="aspire_api"
VPC_CONNECTOR="aspire-vpc-connector"
SA_NAME="aspire-api-sa"
REGISTRY_REPO="aspire"

log() { echo "[provision] $*"; }
die() { echo "[provision] ERROR: $*" >&2; exit 1; }

command -v gcloud &>/dev/null || die "gcloud CLI not found"
gcloud config set project "$GCP_PROJECT_ID" --quiet

SA_EMAIL="$SA_NAME@${GCP_PROJECT_ID}.iam.gserviceaccount.com"

# ── Enable required APIs ──────────────────────────────────────────────────────
log "Enabling GCP APIs (this may take a minute) …"
gcloud services enable \
  run.googleapis.com \
  sqladmin.googleapis.com \
  secretmanager.googleapis.com \
  artifactregistry.googleapis.com \
  vpcaccess.googleapis.com \
  cloudbuild.googleapis.com \
  --quiet

# ── Artifact Registry ─────────────────────────────────────────────────────────
log "Creating Artifact Registry repo: $REGISTRY_REPO …"
gcloud artifacts repositories create "$REGISTRY_REPO" \
  --repository-format docker \
  --location "$REGION" \
  --description "Aspire ABA container images" \
  --quiet 2>/dev/null || log "  (already exists)"

# ── Service account ───────────────────────────────────────────────────────────
log "Creating service account: $SA_NAME …"
gcloud iam service-accounts create "$SA_NAME" \
  --display-name "Aspire API — Cloud Run runtime SA" \
  --quiet 2>/dev/null || log "  (already exists)"

log "Granting IAM roles to $SA_EMAIL …"
for role in \
  roles/cloudsql.client \
  roles/secretmanager.secretAccessor \
  roles/run.invoker; do
  gcloud projects add-iam-policy-binding "$GCP_PROJECT_ID" \
    --member="serviceAccount:$SA_EMAIL" \
    --role="$role" \
    --quiet
done

# ── VPC Serverless Connector ───────────────────────────────────────────────────
log "Creating VPC connector: $VPC_CONNECTOR …"
gcloud compute networks vpc-access connectors create "$VPC_CONNECTOR" \
  --region "$REGION" \
  --range "10.8.0.0/28" \
  --quiet 2>/dev/null || log "  (already exists)"

# ── Private Service Access (required for private-IP Cloud SQL) ────────────────
# Allocate a reserved IP range for Google-managed services on the default VPC,
# then create the Service Networking peering connection.  Both steps are
# idempotent — they succeed silently if the resource already exists.
log "Enabling Service Networking API …"
gcloud services enable servicenetworking.googleapis.com --quiet

log "Allocating Private Service Access IP range …"
gcloud compute addresses create google-managed-services-default \
  --global \
  --purpose VPC_PEERING \
  --prefix-length 16 \
  --network default \
  --quiet 2>/dev/null || log "  (range already exists)"

log "Creating VPC peering connection for Private Service Access …"
gcloud services vpc-peerings connect \
  --service servicenetworking.googleapis.com \
  --ranges google-managed-services-default \
  --network default \
  --quiet 2>/dev/null || log "  (peering already exists)"

# ── Cloud SQL ─────────────────────────────────────────────────────────────────
log "Creating Cloud SQL instance: $DB_INSTANCE (PostgreSQL 16) …"
log "  This takes 5–10 minutes."
gcloud sql instances create "$DB_INSTANCE" \
  --database-version POSTGRES_16 \
  --tier db-g1-small \
  --region "$REGION" \
  --no-assign-ip \
  --network default \
  --enable-google-private-path \
  --storage-type SSD \
  --storage-size 10GB \
  --storage-auto-increase \
  --backup-start-time 03:00 \
  --enable-point-in-time-recovery \
  --retained-backups-count 7 \
  --retained-transaction-log-days 7 \
  --maintenance-window-day SUN \
  --maintenance-window-hour 4 \
  --database-flags max_connections=100 \
  --quiet 2>/dev/null || log "  (already exists)"

log "Creating database: $DB_NAME …"
gcloud sql databases create "$DB_NAME" \
  --instance "$DB_INSTANCE" \
  --quiet 2>/dev/null || log "  (already exists)"

log "Creating database user: $DB_USER …"
printf "Enter a strong password for the '$DB_USER' database user: "
read -rs DB_PASSWORD
echo ""
[ -z "$DB_PASSWORD" ] && die "Password cannot be empty."

gcloud sql users create "$DB_USER" \
  --instance "$DB_INSTANCE" \
  --password "$DB_PASSWORD" \
  --quiet 2>/dev/null || {
  log "User may already exist; updating password …"
  gcloud sql users set-password "$DB_USER" \
    --instance "$DB_INSTANCE" \
    --password "$DB_PASSWORD" \
    --quiet
}

INSTANCE_CONNECTION_NAME="$GCP_PROJECT_ID:$REGION:$DB_INSTANCE"
PRIVATE_IP=$(gcloud sql instances describe "$DB_INSTANCE" \
  --format="value(ipAddresses[].ipAddress)" | tr ',' '\n' | grep -v '^$' | head -1)

echo ""
echo "──────────────────────────────────────────────────────────"
echo "  Cloud SQL instance ready!"
echo "  Connection name : $INSTANCE_CONNECTION_NAME"
echo "  Private IP      : $PRIVATE_IP"
echo ""
echo "  DATABASE_URL to store in Secret Manager:"
echo "  postgresql://$DB_USER:<PASSWORD>@$PRIVATE_IP/$DB_NAME?sslmode=require"
echo "──────────────────────────────────────────────────────────"
echo ""
log "Run ./infra/setup-secrets.sh next to store DATABASE_URL and other secrets."
