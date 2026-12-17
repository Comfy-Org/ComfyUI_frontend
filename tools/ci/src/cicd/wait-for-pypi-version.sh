#!/usr/bin/env bash
# Reports `confirmed` rather than failing: a slow index must annotate the pin PR, not skip it.
set -euo pipefail

: "${PACKAGE:?PACKAGE is required}"
: "${TARGET_VERSION:?TARGET_VERSION is required}"

timeout_seconds=${TIMEOUT_SECONDS:-900}
poll_seconds=${POLL_SECONDS:-20}
fail_on_timeout=${FAIL_ON_TIMEOUT:-false}
readonly DIST_NAME="${PACKAGE//-/_}"

escape_ere() {
  local value=$1
  local escaped=''
  local i char
  for ((i = 0; i < ${#value}; i++)); do
    char=${value:i:1}
    case "$char" in
      '[' | ']' | \\ | '.' | '^' | '$' | '*' | '+' | '?' | '(' | ')' | '{' | '}' | '|')
        escaped+="\\$char"
        ;;
      *)
        escaped+="$char"
        ;;
    esac
  done
  REPLY=$escaped
}

escape_ere "$DIST_NAME"
DIST_PATTERN=$REPLY
readonly DIST_PATTERN
escape_ere "$TARGET_VERSION"
VERSION_PATTERN=$REPLY
readonly VERSION_PATTERN

installable() {
  curl -sf --connect-timeout 10 --max-time 20 \
    "https://pypi.org/pypi/${PACKAGE}/${TARGET_VERSION}/json" -o /dev/null || return 1
  # pip resolves against the simple index, which lags the JSON API.
  local simple_html
  simple_html=$(curl -sf --connect-timeout 10 --max-time 20 "https://pypi.org/simple/${PACKAGE}/") || return 1
  grep -qE "(^|[/\">[:space:]])${DIST_PATTERN}-${VERSION_PATTERN}(-[^-[:space:]\"<>#/]+)*\.(whl|tar\.gz)([#\"<[:space:]]|$)" \
    <<<"$simple_html" || return 1
}

echo "Waiting up to $((timeout_seconds / 60))m for ${PACKAGE}==${TARGET_VERSION}..."

SECONDS=0
deadline=$timeout_seconds
if ((timeout_seconds > 0)); then
  while true; do
    if installable; then
      echo "${PACKAGE}==${TARGET_VERSION} is installable."
      echo "confirmed=true" >>"${GITHUB_OUTPUT:-/dev/null}"
      exit 0
    fi
    remaining=$((deadline - SECONDS))
    ((remaining > 0)) || break
    sleep "$((remaining < poll_seconds ? remaining : poll_seconds))"
  done
fi

echo "confirmed=false" >>"${GITHUB_OUTPUT:-/dev/null}"
if [[ "$fail_on_timeout" == "true" ]]; then
  echo "::error::${PACKAGE}==${TARGET_VERSION} still not installable after $((timeout_seconds / 60))m (${timeout_seconds}s)."
  exit 1
fi
echo "::warning::${PACKAGE}==${TARGET_VERSION} still not installable after $((timeout_seconds / 60))m."
