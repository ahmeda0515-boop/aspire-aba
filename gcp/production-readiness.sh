#!/usr/bin/env bash
# Audit and apply Aspire's owner-access and Cloud SQL recovery controls.
#
# Usage:
#   bash gcp/production-readiness.sh audit
#   bash gcp/production-readiness.sh apply
#   bash gcp/production-readiness.sh restore-drill
set -euo pipefail

PROJECT_ID="${GCP_PROJECT_ID:-aspire-pro-aba}"
REGION="${GCP_REGION:-us-central1}"
DB_INSTANCE="${GCP_DB_INSTANCE:-aspire-db}"
DB_NAME="${GCP_DB_NAME:-aspire_pro}"
API_SERVICE="${GCP_API_SERVICE:-aspire-api}"
PUBLIC_URL="${ASPIRE_PUBLIC_URL:-https://aspireaba.net}"
ACTION="${1:-audit}"

TMP_DIR="$(mktemp -d)"
RESTORE_INSTANCE=""
RESTORE_CREATED=0
RESTORE_OPERATION_SUBMITTED=0
RESTORE_OPERATION_ID=""
DRILL_ID=""

cleanup() {
  local original_status=$?
  local cleanup_status=0
  trap - EXIT

  if [[ "$RESTORE_CREATED" == "1" && -n "$RESTORE_INSTANCE" ]]; then
    echo
    warn "The restore drill exited before normal cleanup completed."
    if ! delete_restore_instance; then
      cleanup_status=1
      printf '[cleanup] ERROR: Temporary instance may still exist: %s\n' \
        "$RESTORE_INSTANCE" >&2
      printf '[cleanup] Verify it in project %s, then remove it with:\n' \
        "$PROJECT_ID" >&2
      printf '  gcloud sql instances patch %q --no-deletion-protection --project=%q --quiet\n' \
        "$RESTORE_INSTANCE" "$PROJECT_ID" >&2
      printf '  gcloud sql instances delete %q --project=%q --quiet\n' \
        "$RESTORE_INSTANCE" "$PROJECT_ID" >&2
    fi
  elif [[ "$RESTORE_OPERATION_SUBMITTED" == "1" && -n "$RESTORE_INSTANCE" ]]; then
    cleanup_status=1
    echo
    printf '[cleanup] ERROR: A restore request was submitted but its final state is unknown.\n' >&2
    printf '[cleanup] Destination: %s\n' "$RESTORE_INSTANCE" >&2
    if [[ -n "$RESTORE_OPERATION_ID" && "$RESTORE_OPERATION_ID" != "unknown" ]]; then
      printf '[cleanup] Operation: %s\n' "$RESTORE_OPERATION_ID" >&2
      printf '[cleanup] Wait for a final state before cleanup:\n' >&2
      printf '  gcloud sql operations wait %q --project=%q --timeout=unlimited\n' \
        "$RESTORE_OPERATION_ID" "$PROJECT_ID" >&2
    else
      printf '[cleanup] No operation ID was returned. Check whether the destination appears:\n' >&2
      printf '  gcloud sql instances describe %q --project=%q\n' \
        "$RESTORE_INSTANCE" "$PROJECT_ID" >&2
    fi
    printf '[cleanup] If the destination exists after the operation finishes, label and remove it:\n' >&2
    printf '  gcloud beta sql instances patch %q --update-labels=%q --project=%q --quiet\n' \
      "$RESTORE_INSTANCE" \
      "aspire-readiness=restore-drill,aspire-drill-id=$DRILL_ID" \
      "$PROJECT_ID" >&2
    printf '  gcloud sql instances patch %q --no-deletion-protection --project=%q --quiet\n' \
      "$RESTORE_INSTANCE" "$PROJECT_ID" >&2
    printf '  gcloud sql instances delete %q --project=%q --quiet\n' \
      "$RESTORE_INSTANCE" "$PROJECT_ID" >&2
  fi
  rm -rf "$TMP_DIR"

  if (( cleanup_status != 0 )); then
    exit "$cleanup_status"
  fi
  exit "$original_status"
}
trap cleanup EXIT

log()  { printf '[readiness] %s\n' "$*"; }
pass() { printf '[PASS] %s\n' "$*"; }
warn() { printf '[WARN] %s\n' "$*"; }
fail() { printf '[FAIL] %s\n' "$*"; AUDIT_FAILURES=$((AUDIT_FAILURES + 1)); }
die()  { printf '[readiness] ERROR: %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'USAGE'
Usage: bash gcp/production-readiness.sh MODE

Modes:
  audit          Read-only checks for GCP access, public health, bootstrap
                 configuration, Cloud SQL backups, PITR, and recent backups.
  apply          Confirm the live owner is an Administrator, remove the
                 completed bootstrap binding, enable the backup policy, and
                 create a fresh on-demand backup.
  restore-drill  Clone the database to a temporary instance using PITR, verify
                 the restored database metadata, and delete the clone.

Optional environment overrides:
  GCP_PROJECT_ID, GCP_REGION, GCP_DB_INSTANCE, GCP_DB_NAME,
  GCP_API_SERVICE, ASPIRE_PUBLIC_URL
USAGE
}

require_tools() {
  for command_name in gcloud python3 curl; do
    command -v "$command_name" >/dev/null 2>&1 ||
      die "Required command not found: $command_name"
  done
}

verify_context() {
  local account
  account="$(gcloud config get-value account 2>/dev/null || true)"
  [[ -n "$account" && "$account" != "(unset)" ]] ||
    die "No active gcloud account. Run gcloud auth login first."

  gcloud projects describe "$PROJECT_ID" --format="value(projectId)" >/dev/null
  gcloud config set project "$PROJECT_ID" --quiet >/dev/null

  pass "Authenticated to Google Cloud and selected project $PROJECT_ID"
  log "Active account: $account"
}

check_public_health() {
  if curl -fsS --max-time 20 "$PUBLIC_URL/" >/dev/null; then
    pass "Frontend is reachable at $PUBLIC_URL"
  else
    fail "Frontend is not reachable at $PUBLIC_URL"
  fi

  if curl -fsS --max-time 20 "$PUBLIC_URL/api/healthz" >/dev/null; then
    pass "API health endpoint is reachable through the custom domain"
  else
    fail "API health endpoint failed at $PUBLIC_URL/api/healthz"
  fi
}

write_service_json() {
  gcloud run services describe "$API_SERVICE" \
    --region="$REGION" \
    --project="$PROJECT_ID" \
    --format=json > "$TMP_DIR/service.json"
}

bootstrap_binding_kind() {
  python3 - "$TMP_DIR/service.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    service = json.load(handle)

containers = (
    service.get("spec", {})
    .get("template", {})
    .get("spec", {})
    .get("containers", [])
)

for env in containers[0].get("env", []) if containers else []:
    if env.get("name") != "BOOTSTRAP_ADMIN_EMAIL":
        continue
    print("secret" if "valueFrom" in env else "literal")
    break
else:
    print("absent")
PY
}

check_bootstrap_binding() {
  local kind
  write_service_json
  kind="$(bootstrap_binding_kind)"

  case "$kind" in
    absent)
      pass "One-time bootstrap binding is no longer attached to $API_SERVICE"
      ;;
    secret)
      fail "Bootstrap email is still attached to $API_SERVICE through Secret Manager"
      ;;
    literal)
      fail "Bootstrap email is still attached to $API_SERVICE as an environment variable"
      ;;
    *)
      fail "Could not determine the bootstrap binding type"
      ;;
  esac
}

write_instance_json() {
  gcloud sql instances describe "$DB_INSTANCE" \
    --project="$PROJECT_ID" \
    --format=json > "$TMP_DIR/instance.json"
}

read_backup_settings() {
  python3 - "$TMP_DIR/instance.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    instance = json.load(handle)

settings = instance.get("settings", {})
backup = settings.get("backupConfiguration") or {}
retention = backup.get("backupRetentionSettings") or {}

values = [
    instance.get("state") or "unknown",
    instance.get("region") or "unknown",
    str(bool(backup.get("enabled"))).lower(),
    str(bool(backup.get("pointInTimeRecoveryEnabled"))).lower(),
    str(retention.get("retainedBackups") or 0),
    str(backup.get("transactionLogRetentionDays") or 0),
    backup.get("startTime") or "unset",
]
print("\n".join(values))
PY
}

check_backup_policy() {
  local settings state instance_region backup_enabled pitr_enabled
  local retained_backups retained_log_days backup_start
  local backup_info latest_backup latest_type latest_end latest_age latest_fresh

  write_instance_json
  mapfile -t settings < <(read_backup_settings)
  state="${settings[0]:-unknown}"
  instance_region="${settings[1]:-unknown}"
  backup_enabled="${settings[2]:-false}"
  pitr_enabled="${settings[3]:-false}"
  retained_backups="${settings[4]:-0}"
  retained_log_days="${settings[5]:-0}"
  backup_start="${settings[6]:-unset}"

  log "Cloud SQL instance: $DB_INSTANCE ($instance_region, state $state)"

  [[ "$state" == "RUNNABLE" ]] &&
    pass "Cloud SQL instance is runnable" ||
    fail "Cloud SQL instance is not runnable (state: $state)"

  [[ "$backup_enabled" == "true" ]] &&
    pass "Automated backups are enabled (start time: $backup_start UTC)" ||
    fail "Automated backups are disabled"

  [[ "$pitr_enabled" == "true" ]] &&
    pass "Point-in-time recovery is enabled" ||
    fail "Point-in-time recovery is disabled"

  if [[ "$retained_backups" =~ ^[0-9]+$ ]] && (( retained_backups >= 7 )); then
    pass "Automated backup retention is $retained_backups backups"
  else
    fail "Automated backup retention is below seven (current: $retained_backups)"
  fi

  if [[ "$retained_log_days" =~ ^[0-9]+$ ]] && (( retained_log_days >= 7 )); then
    pass "Transaction log retention is $retained_log_days days"
  else
    fail "Transaction log retention is below seven days (current: $retained_log_days)"
  fi

  gcloud sql backups list \
    --instance="$DB_INSTANCE" \
    --project="$PROJECT_ID" \
    --filter="status=SUCCESSFUL" \
    --sort-by="~endTime" \
    --limit=10 \
    --format=json > "$TMP_DIR/backups.json"

  mapfile -t backup_info < <(
    python3 - "$TMP_DIR/backups.json" <<'PY'
import datetime as dt
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    backups = json.load(handle)

def parsed(value):
    if not value:
        return None
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))

successful = [
    item for item in backups
    if str(item.get("status", "")).upper() == "SUCCESSFUL"
]
successful.sort(
    key=lambda item: parsed(item.get("endTime") or item.get("startTime"))
    or dt.datetime.min.replace(tzinfo=dt.timezone.utc),
    reverse=True,
)

if not successful:
    print("")
    print("unknown")
    print("unknown")
    print("unknown")
    print("false")
    raise SystemExit

latest = successful[0]
completed = parsed(latest.get("endTime") or latest.get("startTime"))
age_hours = (
    (dt.datetime.now(dt.timezone.utc) - completed).total_seconds() / 3600
    if completed else float("inf")
)

print(str(latest.get("id") or ""))
print(str(latest.get("type") or "unknown"))
print(str(latest.get("endTime") or latest.get("startTime") or "unknown"))
print(f"{age_hours:.1f}")
print("true" if age_hours <= 36 else "false")
PY
  )
  latest_backup="${backup_info[0]:-}"
  latest_type="${backup_info[1]:-unknown}"
  latest_end="${backup_info[2]:-unknown}"
  latest_age="${backup_info[3]:-unknown}"
  latest_fresh="${backup_info[4]:-false}"

  if [[ -n "$latest_backup" && "$latest_fresh" == "true" ]]; then
    pass "Successful $latest_type backup completed $latest_age hours ago (ID: $latest_backup)"
  elif [[ -n "$latest_backup" ]]; then
    fail "Latest successful backup is stale ($latest_age hours old; completed $latest_end)"
  else
    fail "No successful Cloud SQL backup was found"
  fi

  local latest_automated
  latest_automated="$(
    gcloud sql backups list \
      --instance="$DB_INSTANCE" \
      --project="$PROJECT_ID" \
      --filter="status=SUCCESSFUL AND type=AUTOMATED" \
      --sort-by="~endTime" \
      --limit=1 \
      --format="value(endTime)" 2>/dev/null || true
  )"
  if [[ -n "$latest_automated" ]]; then
    pass "At least one successful automated backup exists"
  else
    warn "No successful automated backup is listed yet; the fresh on-demand backup still protects current data"
  fi

  echo
  log "Five most recent backups:"
  gcloud sql backups list \
    --instance="$DB_INSTANCE" \
    --project="$PROJECT_ID" \
    --sort-by="~startTime" \
    --limit=5 \
    --format="table(id,status,type,startTime,endTime,description)"
}

run_audit() {
  AUDIT_FAILURES=0
  verify_context
  check_public_health
  check_bootstrap_binding
  check_backup_policy

  echo
  if (( AUDIT_FAILURES == 0 )); then
    pass "Production readiness audit passed"
  else
    fail "$AUDIT_FAILURES production readiness check(s) need attention"
    exit 2
  fi
}

confirm_owner_and_remove_bootstrap() {
  local kind confirmation
  write_service_json
  kind="$(bootstrap_binding_kind)"

  if [[ "$kind" == "absent" ]]; then
    pass "Bootstrap binding is already removed"
    return
  fi

  cat <<'NOTICE'

Before removing the one-time bootstrap setting, verify in the live app:
  1. The lower-left account badge says "Administrator".
  2. The Team page shows role selectors and account approval controls.

This does not delete the owner account. It only closes the completed
first-admin bootstrap path.
NOTICE
  read -r -p "Type ADMINISTRATOR to confirm both checks: " confirmation
  [[ "$confirmation" == "ADMINISTRATOR" ]] ||
    die "Owner administrator confirmation was not provided."

  if [[ "$kind" == "secret" ]]; then
    gcloud run services update "$API_SERVICE" \
      --region="$REGION" \
      --project="$PROJECT_ID" \
      --remove-secrets=BOOTSTRAP_ADMIN_EMAIL \
      --quiet
  elif [[ "$kind" == "literal" ]]; then
    gcloud run services update "$API_SERVICE" \
      --region="$REGION" \
      --project="$PROJECT_ID" \
      --remove-env-vars=BOOTSTRAP_ADMIN_EMAIL \
      --quiet
  else
    die "Unknown bootstrap binding type: $kind"
  fi

  write_service_json
  [[ "$(bootstrap_binding_kind)" == "absent" ]] ||
    die "Bootstrap binding still appears on $API_SERVICE."
  pass "Removed the completed bootstrap binding from $API_SERVICE"
}

apply_backup_policy() {
  local confirmation description

  cat <<'NOTICE'

The next change enables automated backups, seven-day retention, and PITR.
Google Cloud documents that enabling PITR on an existing instance restarts it,
which can briefly interrupt API requests.
NOTICE
  read -r -p "Type APPLY BACKUPS to continue: " confirmation
  [[ "$confirmation" == "APPLY BACKUPS" ]] ||
    die "Backup policy change was not confirmed."

  gcloud sql instances patch "$DB_INSTANCE" \
    --backup-start-time=03:00 \
    --enable-point-in-time-recovery \
    --retained-backups-count=7 \
    --retained-transaction-log-days=7 \
    --project="$PROJECT_ID" \
    --quiet
  pass "Applied automated backup and PITR policy to $DB_INSTANCE"

  description="Aspire production readiness $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  log "Creating a fresh on-demand backup (this can take several minutes)"
  gcloud sql backups create \
    --instance="$DB_INSTANCE" \
    --description="$description" \
    --project="$PROJECT_ID" \
    --quiet
  pass "Fresh on-demand backup completed"
}

run_apply() {
  verify_context
  confirm_owner_and_remove_bootstrap
  apply_backup_policy
  echo
  run_audit
}

get_restore_instance_json() {
  local stderr_file="$TMP_DIR/restore-describe.stderr"
  : > "$stderr_file"

  if gcloud sql instances describe "$RESTORE_INSTANCE" \
      --project="$PROJECT_ID" \
      --format=json > "$TMP_DIR/restore-instance.json" 2>"$stderr_file"; then
    return 0
  fi

  if grep -Eiq 'HTTPError 404|NOT_FOUND|does not exist|code.?[:=].?404' \
      "$stderr_file"; then
    return 1
  fi

  printf '[readiness] ERROR: Could not determine whether %s exists.\n' \
    "$RESTORE_INSTANCE" >&2
  cat "$stderr_file" >&2
  return 2
}

delete_restore_instance() {
  local describe_status labels_match
  [[ -n "$RESTORE_INSTANCE" ]] || return

  if get_restore_instance_json; then
    describe_status=0
  else
    describe_status=$?
    if (( describe_status == 1 )); then
      RESTORE_CREATED=0
      return
    fi
    return 1
  fi

  labels_match="$(
    python3 - "$TMP_DIR/restore-instance.json" "$DRILL_ID" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    instance = json.load(handle)

labels = instance.get("settings", {}).get("userLabels", {}) or {}
matches = (
    labels.get("aspire-readiness") == "restore-drill"
    and labels.get("aspire-drill-id") == sys.argv[2]
)
print("true" if matches else "false")
PY
  )"
  if [[ "$labels_match" != "true" ]]; then
    printf '[cleanup] REFUSED: %s does not carry this drill ownership label.\n' \
      "$RESTORE_INSTANCE" >&2
    return 1
  fi

  log "Deleting temporary restore instance $RESTORE_INSTANCE"
  if ! gcloud sql instances patch "$RESTORE_INSTANCE" \
    --no-deletion-protection \
    --project="$PROJECT_ID" \
    --quiet; then
    return 1
  fi
  if ! gcloud sql instances delete "$RESTORE_INSTANCE" \
    --project="$PROJECT_ID" \
    --quiet; then
    return 1
  fi

  if get_restore_instance_json; then
    printf '[cleanup] ERROR: %s still exists after the delete command.\n' \
      "$RESTORE_INSTANCE" >&2
    return 1
  else
    describe_status=$?
    if (( describe_status != 1 )); then
      return 1
    fi
  fi

  RESTORE_CREATED=0
  RESTORE_OPERATION_SUBMITTED=0
  pass "Temporary restore instance was removed"
}

run_restore_drill() {
  local confirmation restore_time restore_state databases clone_succeeded
  local describe_status clone_operation clone_operation_id
  local restore_time_selection

  verify_context
  AUDIT_FAILURES=0
  check_backup_policy
  (( AUDIT_FAILURES == 0 )) ||
    die "Backup policy audit failed. Run the apply mode before a restore drill."

  cat <<'NOTICE'

The restore drill creates a temporary Cloud SQL instance from a recent
point-in-time, verifies it, and deletes it. The temporary instance can incur a
small Google Cloud charge while it exists and may take 10–20 minutes to create.
NOTICE
  read -r -p "Type RESTORE DRILL to continue: " confirmation
  [[ "$confirmation" == "RESTORE DRILL" ]] ||
    die "Restore drill was not confirmed."

  # A PITR target must be later than a completed backup. Using a fixed offset
  # can fall just before a fresh backup that was created by apply mode.
  mapfile -t restore_time_selection < <(
    python3 - "$TMP_DIR/backups.json" <<'PY'
import datetime as dt
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    backups = json.load(handle)

def parsed(value):
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))

completed = [
    parsed(item["endTime"] or item["startTime"])
    for item in backups
    if item.get("endTime") or item.get("startTime")
]
if not completed:
    print("WAIT")
    print("unknown")
    raise SystemExit

latest_backup_end = max(completed)
target = dt.datetime.now(dt.timezone.utc) - dt.timedelta(seconds=60)
minimum_target = latest_backup_end + dt.timedelta(seconds=30)

if target <= minimum_target:
    print("WAIT")
    print(latest_backup_end.isoformat().replace("+00:00", "Z"))
else:
    print("READY")
    print(target.isoformat(timespec="seconds").replace("+00:00", "Z"))
PY
  )

  if [[ "${restore_time_selection[0]:-WAIT}" != "READY" ]]; then
    die "The newest backup completed too recently (${restore_time_selection[1]:-unknown}). Wait two minutes, then rerun the restore drill."
  fi

  DRILL_ID="$(python3 -c 'import secrets; print(secrets.token_hex(4))')"
  RESTORE_INSTANCE="aspire-db-restore-$(date -u +%Y%m%d%H%M%S)-$DRILL_ID"
  restore_time="${restore_time_selection[1]}"

  if get_restore_instance_json; then
    die "Generated restore instance name already exists; rerun the drill."
  else
    describe_status=$?
    if (( describe_status != 1 )); then
      die "Could not safely verify that the generated restore name is unused."
    fi
  fi

  log "Restoring $DB_INSTANCE at $restore_time to $RESTORE_INSTANCE"
  clone_succeeded=0
  clone_operation=""
  RESTORE_OPERATION_SUBMITTED=1
  RESTORE_OPERATION_ID="unknown"
  if clone_operation="$(
      gcloud sql instances clone "$DB_INSTANCE" "$RESTORE_INSTANCE" \
      --point-in-time="$restore_time" \
      --async \
      --project="$PROJECT_ID" \
      --format="value(name)"
    )"; then
    clone_operation_id="${clone_operation##*/}"

    [[ -n "$clone_operation_id" ]] ||
      die "Cloud SQL did not return an operation ID for the temporary restore."
    RESTORE_OPERATION_ID="$clone_operation_id"

    log "Waiting for Cloud SQL restore operation $clone_operation_id"
    if gcloud sql operations wait "$clone_operation_id" \
        --project="$PROJECT_ID" \
        --timeout=unlimited; then
      clone_succeeded=1
      RESTORE_CREATED=1
      RESTORE_OPERATION_SUBMITTED=0
    fi
  fi

  if (( clone_succeeded == 0 )); then
    if get_restore_instance_json; then
      warn "Clone command failed after creating a destination; attempting to label it for safe cleanup"
      RESTORE_CREATED=1
      RESTORE_OPERATION_SUBMITTED=0
    else
      describe_status=$?
      if (( describe_status == 1 )); then
        die "The restore destination is not visible yet, but the submitted operation is not confirmed terminal."
      fi
      die "The restore operation and temporary destination could not be inspected safely."
    fi
  fi

  if ! gcloud beta sql instances patch "$RESTORE_INSTANCE" \
      --update-labels="aspire-readiness=restore-drill,aspire-drill-id=$DRILL_ID" \
      --project="$PROJECT_ID" \
      --quiet; then
    die "Could not label the temporary restore instance for ownership-safe cleanup."
  fi

  if (( clone_succeeded == 0 )); then
    die "Cloud SQL clone failed; the labeled temporary destination will now be cleaned up."
  fi

  restore_state="$(
    gcloud sql instances describe "$RESTORE_INSTANCE" \
      --project="$PROJECT_ID" \
      --format="value(state)"
  )"
  [[ "$restore_state" == "RUNNABLE" ]] ||
    die "Temporary restore instance is not runnable (state: $restore_state)."
  pass "Temporary restore instance is runnable"

  databases="$(
    gcloud sql databases list \
      --instance="$RESTORE_INSTANCE" \
      --project="$PROJECT_ID" \
      --format="value(name)"
  )"
  grep -Fxq "$DB_NAME" <<<"$databases" ||
    die "Expected database $DB_NAME was not found on the restored instance."
  pass "Restored instance contains the expected database: $DB_NAME"

  delete_restore_instance
  pass "Restore drill completed successfully"
}

require_tools

case "$ACTION" in
  audit)
    run_audit
    ;;
  apply)
    run_apply
    ;;
  restore-drill)
    run_restore_drill
    ;;
  -h|--help|help)
    usage
    ;;
  *)
    usage >&2
    exit 64
    ;;
esac