#!/usr/bin/env bash
# Mocked idempotency and policy-shape tests for gcp/setup-monitoring.sh.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="$ROOT/gcp/setup-monitoring.sh"
FAKE_ROOT="$(mktemp -d)"

cleanup() {
  rm -rf "$FAKE_ROOT"
}
trap cleanup EXIT

make_fake_environment() {
  local test_root="$1"
  mkdir -p "$test_root/bin" "$test_root/state/checks"
  printf '[]\n' > "$test_root/state/policies.json"
  : > "$test_root/state/gcloud.log"

  cat > "$test_root/bin/gcloud" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
state="${FAKE_GCP_STATE:?}"
printf '%q ' "$@" >> "$state/gcloud.log"
printf '\n' >> "$state/gcloud.log"

case "${1:-} ${2:-} ${3:-}" in
  "config get-value account")
    echo "operator@example.test"
    ;;
  "config get-value project")
    echo "unrelated-project"
    ;;
  "projects describe aspire-pro-aba")
    echo "aspire-pro-aba"
    ;;
  "services enable monitoring.googleapis.com")
    ;;
  "run services describe")
    echo "${4:-service}"
    ;;
  "auth print-access-token ")
    echo "fake-access-token"
    ;;
  "monitoring uptime create")
    display_name="${4:?}"
    path="/"
    for arg in "$@"; do
      case "$arg" in
        --path=*) path="${arg#--path=}" ;;
      esac
    done
    if [[ "$path" == "/api/healthz" ]]; then
      check_id="api-health"
    else
      check_id="frontend"
    fi
    python3 - "$state/checks/$check_id.json" "$display_name" "$path" "$check_id" <<'PY'
import json
import sys

with open(sys.argv[1], "w", encoding="utf-8") as handle:
    json.dump({
        "name": f"projects/aspire-pro-aba/uptimeCheckConfigs/{sys.argv[4]}",
        "displayName": sys.argv[2],
        "monitoredResource": {
            "type": "uptime_url",
            "labels": {
                "host": "aspireaba.net",
                "project_id": "aspire-pro-aba",
            },
        },
        "httpCheck": {"path": sys.argv[3], "useSsl": True},
    }, handle)
PY
    ;;
  "monitoring uptime update")
    ;;
  "monitoring policies list")
    cat "$state/policies.json"
    ;;
  "monitoring policies create")
    policy_file=""
    for arg in "$@"; do
      case "$arg" in
        --policy-from-file=*) policy_file="${arg#--policy-from-file=}" ;;
      esac
    done
    python3 - "$state/policies.json" "$policy_file" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    policies = json.load(handle)
with open(sys.argv[2], encoding="utf-8") as handle:
    policy = json.load(handle)
policy["name"] = f"projects/aspire-pro-aba/alertPolicies/policy-{len(policies) + 1}"
policies.append(policy)
with open(sys.argv[1], "w", encoding="utf-8") as handle:
    json.dump(policies, handle)
PY
    ;;
  "monitoring policies update")
    policy_file=""
    for arg in "$@"; do
      case "$arg" in
        --policy-from-file=*) policy_file="${arg#--policy-from-file=}" ;;
      esac
    done
    python3 - "$state/policies.json" "$policy_file" "${4:?}" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    policies = json.load(handle)
with open(sys.argv[2], encoding="utf-8") as handle:
    replacement = json.load(handle)
replacement["name"] = sys.argv[3]
policies = [
    replacement if item.get("name") == sys.argv[3] else item
    for item in policies
]
with open(sys.argv[1], "w", encoding="utf-8") as handle:
    json.dump(policies, handle)
PY
    ;;
  *)
    echo "Unexpected fake gcloud command: $*" >&2
    exit 99
    ;;
esac
EOF

  cat > "$test_root/bin/curl" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
state="${FAKE_GCP_STATE:?}"
method="GET"
payload_file=""
url=""

while (($#)); do
  case "$1" in
    -X)
      method="$2"
      shift 2
      ;;
    --data-binary)
      payload_file="${2#@}"
      shift 2
      ;;
    -H|--max-time|-w|--write-out|-o|--output|--data-urlencode)
      shift 2
      ;;
    -fsS|-sS|--get)
      shift
      ;;
    http://*|https://*)
      url="$1"
      shift
      ;;
    *)
      shift
      ;;
  esac
done

if [[ "$url" == https://aspireaba.net/* ]]; then
  printf '200'
  exit 0
fi

case "$method $url" in
  "GET https://monitoring.googleapis.com/v3/projects/aspire-pro-aba/notificationChannels")
    if [[ -f "$state/channel.json" ]]; then
      printf '{"notificationChannels":['
      cat "$state/channel.json"
      printf ']}\n'
    else
      printf '{"notificationChannels":[]}\n'
    fi
    ;;
  "POST https://monitoring.googleapis.com/v3/projects/aspire-pro-aba/notificationChannels")
    status="VERIFIED"
    [[ "${FAKE_UNVERIFIED:-0}" == "1" ]] && status="UNVERIFIED"
    python3 - "$payload_file" "$state/channel.json" "$status" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    channel = json.load(handle)
channel["name"] = "projects/aspire-pro-aba/notificationChannels/production-alerts"
channel["verificationStatus"] = sys.argv[3]
with open(sys.argv[2], "w", encoding="utf-8") as handle:
    json.dump(channel, handle)
print(json.dumps(channel))
PY
    ;;
  "PATCH https://monitoring.googleapis.com/v3/projects/aspire-pro-aba/notificationChannels/production-alerts?updateMask=display_name,description,enabled")
    cat "$state/channel.json"
    ;;
  "POST https://monitoring.googleapis.com/v3/projects/aspire-pro-aba/notificationChannels/production-alerts:sendVerificationCode")
    touch "$state/verification-sent"
    printf '{}\n'
    ;;
  "GET https://monitoring.googleapis.com/v3/projects/aspire-pro-aba/uptimeCheckConfigs")
    python3 - "$state/checks" <<'PY'
import glob
import json
import os
import sys

checks = []
for path in sorted(glob.glob(os.path.join(sys.argv[1], "*.json"))):
    with open(path, encoding="utf-8") as handle:
        checks.append(json.load(handle))
print(json.dumps({"uptimeCheckConfigs": checks}))
PY
    ;;
  *)
    echo "Unexpected fake curl request: $method $url" >&2
    exit 98
    ;;
esac
EOF

  chmod +x "$test_root/bin/gcloud" "$test_root/bin/curl"
}

run_with_fake_environment() {
  local test_root="$1"
  shift
  PATH="$test_root/bin:$PATH" \
    FAKE_GCP_STATE="$test_root/state" \
    "$@"
}

bash -n "$SCRIPT"

# Unverified email channels must stop before any checks or policies are created.
UNVERIFIED_ROOT="$FAKE_ROOT/unverified"
make_fake_environment "$UNVERIFIED_ROOT"
if run_with_fake_environment "$UNVERIFIED_ROOT" \
    env FAKE_UNVERIFIED=1 \
    bash "$SCRIPT" \
      --alert-email alerts@example.test \
      --confirm-recipient > "$UNVERIFIED_ROOT/run.log" 2>&1; then
  echo "Monitoring setup unexpectedly continued with an unverified channel" >&2
  exit 1
fi
grep -q "verification code" "$UNVERIFIED_ROOT/run.log"
test -f "$UNVERIFIED_ROOT/state/verification-sent"
test "$(find "$UNVERIFIED_ROOT/state/checks" -type f | wc -l)" -eq 0
python3 - "$UNVERIFIED_ROOT/state/policies.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    assert json.load(handle) == []
PY

# A complete run creates two checks and four policies; rerunning only updates.
IDEMPOTENT_ROOT="$FAKE_ROOT/idempotent"
make_fake_environment "$IDEMPOTENT_ROOT"
for run_number in 1 2; do
  run_with_fake_environment "$IDEMPOTENT_ROOT" \
    bash "$SCRIPT" \
      --alert-email alerts@example.test \
      --confirm-recipient > "$IDEMPOTENT_ROOT/run-$run_number.log"
done

grep -q "Production monitoring is configured" "$IDEMPOTENT_ROOT/run-2.log"
test "$(find "$IDEMPOTENT_ROOT/state/checks" -type f | wc -l)" -eq 2
test "$(grep -c '^monitoring uptime create ' "$IDEMPOTENT_ROOT/state/gcloud.log")" -eq 2
test "$(grep -c '^monitoring uptime update ' "$IDEMPOTENT_ROOT/state/gcloud.log")" -eq 2
test "$(grep -c '^monitoring policies create ' "$IDEMPOTENT_ROOT/state/gcloud.log")" -eq 4
test "$(grep -c '^monitoring policies update ' "$IDEMPOTENT_ROOT/state/gcloud.log")" -eq 4
test "$(grep -c -- '--period=1' "$IDEMPOTENT_ROOT/state/gcloud.log")" -eq 4
test "$(grep -c -- '--validate-ssl=true' "$IDEMPOTENT_ROOT/state/gcloud.log")" -eq 4
test "$(grep -Ec -- '--regions=usa-iowa.*europe.*asia-pacific' "$IDEMPOTENT_ROOT/state/gcloud.log")" -eq 2
test "$(grep -Ec -- '--set-regions=usa-iowa.*europe.*asia-pacific' "$IDEMPOTENT_ROOT/state/gcloud.log")" -eq 2

python3 - "$IDEMPOTENT_ROOT/state/policies.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    policies = json.load(handle)

assert len(policies) == 4
assert "alerts@example.test" not in json.dumps(policies)

availability = [
    policy for policy in policies
    if policy["userLabels"]["component"] == "availability"
]
error_rates = [
    policy for policy in policies
    if policy["userLabels"]["component"] == "cloud-run-errors"
]
assert len(availability) == 2
assert len(error_rates) == 2

for policy in availability:
    condition = policy["conditions"][0]["conditionThreshold"]
    assert condition["duration"] == "120s"
    assert condition["comparison"] == "COMPARISON_GT"
    assert condition["thresholdValue"] == 1
    assert condition["aggregations"][0]["crossSeriesReducer"] == "REDUCE_COUNT_FALSE"
    assert 'resource.type="uptime_url"' in condition["filter"]

for policy in error_rates:
    condition = policy["conditions"][0]["conditionThreshold"]
    assert condition["duration"] == "0s"
    assert condition["thresholdValue"] == 0.02
    assert condition["aggregations"] == condition["denominatorAggregations"]
    assert condition["aggregations"][0]["alignmentPeriod"] == "300s"
    assert condition["aggregations"][0]["perSeriesAligner"] == "ALIGN_DELTA"
    assert 'metric.label."response_code_class"="5xx"' in condition["filter"]
    assert condition["denominatorFilter"] in condition["filter"]
    service_name = (
        "aspire-frontend"
        if "aspire-frontend" in policy["displayName"]
        else "aspire-api"
    )
    assert f'resource.label."service_name"="{service_name}"' in condition["filter"]
PY

echo "setup-monitoring.sh tests passed"