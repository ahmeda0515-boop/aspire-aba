#!/usr/bin/env bash
# Deploy the Vite frontend to Cloud Run (nginx) via Cloud Build + Artifact Registry.
# Run from the workspace root in Cloud Shell after the API is already deployed.
#
# Usage:
#   export CLERK_PUBLISHABLE_KEY="pk_live_..."
#   bash gcp/deploy-frontend.sh
#
# Idempotent — safe to re-run after any code change.
set -euo pipefail

# Always run from the extracted project root. This makes the script safe to
# launch from Cloud Shell's home directory as well as from the project itself.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# ── Config ────────────────────────────────────────────────────────────────────
PROJECT_ID="aspire-pro-aba"
REGION="us-central1"
SERVICE_NAME="aspire-frontend"
REPO="aspire"                         # Artifact Registry repository name
IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPO}/aspire-frontend"
API_URL="https://aspire-api-712787018400.us-central1.run.app"
PORT=8080
APP_ORIGIN="${ASPIRE_APP_ORIGIN:-https://app.aspireaba.net}"

if [[ ! "$APP_ORIGIN" =~ ^https://[A-Za-z0-9.-]+$ ]]; then
  echo "ASPIRE_APP_ORIGIN must be an HTTPS origin without a path (for example, https://app.aspireaba.net)." >&2
  exit 1
fi

APP_DOMAIN="${APP_ORIGIN#https://}"

CLERK_PUBLISHABLE_KEY="${CLERK_PUBLISHABLE_KEY:?Set CLERK_PUBLISHABLE_KEY to your pk_live_... value}"
# ─────────────────────────────────────────────────────────────────────────────

# 1. Install pnpm if missing
if ! command -v pnpm &>/dev/null; then
  echo "▶ Installing pnpm"
  npm install -g pnpm
fi

# 2. Install workspace deps
echo "▶ Installing workspace dependencies"
pnpm install --frozen-lockfile --ignore-scripts

# 3. Build the Vite frontend
echo "▶ Building frontend (NODE_ENV=production)"
VITE_CLERK_PUBLISHABLE_KEY="$CLERK_PUBLISHABLE_KEY" \
ASPIRE_APP_ORIGIN="$APP_ORIGIN" \
BASE_PATH="/" \
NODE_ENV=production \
PORT="$PORT" \
  pnpm --filter @workspace/portia-site run build

# 4. Stage a minimal Cloud Build context
#    (only dist/ + nginx.conf + Dockerfile — avoids uploading the whole monorepo)
STAGE_DIR="$(mktemp -d)"
trap 'rm -rf "$STAGE_DIR"' EXIT

echo "▶ Staging Cloud Build context in $STAGE_DIR"
cp -r artifacts/portia-site/dist/public "$STAGE_DIR/public"

# nginx.conf — serves the SPA and proxies /api/ to Cloud Run
cat > "$STAGE_DIR/nginx.conf" <<'NGINX'
worker_processes auto;
error_log /dev/stderr warn;
pid /tmp/nginx.pid;

events { worker_connections 1024; }

http {
    include       /etc/nginx/mime.types;
    default_type  application/octet-stream;
    sendfile      on;
    gzip          on;
    gzip_types    text/plain text/css application/json application/javascript text/xml application/xml application/xml+rss text/javascript;

    server {
        listen 8080;
        server_name _;

        root /usr/share/nginx/html;
        index index.html;

        # Proxy /api/* → API Cloud Run service
        location /api/ {
            proxy_pass         https://aspire-api-712787018400.us-central1.run.app/api/;
            proxy_ssl_server_name on;
            proxy_set_header   Host aspire-api-712787018400.us-central1.run.app;
             proxy_set_header   X-Forwarded-Host $host;
            proxy_set_header   X-Real-IP $remote_addr;
            proxy_set_header   X-Forwarded-For $proxy_add_x_forwarded_for;
            proxy_set_header   X-Forwarded-Proto $scheme;
        }

        # SPA fallback — all non-file routes serve index.html
        location / {
            try_files $uri $uri/ /index.html;
        }

        # Long-lived cache for hashed assets
        location /assets/ {
            expires 1y;
            add_header Cache-Control "public, max-age=31536000, immutable";
        }

        # Security headers
        add_header X-Frame-Options "SAMEORIGIN" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    }
}
NGINX

# Dockerfile — copies built assets + config into the official nginx image
cat > "$STAGE_DIR/Dockerfile" <<'DOCKERFILE'
FROM nginx:1.27-alpine
# Remove default nginx config
RUN rm /etc/nginx/conf.d/default.conf
COPY nginx.conf /etc/nginx/nginx.conf
COPY public /usr/share/nginx/html
EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]
DOCKERFILE

# 5. Ensure Artifact Registry repository exists
echo "▶ Ensuring Artifact Registry repository '${REPO}' exists"
gcloud artifacts repositories describe "$REPO" \
  --location="$REGION" \
  --project="$PROJECT_ID" &>/dev/null \
  || gcloud artifacts repositories create "$REPO" \
       --repository-format=docker \
       --location="$REGION" \
       --project="$PROJECT_ID" \
       --description="Aspire Pro container images"

# 6. Build & push image via Cloud Build (avoids local docker push limitations)
echo "▶ Submitting Cloud Build (builds image and pushes to Artifact Registry)"
gcloud builds submit "$STAGE_DIR" \
  --tag="${IMAGE}:latest" \
  --project="$PROJECT_ID"

# 7. Deploy to Cloud Run
echo "▶ Deploying to Cloud Run service '${SERVICE_NAME}'"
gcloud run deploy "$SERVICE_NAME" \
  --image="${IMAGE}:latest" \
  --platform=managed \
  --region="$REGION" \
  --port="$PORT" \
  --allow-unauthenticated \
  --project="$PROJECT_ID"

echo ""
echo "✅ Frontend deployed!"
SERVICE_URL=$(gcloud run services describe "$SERVICE_NAME" \
  --region="$REGION" \
  --project="$PROJECT_ID" \
  --format="value(status.url)")
echo "   Cloud Run URL : $SERVICE_URL"
echo "   Application sign-in origin : $APP_ORIGIN"
echo "   Google Cloud custom domain : https://aspireaba.net"
echo ""
echo "   If this is the first deploy, map aspireaba.net:"
echo "   gcloud run domain-mappings create --service=$SERVICE_NAME --domain=aspireaba.net --region=$REGION"
