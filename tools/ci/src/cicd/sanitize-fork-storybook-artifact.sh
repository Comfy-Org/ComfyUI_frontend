#!/usr/bin/env bash
set -euo pipefail

fail() {
  echo "Error: $1" >&2
  exit 1
}

[[ $# -eq 1 ]] || fail "usage: $0 <artifact-dir>"
[[ -d "$1" && ! -L "$1" ]] || fail "artifact directory '$1' is missing or is a symlink"

root=$(realpath -e -- "$1")

while IFS= read -r -d '' link; do
  target=$(realpath -m -- "$link")
  case "$target" in
    "$root"/*) ;;
    *) fail "symlink '${link#"$root"/}' points outside the artifact directory" ;;
  esac
done < <(find "$root" -type l -print0)

server_side_entries=(_worker.js _routes.json functions _headers _redirects)

for entry in "${server_side_entries[@]}"; do
  if [[ -e "$root/$entry" || -L "$root/$entry" ]]; then
    echo "Stripping $entry from the fork Storybook artifact" >&2
    rm -rf -- "${root:?}/$entry"
  fi
done

for entry in "${server_side_entries[@]}"; do
  if [[ -e "$root/$entry" || -L "$root/$entry" ]]; then
    fail "$entry is still present after stripping"
  fi
done
