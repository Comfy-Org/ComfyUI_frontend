#!/usr/bin/env bash
set -euo pipefail

: "${GITHUB_OUTPUT:?}"
API_URL="${GITHUB_API_URL:-https://api.github.com}"

decide() {
  printf 'allowed=%s\nreason=%s\n' "$1" "$2" >> "${GITHUB_OUTPUT}"
  echo "Preview gate: allowed=$1 sender='${SENDER_LOGIN:-}' reason=$2"
  exit 0
}

github_get() {
  local token="$1" path="$2" body="$3" status
  status="$(curl --silent --show-error --max-time 20 \
    --output "${body}" --write-out '%{http_code}' \
    --config <(printf 'header = "Authorization: Bearer %s"\n' "${token}") \
    --header 'Accept: application/vnd.github+json' \
    --header 'X-GitHub-Api-Version: 2022-11-28' \
    "${API_URL}/${path}")" || return 0
  printf '%s' "${status}"
}

is_listed() {
  local candidate entries
  IFS=$', \n' read -r -d '' -a entries <<< "${BOT_ALLOWLIST:-}" || true
  for candidate in "${entries[@]}"; do
    [ "${candidate}" = "$1" ] && return 0
  done
  return 1
}

[ -n "${REPOSITORY:-}" ] || decide false 'repository is unknown'
[ -n "${HEAD_REPO:-}" ] || decide false 'head repository is unknown (deleted fork?)'
[ "${HEAD_REPO}" = "${REPOSITORY}" ] ||
  decide false "head repository ${HEAD_REPO} is not ${REPOSITORY}"
[ -n "${SENDER_LOGIN:-}" ] || decide false 'sender is unknown'

case "${GATE_MODE:-}" in
  org-member | repo-writer) ;;
  *) decide false "GitHub App is half-configured or gate mode '${GATE_MODE:-}' is unknown" ;;
esac

if [ "${SENDER_TYPE:-}" = 'Bot' ] || [[ "${SENDER_LOGIN}" == *'[bot]' ]]; then
  if is_listed "${SENDER_LOGIN}"; then
    decide true 'bot sender is in the preview bot allowlist'
  fi
  decide false 'bot sender is not in the preview bot allowlist'
fi

[[ "${SENDER_LOGIN}" =~ ^[A-Za-z0-9-]+$ ]] ||
  decide false 'sender login has unexpected characters'

body="$(mktemp)"
trap 'rm -f "${body}"' EXIT

case "${GATE_MODE:-}" in
  org-member)
    [ -n "${MEMBERSHIP_TOKEN:-}" ] || decide false 'GitHub App token is missing'
    status="$(github_get "${MEMBERSHIP_TOKEN}" "orgs/${ORG}/members/${SENDER_LOGIN}" "${body}")"
    case "${status}" in
      204) decide true "sender is a member of ${ORG}" ;;
      404) decide false "sender is not a member of ${ORG}" ;;
      *) decide false "org membership lookup failed (HTTP ${status:-none})" ;;
    esac
    ;;
  repo-writer)
    [ -n "${REPO_TOKEN:-}" ] || decide false 'repository token is missing'
    status="$(github_get "${REPO_TOKEN}" "repos/${REPOSITORY}/collaborators/${SENDER_LOGIN}/permission" "${body}")"
    case "${status}" in
      200) ;;
      404) decide false "sender is not a collaborator on ${REPOSITORY}" ;;
      *) decide false "collaborator permission lookup failed (HTTP ${status:-none})" ;;
    esac
    permission="$(jq -r '.permission // empty' "${body}" 2>/dev/null || true)"
    case "${permission}" in
      admin | write) decide true "sender has ${permission} permission on ${REPOSITORY}" ;;
      *) decide false "sender has ${permission:-no} permission on ${REPOSITORY}" ;;
    esac
    ;;
esac
