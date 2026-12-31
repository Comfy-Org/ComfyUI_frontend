#!/usr/bin/env bash
set -euo pipefail

: "${PACKAGE:?PACKAGE is required}"
: "${TARGET_VERSION:?TARGET_VERSION is required}"

timeout_seconds=${TIMEOUT_SECONDS:-900}
poll_seconds=${POLL_SECONDS:-20}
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

remaining_seconds() {
  echo $((deadline - $(date +%s)))
}

probe() {
  local budget
  budget=$(remaining_seconds)
  ((budget > 0 || first_attempt)) || return 1
  ((budget > 0)) || budget=1
  curl -sf --connect-timeout $((budget < 10 ? budget : 10)) \
    --max-time $((budget < 20 ? budget : 20)) "$@"
}

installable() {
  probe "https://pypi.org/pypi/${PACKAGE}/${TARGET_VERSION}/json" -o /dev/null || return 1
  local simple_html
  simple_html=$(probe "https://pypi.org/simple/${PACKAGE}/") || return 1
  grep -qE "(^|[/\">[:space:]])${DIST_PATTERN}-${VERSION_PATTERN}(-[^-[:space:]\"<>#/]+)*\.(whl|tar\.gz)([#\"<[:space:]]|$)" \
    <<<"$simple_html" || return 1
}

echo "Waiting up to $((timeout_seconds / 60))m for ${PACKAGE}==${TARGET_VERSION}..."

deadline=$(($(date +%s) + timeout_seconds))
first_attempt=$((timeout_seconds > 0))
final_attempt=0
while true; do
  if installable; then
    echo "${PACKAGE}==${TARGET_VERSION} is installable."
    exit 0
  fi
  first_attempt=0
  remaining=$(remaining_seconds)
  ((remaining > 1 && !final_attempt)) || break
  if ((remaining > poll_seconds)); then
    sleep "$poll_seconds"
  else
    final_attempt=1
    sleep "$((remaining / 2))"
  fi
done

echo "::error::${PACKAGE}==${TARGET_VERSION} still not installable after $((timeout_seconds / 60))m (${timeout_seconds}s)."
exit 1
