#!/usr/bin/env bash
# Whatever release GitHub flags "latest" is what `--front-end-version latest` resolves to.
set -euo pipefail

: "${REPO:?REPO is required}"

summary() {
  [[ -n "${GITHUB_STEP_SUMMARY:-}" ]] && printf '%s\n' "$@" >>"$GITHUB_STEP_SUMMARY"
  return 0
}

# design-system, desktop-ui and npm-types cut their own tags in this repo.
readonly FRONTEND_TAG='^v[0-9]+\.[0-9]+\.[0-9]+$'

tags_raw=$(
  gh api --paginate --slurp "repos/${REPO}/releases?per_page=100" |
    jq -r '.[][] | select(.draft == false and .prerelease == false) | .tag_name'
)

mapfile -t stable_tags < <(grep -E "$FRONTEND_TAG" <<<"$tags_raw" || true)

if [[ ${#stable_tags[@]} -eq 0 ]]; then
  echo "::warning::No stable semver releases found; '--front-end-version latest' will 404 until one exists."
  exit 0
fi

highest_tag=$(printf '%s\n' "${stable_tags[@]}" | sort -V | tail -1)

latest_stderr=$(mktemp)
trap 'rm -f "$latest_stderr"' EXIT
if latest_json=$(gh api "repos/${REPO}/releases/latest" 2>"$latest_stderr"); then
  current_tag=$(jq -r '.tag_name // empty' <<<"$latest_json")
elif grep -q 'HTTP 404' "$latest_stderr"; then
  current_tag=""
else
  cat "$latest_stderr" >&2
  exit 1
fi
echo "Highest stable semver: $highest_tag — GitHub's latest: ${current_tag:-<none>}"

if [[ "$current_tag" == "$highest_tag" ]]; then
  echo "OK: latest already matches the highest stable semver release."
  exit 0
fi

echo "::warning::latest is '${current_tag:-<none>}' but the highest stable release is '$highest_tag'; reassigning."
gh release edit "$highest_tag" --repo "$REPO" --latest

summary "## Latest-release auto-correction" "" \
  "- Previously flagged \`latest\`: \`${current_tag:-<none>}\`" \
  "- Reassigned \`latest\` to: \`$highest_tag\`"
