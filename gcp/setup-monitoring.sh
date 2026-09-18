#!/usr/bin/env bash
# Configure production availability and Cloud Run error-rate alerts for Aspire.
#
# Usage:
#   bash gcp/setup-monitoring.sh \
#     --alert-email "$ALERT_EMAIL" \
#     --confirm-recipient
#
# The email address is used only as the Google Cloud email-notification
# recipient. It is never included in alert names, policy text, or output.
set -euo pipefail

PROJECT_ID="aspire-pro-aba"
PUBLIC_HOST="aspireaba.net"
PUBLIC_URL="https://${PUBLIC_HOST}"
REGION="us-central1"
ALERT_EMAIL=""
CONFIRM_RECIPIENT=false

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

log() { printf '[monitoring] %s\n' "$*"; }
pass() { printf '[PASS] %s\n' "$*"; }
die() { printf '[monitoring] ERROR: %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'USAGE'
Usage:
  bash gcp/setup-monitoring.sh --alert-email EMAIL --confirm-recipient

Creates or updates monitoring only in the aspire-pro-aba project:
  - HTTPS uptime checks for https://aspireaba.net/ and /api/healthz every minute
    from the USA, Europe, and Asia Pacific checker regions.
  - Email alerts after two minutes of availability failure.
  - Separate five-minute 5xx-rate alerts above 2% for aspire-frontend and
    aspire-api.

The first run creates an email notification channel and exits until Google
Cloud's verification code has been entered. No alert policy is enabled before
the notification channel is verified.
USAGE
}

require_tools() {
  for command_name in gcloud curl python3; do
    command -v "$command_name" >/dev/null 2>&1 ||
      die "Required command not found: $command_name"
  done
}

parse_args() {
  while (($#)); do
    case "$1" in
      --alert-email)
        (($# >= 2)) || die "--alert-email requires an email address"
        ALERT_EMAIL="$2"
        shift 2
        ;;
      --confirm-recipient)
        CONFIRM_RECIPIENT=true
        shift
        ;;
      --help|-h)
        usage
        exit 0
        ;;
      *)
        die "Unknown argument: $1"
        ;;
    esac
  done

  [[ -n "$ALERT_EMAIL" ]] || die "Pass the verified recipient with --alert-email"
  [[ "$ALERT_EMAIL" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]] ||
    die "--alert-email must be a valid email address"
  $CONFIRM_RECIPIENT ||
    die "Pass --confirm-recipient after confirming the supplied address should receive production alerts"
}

verify_context() {
  local account active_project
  account="$(gcloud config get-value account 2>/dev/null || true)"
  [[ -n "$account" && "$account" != "(unset)" ]] ||
    die "No active gcloud account. Run gcloud auth login first."

  gcloud projects describe "$PROJECT_ID" --format="value(projectId)" >/dev/null
  active_project="$(gcloud config get-value project 2>/dev/null || true)"
  log "Using fixed monitoring project: $PROJECT_ID"
  if [[ "$active_project" != "$PROJECT_ID" ]]; then
    log "The active gcloud project is not changed; every command is explicitly scoped."
  fi
}

verify_cloud_run_services() {
  local service_name
  for service_name in aspire-frontend aspire-api; do
    gcloud run services describe "$service_name" \
      --region="$REGION" \
      --project="$PROJECT_ID" \
      --format="value(metadata.name)" >/dev/null
    pass "Found Cloud Run service $service_name in $REGION"
  done
}

enable_monitoring_api() {
  gcloud services enable monitoring.googleapis.com \
    --project="$PROJECT_ID" \
    --quiet
}

api_get() {
  local path="$1"
  curl -fsS \
    -H "Authorization: Bearer $(gcloud auth print-access-token)" \
    "https://monitoring.googleapis.com/v3/${path}"
}

api_list_json() {
  local path="$1"
  local collection_key="$2"
  local output_file="$3"
  local page_token=""
  local page_file="$TMP_DIR/api-list-page.json"
  local items_file="$TMP_DIR/api-list-items.json"
  local merged_file="$TMP_DIR/api-list-merged.json"
  local -a curl_args

  printf '[]\n' > "$items_file"
  while :; do
    curl_args=(
      -fsS
      -H "Authorization: Bearer $(gcloud auth print-access-token)"
      --get
      --data-urlencode "pageSize=100"
    )
    if [[ -n "$page_token" ]]; then
      curl_args+=(--data-urlencode "pageToken=$page_token")
    fi
    curl "${curl_args[@]}" \
      "https://monitoring.googleapis.com/v3/${path}" > "$page_file"

    page_token="$(
      python3 - "$items_file" "$page_file" "$collection_key" "$merged_file" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    items = json.load(handle)
with open(sys.argv[2], encoding="utf-8") as handle:
    page = json.load(handle)
items.extend(page.get(sys.argv[3], []))
with open(sys.argv[4], "w", encoding="utf-8") as handle:
    json.dump(items, handle)
print(page.get("nextPageToken", ""))
PY
    )"
    mv "$merged_file" "$items_file"
    [[ -n "$page_token" ]] || break
  done

  python3 - "$items_file" "$collection_key" > "$output_file" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    items = json.load(handle)
print(json.dumps({sys.argv[2]: items}))
PY
}

api_post_json() {
  local path="$1"
  local payload_file="$2"
  curl -fsS \
    -H "Authorization: Bearer $(gcloud auth print-access-token)" \
    -H "Content-Type: application/json" \
    -X POST \
    --data-binary "@$payload_file" \
    "https://monitoring.googleapis.com/v3/${path}"
}

api_patch_json() {
  local path="$1"
  local update_mask="$2"
  local payload_file="$3"
  curl -fsS \
    -H "Authorization: Bearer $(gcloud auth print-access-token)" \
    -H "Content-Type: application/json" \
    -X PATCH \
    --data-binary "@$payload_file" \
    "https://monitoring.googleapis.com/v3/${path}?updateMask=${update_mask}"
}

notification_channel_json() {
  api_list_json \
    "projects/${PROJECT_ID}/notificationChannels" \
    "notificationChannels" \
    "$TMP_DIR/channels.json"
  python3 - "$TMP_DIR/channels.json" "$ALERT_EMAIL" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    channels = json.load(handle).get("notificationChannels", [])

managed_name = "aspire-frontend and aspire-api production alerts"
managed_matches = [
    channel for channel in channels
    if channel.get("type") == "email" and channel.get("displayName") == managed_name
]
email_matches = [
    channel for channel in channels
    if channel.get("type") == "email"
    and channel.get("labels", {}).get("email_address") == sys.argv[2]
]
if len(managed_matches) > 1:
    raise SystemExit(f"More than one email notification channel is named: {managed_name}")
if len(email_matches) > 1:
    raise SystemExit("More than one email notification channel exists for this recipient.")

if managed_matches:
    channel = managed_matches[0]
    listed_email = channel.get("labels", {}).get("email_address", "")
    if listed_email and "*" not in listed_email and listed_email != sys.argv[2]:
        raise SystemExit(
            "The managed notification channel uses a different recipient. "
            "Confirm the intended address in Google Cloud before continuing."
        )
    print(json.dumps(channel))
elif email_matches:
    print(json.dumps(email_matches[0]))
PY
}

ensure_notification_channel() {
  local channel
  channel="$(notification_channel_json)"

  if [[ -z "$channel" ]]; then
    python3 - "$ALERT_EMAIL" > "$TMP_DIR/new-channel.json" <<'PY'
import json
import sys

print(json.dumps({
    "type": "email",
    "displayName": "aspire-frontend and aspire-api production alerts",
    "description": "Production availability and Cloud Run error notifications",
    "labels": {"email_address": sys.argv[1]},
    "enabled": True,
}))
PY
    log "Creating the email notification channel."
    channel="$(api_post_json "projects/${PROJECT_ID}/notificationChannels" "$TMP_DIR/new-channel.json")"
  else
    log "Reusing the existing email notification channel."
  fi

  CHANNEL_NAME="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["name"])' <<<"$channel")"
  CHANNEL_STATUS="$(python3 -c 'import json,sys; print(json.load(sys.stdin).get("verificationStatus", "VERIFICATION_STATUS_UNSPECIFIED"))' <<<"$channel")"

  python3 - "$CHANNEL_NAME" > "$TMP_DIR/update-channel.json" <<'PY'
import json
import sys

print(json.dumps({
    "name": sys.argv[1],
    "displayName": "aspire-frontend and aspire-api production alerts",
    "description": "Production availability and Cloud Run error notifications",
    "enabled": True,
}))
PY
  channel="$(
    api_patch_json \
      "$CHANNEL_NAME" \
      "display_name,description,enabled" \
      "$TMP_DIR/update-channel.json"
  )"
  CHANNEL_STATUS="$(python3 -c 'import json,sys; print(json.load(sys.stdin).get("verificationStatus", "VERIFICATION_STATUS_UNSPECIFIED"))' <<<"$channel")"

  if [[ "$CHANNEL_STATUS" != "VERIFIED" ]]; then
    log "Requesting an email verification code from Google Cloud."
    printf '{}\n' > "$TMP_DIR/send-verification.json"
    api_post_json \
      "${CHANNEL_NAME}:sendVerificationCode" \
      "$TMP_DIR/send-verification.json" >/dev/null

    cat <<'NOTICE'

Google Cloud sent a verification code to the supplied email address.
No alert policy is enabled until the notification channel is verified.
NOTICE
    if [[ ! -t 0 ]]; then
      die "Rerun interactively and enter the Google Cloud verification code."
    fi

    local verification_code
    read -r -p "Google Cloud verification code: " verification_code
    [[ -n "$verification_code" ]] || die "A verification code is required."
    python3 - "$verification_code" > "$TMP_DIR/verify-channel.json" <<'PY'
import json
import sys

print(json.dumps({"code": sys.argv[1]}))
PY
    channel="$(
      api_post_json \
        "${CHANNEL_NAME}:verify" \
        "$TMP_DIR/verify-channel.json"
    )"
    CHANNEL_STATUS="$(python3 -c 'import json,sys; print(json.load(sys.stdin).get("verificationStatus", "VERIFICATION_STATUS_UNSPECIFIED"))' <<<"$channel")"
    [[ "$CHANNEL_STATUS" == "VERIFIED" ]] ||
      die "Google Cloud did not report the notification channel as verified."
  fi
  pass "Email notification channel is verified"
}

find_uptime_check() {
  local display_name="$1"
  api_list_json \
    "projects/${PROJECT_ID}/uptimeCheckConfigs" \
    "uptimeCheckConfigs" \
    "$TMP_DIR/uptime-checks.json"
  python3 - "$TMP_DIR/uptime-checks.json" "$display_name" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    checks = json.load(handle).get("uptimeCheckConfigs", [])
matches = [check for check in checks if check.get("displayName") == sys.argv[2]]
if len(matches) > 1:
    raise SystemExit(f"More than one uptime check has the name: {sys.argv[2]}")
if matches:
    print(json.dumps(matches[0]))
PY
}

verify_existing_uptime_target() {
  local check_json="$1"
  local expected_path="$2"
  python3 - "$PUBLIC_HOST" "$expected_path" "$check_json" <<'PY'
import json
import sys

check = json.loads(sys.argv[3])
labels = check.get("monitoredResource", {}).get("labels", {})
http_check = check.get("httpCheck", {})
matches = (
    labels.get("host") == sys.argv[1]
    and http_check.get("path", "/") == sys.argv[2]
    and http_check.get("useSsl") is True
)
raise SystemExit(0 if matches else 1)
PY
}

ensure_uptime_check() {
  local display_name="$1"
  local path="$2"
  local check check_name
  check="$(find_uptime_check "$display_name")"

  if [[ -z "$check" ]]; then
    log "Creating uptime check: $display_name"
    gcloud monitoring uptime create "$display_name" \
      --resource-type=uptime-url \
      --resource-labels="host=${PUBLIC_HOST},project_id=${PROJECT_ID}" \
      --protocol=https \
      --path="$path" \
      --port=443 \
      --validate-ssl=true \
      --request-method=get \
      --status-classes=2xx \
      --period=1 \
      --timeout=10 \
      --regions=usa-iowa,europe,asia-pacific \
      --project="$PROJECT_ID" \
      --quiet >/dev/null
    check="$(find_uptime_check "$display_name")"
  else
    verify_existing_uptime_target "$check" "$path" ||
      die "Existing uptime check '$display_name' targets a different URL; refusing to create a duplicate."
    check_name="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["name"])' <<<"$check")"
    log "Updating uptime check: $display_name"
    gcloud monitoring uptime update "$check_name" \
      --period=1 \
      --timeout=10 \
      --set-regions=usa-iowa,europe,asia-pacific \
      --set-status-classes=2xx \
      --validate-ssl=true \
      --project="$PROJECT_ID" \
      --quiet >/dev/null
    check="$(find_uptime_check "$display_name")"
  fi

  UPTIME_CHECK_NAME="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["name"])' <<<"$check")"
  UPTIME_CHECK_ID="${UPTIME_CHECK_NAME##*/}"
  [[ -n "$UPTIME_CHECK_ID" ]] || die "Could not determine uptime check ID for $display_name"
}

find_policy_name() {
  local display_name="$1"
  gcloud monitoring policies list \
    --project="$PROJECT_ID" \
    --format=json > "$TMP_DIR/policies.json"
  python3 - "$TMP_DIR/policies.json" "$display_name" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    policies = json.load(handle)
matches = [policy for policy in policies if policy.get("displayName") == sys.argv[2]]
if len(matches) > 1:
    raise SystemExit(f"More than one alert policy has the name: {sys.argv[2]}")
if matches:
    print(matches[0]["name"])
PY
}

upsert_policy() {
  local display_name="$1"
  local policy_file="$2"
  local existing_name
  existing_name="$(find_policy_name "$display_name")"
  if [[ -n "$existing_name" ]]; then
    log "Updating alert policy: $display_name"
    gcloud monitoring policies update "$existing_name" \
      --policy-from-file="$policy_file" \
      --project="$PROJECT_ID" \
      --quiet >/dev/null
  else
    log "Creating alert policy: $display_name"
    gcloud monitoring policies create \
      --policy-from-file="$policy_file" \
      --project="$PROJECT_ID" \
      --quiet >/dev/null
  fi
}

write_availability_policy() {
  local display_name="$1"
  local endpoint="$2"
  local check_id="$3"
  local output_file="$4"
  python3 - "$display_name" "$endpoint" "$check_id" "$CHANNEL_NAME" > "$output_file" <<'PY'
import json
import sys

display_name, endpoint, check_id, channel_name = sys.argv[1:]
print(json.dumps({
    "displayName": display_name,
    "documentation": {
        "mimeType": "text/markdown",
        "content": (
            f"## {endpoint} availability failure\n\n"
            "The public endpoint has failed its HTTPS uptime check for more than two minutes.\n\n"
            "1. Review recent Cloud Run logs for the affected service.\n"
            "2. Check the latest revision and traffic allocation.\n"
            "3. Roll back the affected service if the newest revision is failing.\n"
            "4. Confirm this endpoint returns HTTP 2xx before resolving the incident."
        ),
    },
    "conditions": [{
        "displayName": f"{endpoint} fails for two minutes",
        "conditionThreshold": {
            "filter": (
                'metric.type="monitoring.googleapis.com/uptime_check/check_passed" '
                f'AND metric.label."check_id"="{check_id}" '
                'AND resource.type="uptime_url"'
            ),
            "aggregations": [{
                "alignmentPeriod": "60s",
                "perSeriesAligner": "ALIGN_NEXT_OLDER",
                "crossSeriesReducer": "REDUCE_COUNT_FALSE",
                "groupByFields": ["resource.label.*"],
            }],
            "comparison": "COMPARISON_GT",
            "thresholdValue": 1,
            "duration": "120s",
            "trigger": {"count": 1},
            "evaluationMissingData": "EVALUATION_MISSING_DATA_ACTIVE",
        },
    }],
    "combiner": "OR",
    "enabled": True,
    "notificationChannels": [channel_name],
    "userLabels": {"component": "availability"},
}))
PY
}

write_error_rate_policy() {
  local display_name="$1"
  local service_name="$2"
  local output_file="$3"
  python3 - "$display_name" "$service_name" "$CHANNEL_NAME" > "$output_file" <<'PY'
import json
import sys

display_name, service_name, channel_name = sys.argv[1:]
base_filter = (
    'metric.type="run.googleapis.com/request_count" '
    'AND resource.type="cloud_run_revision" '
    f'AND resource.label."service_name"="{service_name}"'
)
print(json.dumps({
    "displayName": display_name,
    "documentation": {
        "mimeType": "text/markdown",
        "content": (
            f"## {service_name} elevated server errors\n\n"
            "Cloud Run 5xx responses have exceeded 2% over the five-minute evaluation window.\n\n"
            "1. Review Cloud Run logs for HTTP 5xx responses and application exceptions.\n"
            "2. Compare the active revision with the most recent deployment.\n"
            "3. Roll back traffic to the prior healthy revision if the new revision is failing.\n"
            "4. Confirm the 5xx ratio returns below 2% before resolving the incident."
        ),
    },
    "conditions": [{
        "displayName": f"{service_name} 5xx rate exceeds 2% for five minutes",
        "conditionThreshold": {
            "filter": f'{base_filter} AND metric.label."response_code_class"="5xx"',
            "denominatorFilter": base_filter,
            "aggregations": [{
                "alignmentPeriod": "300s",
                "perSeriesAligner": "ALIGN_DELTA",
                "crossSeriesReducer": "REDUCE_SUM",
                "groupByFields": [],
            }],
            "denominatorAggregations": [{
                "alignmentPeriod": "300s",
                "perSeriesAligner": "ALIGN_DELTA",
                "crossSeriesReducer": "REDUCE_SUM",
                "groupByFields": [],
            }],
            "comparison": "COMPARISON_GT",
            "thresholdValue": 0.02,
            "duration": "0s",
            "trigger": {"count": 1},
        },
    }],
    "combiner": "OR",
    "enabled": True,
    "notificationChannels": [channel_name],
    "userLabels": {"component": "cloud-run-errors"},
}))
PY
}

verify_public_health() {
  local endpoint status
  for endpoint in "${PUBLIC_URL}/" "${PUBLIC_URL}/api/healthz"; do
    status="$(
      curl -sS \
        --max-time 20 \
        --output /dev/null \
        --write-out '%{http_code}' \
        "$endpoint"
    )" ||
      die "Live verification failed for $endpoint"
    [[ "$status" =~ ^2[0-9][0-9]$ ]] ||
      die "Live verification expected HTTP 2xx from $endpoint but received $status"
    pass "Live verification passed for $endpoint (HTTP $status)"
  done
}

main() {
  parse_args "$@"
  require_tools
  verify_context
  enable_monitoring_api
  verify_cloud_run_services
  ensure_notification_channel

  ensure_uptime_check "https://aspireaba.net/ availability" "/"
  local frontend_check_id="$UPTIME_CHECK_ID"
  ensure_uptime_check "https://aspireaba.net/api/healthz availability" "/api/healthz"
  local api_check_id="$UPTIME_CHECK_ID"

  write_availability_policy \
    "https://aspireaba.net/ availability failure" \
    "https://aspireaba.net/" \
    "$frontend_check_id" \
    "$TMP_DIR/frontend-availability-policy.json"
  upsert_policy \
    "https://aspireaba.net/ availability failure" \
    "$TMP_DIR/frontend-availability-policy.json"

  write_availability_policy \
    "https://aspireaba.net/api/healthz availability failure" \
    "https://aspireaba.net/api/healthz" \
    "$api_check_id" \
    "$TMP_DIR/api-availability-policy.json"
  upsert_policy \
    "https://aspireaba.net/api/healthz availability failure" \
    "$TMP_DIR/api-availability-policy.json"

  write_error_rate_policy \
    "aspire-frontend Cloud Run 5xx response rate" \
    "aspire-frontend" \
    "$TMP_DIR/frontend-error-rate-policy.json"
  upsert_policy \
    "aspire-frontend Cloud Run 5xx response rate" \
    "$TMP_DIR/frontend-error-rate-policy.json"

  write_error_rate_policy \
    "aspire-api Cloud Run 5xx response rate" \
    "aspire-api" \
    "$TMP_DIR/api-error-rate-policy.json"
  upsert_policy \
    "aspire-api Cloud Run 5xx response rate" \
    "$TMP_DIR/api-error-rate-policy.json"

  verify_public_health
  echo
  pass "Production monitoring is configured in $PROJECT_ID"
}

main "$@"