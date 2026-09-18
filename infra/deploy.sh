#!/usr/bin/env bash
# =============================================================================
# Aspire ABA — GCP Deployment Script
# Builds and deploys the API server to Cloud Run and the frontend to Firebase.
#
# Prerequisites (run setup-secrets.sh first on a fresh project):
#   gcloud auth login
#   gcloud config set project $GCP_PROJECT_ID
#   firebase login
#
# Usage:
#   ./infra/deploy.sh [--api-only | --frontend-only] [--image-tag TAG]
# =============================================================================
set -euo pipefail

# ── Config ───────────────────────────────────────────────────────────────────
GCP_PROJECT_ID="${GCP_PROJECT_ID:-aspire-aba-prod}"
GCP_REGION="${GCP_REGION:-us-central1}"
SERVICE_NAME="aspire-api"
REGISTRY="$GCP_REGION-docker.pkg.dev/$GCP_PROJECT_ID/aspire/api"
IMAGE_TAG="${IMAGE_TAG:-$(git rev-parse --short HEAD 2>/dev/null || date +%s)}"
FULL_IMAGE="$REGISTRY:$IMAGE_TAG"

DEPLOY_API=true
DEPLOY_FRONTEND=true

# ── Argument parsing ─────────────────────────────────────────────────────────
for arg in "$@"; do
  case "$arg" in
    --api-only)      DEPLOY_FRONTEND=false ;;
    --frontend-only) DEPLOY_API=false ;;
    --image-tag)     shift; IMAGE_TAG="$1"; FULL_IMAGE="$REGISTRY:$IMAGE_TAG" ;;
  esac
done

# ── Helpers ──────────────────────────────────────────────────────────────────
log() { echo "[deploy] $*"; }
die() { echo "[deploy] ERROR: $*" >&2; exit 1; }

require_cmd() {
  command -v "$1" &>/dev/null || die "'$1' not found. Install it and re-run."
}

require_cmd gcloud
require_cmd docker
require_cmd pnpm

PROJECT_NUMBER=$(gcloud projects describe "$GCP_PROJECT_ID" --format="value(projectNumber)")

# ── API: build + push container ───────────────────────────────────────────────
if $DEPLOY_API; then
  log "Configuring Docker auth for Artifact Registry …"
  gcloud auth configure-docker "$GCP_REGION-docker.pkg.dev" --quiet

  log "Building container image: $FULL_IMAGE"
  # Build from workspace root so the multi-stage Dockerfile can COPY lib/* paths
  docker build \
    --file artifacts/api-server/Dockerfile \
    --tag "$FULL_IMAGE" \
    --tag "$REGISTRY:latest" \
    --platform linux/amd64 \
    .

  log "Pushing image to Artifact Registry …"
  docker push "$FULL_IMAGE"
  docker push "$REGISTRY:latest"

  log "Deploying to Cloud Run ($SERVICE_NAME @ $GCP_REGION) …"
  # Substitute placeholders in the service YAML
  CLOUD_RUN_YAML=$(mktemp /tmp/cloud-run-XXXXXX.yaml)
  sed \
    -e "s|PROJECT_ID|$GCP_PROJECT_ID|g" \
    -e "s|PROJECT_NUMBER|$PROJECT_NUMBER|g" \
    -e "s|IMAGE_TAG|$IMAGE_TAG|g" \
    infra/cloud-run.yaml > "$CLOUD_RUN_YAML"

  gcloud run services replace "$CLOUD_RUN_YAML" \
    --region "$GCP_REGION" \
    --quiet

  rm -f "$CLOUD_RUN_YAML"

  log "Cloud Run deployment complete."
  gcloud run services describe "$SERVICE_NAME" \
    --region "$GCP_REGION" \
    --format="value(status.url)"
fi

# ── Frontend: build + deploy to Firebase Hosting ─────────────────────────────
if $DEPLOY_FRONTEND; then
  require_cmd firebase

  log "Building frontend …"
  # VITE_API_BASE_URL is intentionally blank — Firebase Hosting rewrites /api/**
  # to Cloud Run, so relative URLs work without change.
  NODE_ENV=production pnpm --filter @workspace/portia-site run build

  log "Deploying frontend to Firebase Hosting …"
  firebase deploy --only hosting \
    --project "$GCP_PROJECT_ID" \
    --config artifacts/portia-site/firebase.json \
    --non-interactive

  log "Firebase Hosting deployment complete."
fi

log "✓ All done. Image: $FULL_IMAGE"
