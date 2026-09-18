#!/usr/bin/env bash
# Apply database migrations to Cloud SQL using pre-generated SQL files.
#
# WHY THIS APPROACH (not drizzle-kit push):
#   Cloud Shell blocks esbuild install scripts required by drizzle-kit to
#   process TypeScript, and pnpm workspace resolution fails without the full
#   monorepo.  Instead, we apply the pre-generated SQL files from
#   lib/db/drizzle/ directly via psql — no Node.js needed at all.
#
# ── TWO-STEP FLOW WHEN THE SCHEMA CHANGES ───────────────────────────────────
#
#   Step 1 — Generate SQL on Replit (where drizzle-kit works):
#     cd lib/db && npx drizzle-kit generate
#   Commit the new file that appears in lib/db/drizzle/*.sql.
#
#   Step 2 — Apply in Cloud Shell (or any machine with psql + gcloud):
#     export DB_PASSWORD="<password from setup.sh output>"
#     bash gcp/migrate.sh
#
# ── IDEMPOTENCY ──────────────────────────────────────────────────────────────
#   The script tracks every applied migration in a _drizzle_migrations table.
#   Re-running the script is safe — already-applied files are skipped.
#   The drizzle --> statement-breakpoint markers are valid SQL line comments
#   (-- prefix) so the files can be piped to psql without any pre-processing.
#
# ── REQUIREMENTS ─────────────────────────────────────────────────────────────
#   psql (apt-get install -y postgresql-client  or  brew install libpq)
#   gcloud CLI authenticated (gcloud auth login)
#   DB_PASSWORD env var set
#
set -euo pipefail

PROJECT_ID="aspire-pro-aba"   # must match setup.sh
REGION="us-central1"
DB_INSTANCE="aspire-db"
DB_NAME="aspire_pro"
DB_USER="aspire"

INSTANCE_CONNECTION="${PROJECT_ID}:${REGION}:${DB_INSTANCE}"
DB_PASSWORD="${DB_PASSWORD:?Set DB_PASSWORD to the value saved from setup.sh output}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIGRATIONS_DIR="${SCRIPT_DIR}/../lib/db/drizzle"

PSQL_URL="postgresql://${DB_USER}:${DB_PASSWORD}@localhost:5433/${DB_NAME}"

# ── psql availability check ───────────────────────────────────────────────────
if ! command -v psql &>/dev/null; then
  echo "❌ psql not found."
  echo "   Cloud Shell: sudo apt-get install -y postgresql-client"
  echo "   macOS:       brew install libpq && brew link --force libpq"
  exit 1
fi

# ── Cloud SQL Auth Proxy ──────────────────────────────────────────────────────
if command -v cloud-sql-proxy &>/dev/null; then
  echo "▶ Using system cloud-sql-proxy"
else
  echo "▶ Downloading Cloud SQL Auth Proxy"
  OS="$(uname -s | tr '[:upper:]' '[:lower:]')"
  ARCH="$(uname -m)"
  [ "$ARCH" = "x86_64" ] && ARCH="amd64"
  [ "$ARCH" = "arm64" ]  && ARCH="arm64"
  curl -fsSL -o /usr/local/bin/cloud-sql-proxy \
    "https://storage.googleapis.com/cloud-sql-connectors/cloud-sql-proxy/v2.14.1/cloud-sql-proxy.${OS}.${ARCH}"
  chmod +x /usr/local/bin/cloud-sql-proxy
fi

echo "▶ Starting Cloud SQL Auth Proxy on port 5433"
cloud-sql-proxy --port 5433 "$INSTANCE_CONNECTION" &
PROXY_PID=$!
trap 'kill $PROXY_PID 2>/dev/null || true' EXIT

# Wait for proxy to be ready (up to 20 s)
echo -n "  Waiting for proxy to be ready"
READY=0
for i in $(seq 1 20); do
  if psql "$PSQL_URL" -c "SELECT 1" &>/dev/null 2>&1; then
    READY=1
    echo " ✓"
    break
  fi
  echo -n "."
  sleep 1
done
if [ "$READY" -eq 0 ]; then
  echo ""
  echo "❌ Proxy did not become ready in time. Check gcloud auth and instance name."
  exit 1
fi

# ── Migration tracking table ──────────────────────────────────────────────────
echo "▶ Ensuring migration tracking table exists"
psql "$PSQL_URL" -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE IF NOT EXISTS _drizzle_migrations (
  id         serial      PRIMARY KEY,
  hash       text        NOT NULL UNIQUE,
  created_at bigint      NOT NULL DEFAULT EXTRACT(EPOCH FROM now())::bigint
);
SQL

# ── Check if this is a fresh database ────────────────────────────────────────
TABLE_COUNT=$(psql "$PSQL_URL" -t -c \
  "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'users';" \
  | tr -d ' ')

if [ "$TABLE_COUNT" -gt "0" ]; then
  # The core schema already exists (possibly from a previous drizzle-kit push).
  # Record the baseline migration as applied so it won't run again.
  BASELINE=$(ls "${MIGRATIONS_DIR}"/*.sql 2>/dev/null | sort | head -n1)
  if [ -n "$BASELINE" ]; then
    BASELINE_HASH="$(basename "${BASELINE%.sql}")"
    psql "$PSQL_URL" -c \
      "INSERT INTO _drizzle_migrations (hash) VALUES ('${BASELINE_HASH}') ON CONFLICT (hash) DO NOTHING;" \
      &>/dev/null || true
  fi
fi

# ── Apply each SQL file that hasn't been recorded yet ────────────────────────
APPLIED=0
SKIPPED=0

shopt -s nullglob
SQL_FILES=("${MIGRATIONS_DIR}"/*.sql)
shopt -u nullglob

if [ ${#SQL_FILES[@]} -eq 0 ]; then
  echo "⚠  No SQL files found in ${MIGRATIONS_DIR}"
  echo "   Run 'cd lib/db && npx drizzle-kit generate' on Replit to generate them."
  exit 1
fi

for sql_file in $(printf '%s\n' "${SQL_FILES[@]}" | sort); do
  filename="$(basename "$sql_file")"
  hash="${filename%.sql}"

  already_applied=$(psql "$PSQL_URL" -t -c \
    "SELECT COUNT(*) FROM _drizzle_migrations WHERE hash = '${hash}';" \
    | tr -d ' ')

  if [ "$already_applied" -gt "0" ]; then
    echo "  ↩  Skipping  ${filename}  (already applied)"
    SKIPPED=$((SKIPPED + 1))
    continue
  fi

  echo "  ▶  Applying  ${filename}"
  # The --> statement-breakpoint markers are valid SQL line comments (-- prefix)
  # so the file can be piped directly to psql without pre-processing.
  psql "$PSQL_URL" -v ON_ERROR_STOP=1 -f "$sql_file"

  psql "$PSQL_URL" -c \
    "INSERT INTO _drizzle_migrations (hash) VALUES ('${hash}') ON CONFLICT (hash) DO NOTHING;"

  APPLIED=$((APPLIED + 1))
done

echo ""
echo "✅ Migrations complete — applied: ${APPLIED}, skipped: ${SKIPPED}"
