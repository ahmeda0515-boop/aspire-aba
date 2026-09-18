#!/usr/bin/env bash
# Mocked safety tests for gcp/production-readiness.sh.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="$ROOT/gcp/production-readiness.sh"
FAKE_ROOT="$(mktemp -d)"

cleanup() {
  rm -rf "$FAKE_ROOT"
}
trap cleanup EXIT

mkdir -p "$FAKE_ROOT/bin" "$FAKE_ROOT/state"
touch "$FAKE_ROOT/state/bootstrap"

cat > "$FAKE_ROOT/bin/curl" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF

cat > "$FAKE_ROOT/bin/gcloud" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
args="$*"
state="${FAKE_GCP_STATE:?}"
now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
if [[ "${FAKE_RECENT_BACKUP:-0}" == "1" ]]; then
  backup_time="$now"
else
  backup_time="$(date -u -d '3 minutes ago' +%Y-%m-%dT%H:%M:%SZ)"
fi

case "$args" in
  "config get-value account"*) echo "admin@example.test" ;;
  "config set project "*) exit 0 ;;
  "projects describe "*) echo "aspire-pro-aba" ;;
  "run services describe "*)
    if [[ -f "$state/bootstrap" ]]; then
      echo '{"spec":{"template":{"spec":{"containers":[{"env":[{"name":"BOOTSTRAP_ADMIN_EMAIL","valueFrom":{"secretKeyRef":{"name":"BOOTSTRAP_ADMIN_EMAIL","key":"latest"}}}]}]}}}}'
    else
      echo '{"spec":{"template":{"spec":{"containers":[{"env":[]}]}}}}'
    fi
    ;;
  "run services update "*) rm -f "$state/bootstrap" ;;
  "sql instances describe aspire-db-restore-"*)
    if [[ ! -f "$state/restore" ]]; then
      if [[ "${FAKE_TRANSIENT_WAIT:-0}" == "1" && -f "$state/wait_failed" ]]; then
        touch "$state/restore"
      fi
      echo 'ERROR: (gcloud.sql.instances.describe) HTTPError 404: The Cloud SQL instance does not exist.' >&2
      exit 1
    fi
    if [[ "${FAKE_TRANSIENT_AFTER_VERIFY:-0}" == "1" && -f "$state/after_verify" ]]; then
      echo 'ERROR: (gcloud.sql.instances.describe) HTTPError 503: Service temporarily unavailable.' >&2
      exit 1
    fi
    if [[ "$args" == *"--format=value(state)"* ]]; then
      echo "RUNNABLE"
    elif [[ "$args" == *"--format=json"* ]]; then
      if [[ -f "$state/labels" ]]; then
        id="$(cat "$state/labels")"
        printf '{"state":"RUNNABLE","settings":{"userLabels":{"aspire-readiness":"restore-drill","aspire-drill-id":"%s"}}}\n' "$id"
      else
        echo '{"state":"RUNNABLE","settings":{"userLabels":{}}}'
      fi
    else
      echo "restore instance exists"
    fi
    ;;
  "sql instances describe aspire-db "*)
    echo '{"state":"RUNNABLE","region":"us-central1","settings":{"backupConfiguration":{"enabled":true,"pointInTimeRecoveryEnabled":true,"startTime":"03:00","transactionLogRetentionDays":7,"backupRetentionSettings":{"retainedBackups":7}}}}'
    ;;
  "beta sql instances patch aspire-db-restore-"*)
    if [[ "$args" == *"--update-labels="* ]]; then
      id="$(sed -n 's/.*aspire-drill-id=\([^ ]*\).*/\1/p' <<<"$args")"
      printf '%s' "$id" > "$state/labels"
    fi
    ;;
  "sql instances patch aspire-db-restore-"*) exit 0 ;;
  "sql instances patch aspire-db "*) exit 0 ;;
  "sql instances clone "*)
    if [[ "${FAKE_TRANSIENT_WAIT:-0}" != "1" ]]; then
      touch "$state/restore"
    fi
    if [[ "${FAKE_CLONE_FAIL:-0}" == "1" ]]; then
      exit 1
    fi
    echo "operations/fake-restore-operation"
    ;;
  "sql operations wait "*)
    if [[ "${FAKE_TRANSIENT_WAIT:-0}" == "1" ]]; then
      touch "$state/wait_failed"
      exit 1
    fi
    [[ "${FAKE_OPERATION_FAIL:-0}" != "1" ]]
    ;;
  "sql instances delete "*)
    [[ "${FAKE_DELETE_FAIL:-0}" != "1" ]]
    rm -f "$state/restore" "$state/labels" "$state/after_verify"
    ;;
  "sql backups list "*)
    if [[ "$args" == *"--format=json"* ]]; then
      printf '[{"id":"9001","status":"SUCCESSFUL","type":"ON_DEMAND","startTime":"%s","endTime":"%s"}]\n' "$backup_time" "$backup_time"
    elif [[ "$args" == *"--format=value(endTime)"* ]]; then
      echo "$backup_time"
    else
      printf 'ID    STATUS      TYPE\n9001  SUCCESSFUL  ON_DEMAND\n'
    fi
    ;;
  "sql backups create "*) exit 0 ;;
  "sql databases list "*)
    touch "$state/after_verify"
    echo "aspire_pro"
    ;;
  *)
    echo "Unexpected fake gcloud command: $args" >&2
    exit 99
    ;;
esac
EOF

chmod +x "$FAKE_ROOT/bin/gcloud" "$FAKE_ROOT/bin/curl"
export FAKE_GCP_STATE="$FAKE_ROOT/state"
export PATH="$FAKE_ROOT/bin:$PATH"

bash -n "$SCRIPT"

# An attached one-time bootstrap binding must prevent a readiness pass.
if bash "$SCRIPT" audit > "$FAKE_ROOT/audit-before.log" 2>&1; then
  echo "Audit unexpectedly passed with bootstrap attached" >&2
  exit 1
fi
grep -q "Bootstrap email is still attached" "$FAKE_ROOT/audit-before.log"

# Apply closes bootstrap, applies the policy, creates a backup, and passes audit.
printf 'ADMINISTRATOR\nAPPLY BACKUPS\n' |
  bash "$SCRIPT" apply > "$FAKE_ROOT/apply.log"
grep -q "Fresh on-demand backup completed" "$FAKE_ROOT/apply.log"
grep -q "Production readiness audit passed" "$FAKE_ROOT/apply.log"
test ! -f "$FAKE_ROOT/state/bootstrap"

# A backup that just completed must not produce an invalid PITR target.
export FAKE_RECENT_BACKUP=1
if printf 'RESTORE DRILL\n' |
    bash "$SCRIPT" restore-drill > "$FAKE_ROOT/recent-backup.log" 2>&1; then
  echo "Restore unexpectedly continued with a backup that just completed" >&2
  exit 1
fi
grep -q "The newest backup completed too recently" "$FAKE_ROOT/recent-backup.log"
test ! -f "$FAKE_ROOT/state/restore"
unset FAKE_RECENT_BACKUP

# A successful drill must verify and delete its owned temporary clone.
printf 'RESTORE DRILL\n' |
  bash "$SCRIPT" restore-drill > "$FAKE_ROOT/restore.log"
grep -q "Restore drill completed successfully" "$FAKE_ROOT/restore.log"
grep -q "Temporary restore instance was removed" "$FAKE_ROOT/restore.log"
test ! -f "$FAKE_ROOT/state/restore"

# A failed clone that created a destination must label and remove that clone.
rm -f "$FAKE_ROOT/state/after_verify"
export FAKE_CLONE_FAIL=1
if printf 'RESTORE DRILL\n' |
    bash "$SCRIPT" restore-drill > "$FAKE_ROOT/clone-fail.log" 2>&1; then
  echo "Failed clone simulation unexpectedly passed" >&2
  exit 1
fi
grep -q "Temporary restore instance was removed" "$FAKE_ROOT/clone-fail.log"
test ! -f "$FAKE_ROOT/state/restore"
unset FAKE_CLONE_FAIL

# A failed operation wait plus an initial 404 remains unresolved and actionable.
rm -f "$FAKE_ROOT/state/restore" "$FAKE_ROOT/state/labels" \
  "$FAKE_ROOT/state/after_verify" "$FAKE_ROOT/state/wait_failed"
export FAKE_TRANSIENT_WAIT=1
if printf 'RESTORE DRILL\n' |
    bash "$SCRIPT" restore-drill > "$FAKE_ROOT/wait-transient.log" 2>&1; then
  echo "Transient operation wait unexpectedly passed" >&2
  exit 1
fi
grep -q "A restore request was submitted but its final state is unknown" \
  "$FAKE_ROOT/wait-transient.log"
grep -q "fake-restore-operation" "$FAKE_ROOT/wait-transient.log"
grep -q "gcloud sql operations wait" "$FAKE_ROOT/wait-transient.log"
test -f "$FAKE_ROOT/state/restore"
test ! -f "$FAKE_ROOT/state/labels"
unset FAKE_TRANSIENT_WAIT
rm -f "$FAKE_ROOT/state/restore" "$FAKE_ROOT/state/wait_failed"

# A transient inspection error must fail loud and retain the clone for manual action.
rm -f "$FAKE_ROOT/state/after_verify"
export FAKE_TRANSIENT_AFTER_VERIFY=1
if printf 'RESTORE DRILL\n' |
    bash "$SCRIPT" restore-drill > "$FAKE_ROOT/transient.log" 2>&1; then
  echo "Transient inspection failure unexpectedly passed" >&2
  exit 1
fi
grep -q "Could not determine whether" "$FAKE_ROOT/transient.log"
grep -q "Temporary instance may still exist" "$FAKE_ROOT/transient.log"
grep -q "gcloud sql instances delete" "$FAKE_ROOT/transient.log"
test -f "$FAKE_ROOT/state/restore"

echo "production-readiness.sh safety tests passed"