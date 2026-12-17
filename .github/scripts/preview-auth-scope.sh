#!/usr/bin/env bash
set -euo pipefail
shopt -s nocasematch

seen=false
required=${FORCE_AUTH_E2E:-false}
while IFS= read -r -d '' file; do
  seen=true
  case "$file" in
    *auth*|*login*|*logout*|*sign-in*|*sign-out*|*signin*|*signout*|*signup*|*sign-up*|*token*|*credential*|*redirect*|*config*|*client*|*sdk*|*workspace*|*menu*|*identity*|*sso*|*account*|*session*|*firebase*|*cookie*|*router*|*middleware*|*navigation*|*header*|*global.css|*.module.css) required=true ;;
    src/platform/graphRepair/*/*) required=true ;;
    README.md|LICENSE|docs/*.md|src/platform/graphRepair/*.ts|src/platform/graphRepair/*.css) ;;
    *) required=true ;;
  esac
done
if [[ "$seen" == false ]]; then
  required=true
fi
echo "$required"
