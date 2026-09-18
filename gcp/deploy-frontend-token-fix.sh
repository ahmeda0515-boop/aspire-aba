#!/usr/bin/env bash
# Deploy the frontend revision that sends Clerk Bearer tokens to the API.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -f "$SCRIPT_DIR/package.json" ]]; then
  ROOT="$SCRIPT_DIR"
else
  ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
fi

PROJECT_ID="aspire-pro-aba"

echo "Loading the production Clerk publishable key from Secret Manager..."
CLERK_PUBLISHABLE_KEY="$(
  gcloud secrets versions access latest \
    --secret=CLERK_PUBLISHABLE_KEY \
    --project="$PROJECT_ID"
)"
export CLERK_PUBLISHABLE_KEY

cleanup() {
  unset CLERK_PUBLISHABLE_KEY
}
trap cleanup EXIT

cd "$ROOT"
bash "$ROOT/gcp/deploy-frontend.sh"

echo
echo "Frontend token authentication fix deployed."
echo "Open a new Incognito window, sign in at https://app.aspireaba.net, and try Add Learner again."