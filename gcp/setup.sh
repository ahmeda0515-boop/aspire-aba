#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Aspire Pro — GCP one-shot setup
# Run this once from the workspace root after setting the variables below.
# Requires: gcloud CLI, docker, firebase-tools  (npm i -g firebase-tools)
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

# ── CONFIGURE THESE ──────────────────────────────────────────────────────────
PROJECT_ID="aspire-pro-aba"          # GCP project ID (must be globally unique)
REGION="us-central1"                  # GCP region (change if preferred)
DB_INSTANCE="aspire-db"               # Cloud SQL instance name
DB_NAME="aspire_pro"                  # PostgreSQL database name
DB_USER="aspire"                      # PostgreSQL user
DB_PASSWORD="$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 24)"
SERVICE_NAME="aspire-api"             # Cloud Run service name
IMAGE="gcr.io/$PROJECT_ID/$SERVICE_NAME"

# Secrets — set these before running (do NOT commit real values)
CLERK_PUBLISHABLE_KEY="${CLERK_PUBLISHABLE_KEY:?Set CLERK_PUBLISHABLE_KEY}"
CLERK_SECRET_KEY="${CLERK_SECRET_KEY:?Set CLERK_SECRET_KEY}"
SESSION_SECRET="${SESSION_SECRET:-$(openssl rand -base64 32)}"
# ─────────────────────────────────────────────────────────────────────────────

echo "▶ Creating GCP project: $PROJECT_ID"
gcloud projects create "$PROJECT_ID" --name="Aspire Pro ABA" || true
gcloud config set project "$PROJECT_ID"

echo "▶ Linking billing account (opens browser if needed)"
BILLING=$(gcloud billing accounts list --format="value(name)" --limit=1)
gcloud billing projects link "$PROJECT_ID" --billing-account="$BILLING"

echo "▶ Enabling GCP APIs"
gcloud services enable \
  run.googleapis.com \
  sqladmin.googleapis.com \
  cloudbuild.googleapis.com \
  containerregistry.googleapis.com \
  secretmanager.googleapis.com \
  --project="$PROJECT_ID"

echo "▶ Creating Cloud SQL instance (takes ~5 min)"
gcloud sql instances create "$DB_INSTANCE" \
  --database-version=POSTGRES_16 \
  --tier=db-f1-micro \
  --edition=ENTERPRISE \
  --region="$REGION" \
  --storage-type=SSD \
  --storage-size=10GB \
  --backup \
  --backup-start-time=03:00 \
  --project="$PROJECT_ID"

echo "▶ Creating database and user"
gcloud sql databases create "$DB_NAME" --instance="$DB_INSTANCE"
gcloud sql users create "$DB_USER" \
  --instance="$DB_INSTANCE" \
  --password="$DB_PASSWORD"

# Connection string for Cloud Run (uses Cloud SQL socket)
INSTANCE_CONNECTION="${PROJECT_ID}:${REGION}:${DB_INSTANCE}"
DATABASE_URL="postgresql://${DB_USER}:${DB_PASSWORD}@/${DB_NAME}?host=/cloudsql/${INSTANCE_CONNECTION}"

echo "▶ Storing secrets in Secret Manager"
printf '%s' "$DATABASE_URL"            | gcloud secrets create DATABASE_URL           --data-file=- --project="$PROJECT_ID" 2>/dev/null || \
printf '%s' "$DATABASE_URL"            | gcloud secrets versions add DATABASE_URL      --data-file=- --project="$PROJECT_ID"

printf '%s' "$CLERK_PUBLISHABLE_KEY"   | gcloud secrets create CLERK_PUBLISHABLE_KEY  --data-file=- --project="$PROJECT_ID" 2>/dev/null || \
printf '%s' "$CLERK_PUBLISHABLE_KEY"   | gcloud secrets versions add CLERK_PUBLISHABLE_KEY --data-file=- --project="$PROJECT_ID"

printf '%s' "$CLERK_SECRET_KEY"        | gcloud secrets create CLERK_SECRET_KEY        --data-file=- --project="$PROJECT_ID" 2>/dev/null || \
printf '%s' "$CLERK_SECRET_KEY"        | gcloud secrets versions add CLERK_SECRET_KEY  --data-file=- --project="$PROJECT_ID"

printf '%s' "$SESSION_SECRET"          | gcloud secrets create SESSION_SECRET          --data-file=- --project="$PROJECT_ID" 2>/dev/null || \
printf '%s' "$SESSION_SECRET"          | gcloud secrets versions add SESSION_SECRET    --data-file=- --project="$PROJECT_ID"

echo "▶ Building Docker image"
gcloud auth configure-docker --quiet
docker build -f artifacts/api-server/Dockerfile -t "$IMAGE:latest" .
docker push "$IMAGE:latest"

echo "▶ Granting Cloud Run service account access to secrets and Cloud SQL"
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format="value(projectNumber)")
SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:$SA" --role="roles/cloudsql.client"
for SECRET in DATABASE_URL CLERK_PUBLISHABLE_KEY CLERK_SECRET_KEY SESSION_SECRET; do
  gcloud secrets add-iam-policy-binding $SECRET \
    --member="serviceAccount:$SA" --role="roles/secretmanager.secretAccessor" \
    --project="$PROJECT_ID"
done

echo "▶ Deploying API to Cloud Run"
gcloud run deploy "$SERVICE_NAME" \
  --image="$IMAGE:latest" \
  --region="$REGION" \
  --platform=managed \
  --allow-unauthenticated \
  --port=8080 \
  --add-cloudsql-instances="$INSTANCE_CONNECTION" \
  --set-secrets="DATABASE_URL=DATABASE_URL:latest,CLERK_PUBLISHABLE_KEY=CLERK_PUBLISHABLE_KEY:latest,CLERK_SECRET_KEY=CLERK_SECRET_KEY:latest,SESSION_SECRET=SESSION_SECRET:latest" \
  --set-env-vars="NODE_ENV=production" \
  --min-instances=0 \
  --max-instances=10 \
  --memory=512Mi \
  --project="$PROJECT_ID"

API_URL=$(gcloud run services describe "$SERVICE_NAME" \
  --region="$REGION" --format="value(status.url)" --project="$PROJECT_ID")

echo ""
echo "✅ API live at: $API_URL"
echo "   DB password (save this!): $DB_PASSWORD"
echo "DB_PASSWORD=$DB_PASSWORD" >> gcp/credentials.txt
echo ""
echo "Next steps:"
echo "  1. Push the database schema:  DB_PASSWORD='$DB_PASSWORD' bash gcp/migrate.sh"
echo "  2. Deploy the frontend:        API_URL='$API_URL' bash gcp/deploy-frontend.sh"
echo "  3. Sign the HIPAA BAA:         https://console.cloud.google.com/iam-admin/hipaa"
