#!/usr/bin/env bash
# Deploy the API revision that pins Clerk authentication to the configured
# production instance instead of deriving it from Cloud Run's proxy hostname.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -f "$SCRIPT_DIR/package.json" ]]; then
  ROOT="$SCRIPT_DIR"
else
  ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
fi
PROJECT_ID="aspire-pro-aba"
REGION="us-central1"
SERVICE_NAME="aspire-api"
REPO="aspire"
IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPO}/${SERVICE_NAME}:clerk-auth-fix"

cd "$ROOT"

# Cloud Build's --tag flow expects Dockerfile at the context root. The API
# Dockerfile already uses the workspace root as its build context.
cp artifacts/api-server/Dockerfile Dockerfile
trap 'rm -f "$ROOT/Dockerfile"' EXIT

echo "Building the corrected API image..."
gcloud builds submit "$ROOT" \
  --tag="$IMAGE" \
  --project="$PROJECT_ID"

echo "Deploying the corrected API image..."
gcloud run deploy "$SERVICE_NAME" \
  --image="$IMAGE" \
  --project="$PROJECT_ID" \
  --region="$REGION" \
  --platform=managed \
  --allow-unauthenticated \
  --port=8080

echo
echo "API authentication fix deployed."
echo "Open a new Incognito window, sign in at https://app.aspireaba.net, and try Add Learner again."