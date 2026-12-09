#!/bin/bash
set -euo pipefail

base="${1:?usage: check-adr-evil-merge.sh <base-rev> [head-rev]}"
head="${2:-HEAD}"
path='docs/adr/'
pathspec=':(top,glob)docs/adr/*.md'

if [[ "$base" =~ ^0+$ ]]; then
  exit 0
fi

rev_list_err="$(mktemp)"
trap 'rm -f "$rev_list_err"' EXIT
if ! merges="$(git rev-list --merges "$base..$head" 2>"$rev_list_err")"; then
  echo "ERROR: cannot resolve the revision range ${base}..${head}" >&2
  sed 's/^/       git: /' "$rev_list_err" >&2
  echo "       The guard did not run, so this is NOT evidence that no ADR was" >&2
  echo "       evil-merged. Check out with fetch-depth: 0, or pass a base that" >&2
  echo "       still exists (a force-push can orphan github.event.before)." >&2
  exit 2
fi
if [ -z "$merges" ]; then
  exit 0
fi

diff_paths="$(mktemp)"
trap 'rm -f "$rev_list_err" "$diff_paths"' EXIT
fail=0
for merge in $merges; do
  parents="$(git rev-list --parents -n 1 "$merge")"
  read -r _ first_parent other_parents <<< "$parents"
  if ! git diff-tree -r -z --name-only --diff-filter=A --no-commit-id "$first_parent" "$merge" -- "$pathspec" > "$diff_paths"; then
    echo "ERROR: cannot inspect paths for merge $merge" >&2
    exit 2
  fi
  while IFS= read -r -d '' file; do
    [ -n "$file" ] || continue
    in_some_parent=0
    for parent in $other_parents; do
      if ! listed="$(git ls-tree --name-only "$parent" -- "$file")"; then
        echo "ERROR: cannot inspect parent $parent of merge $merge" >&2
        exit 2
      fi
      if [ -n "$listed" ]; then
        in_some_parent=1
        break
      fi
    done
    if [ "$in_some_parent" -eq 0 ]; then
      echo "ERROR: merge $(git rev-parse --short "$merge") introduces ${file}" >&2
      echo "       present in neither of its parents — ADR governance content must land" >&2
      echo "       on its own commit so per-commit review tools can see it." >&2
      fail=1
    fi
  done < "$diff_paths"
done

if [ "$fail" -ne 0 ]; then
  echo "One or more merge commits evil-merged files under ${path}." >&2
fi
exit "$fail"
