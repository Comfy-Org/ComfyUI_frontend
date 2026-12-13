#!/usr/bin/env bash
set -euo pipefail
shopt -s nocasematch

required=false
while IFS= read -r -d '' file; do
  case "$file" in
    *.md|*.test.*|*.stories.*) ;;
    .github/scripts/preview-auth*|.github/workflows/preview-auth.yml|package.json) required=true ;;
    packages/account-core/src/*|packages/account-ui/src/auth/*|packages/account-*/package.json|packages/api-client/src/*Session*) required=true ;;
    src/platform/auth/*|src/platform/account/auth/*|src/platform/account/*WorkspaceMenu*|src/platform/account/*WorkspaceSwitcher*|src/platform/account/*WorkspaceHeader*) required=true ;;
    src/platform/cloud/onboarding/*|src/platform/cloud/oauth/*|src/platform/billing/sdk/webSession*) required=true ;;
    src/router.ts|src/main.ts|src/App.vue|src/scripts/api.ts|src/extensions/core/cloudSessionCookie*|src/composables/useCoreCommands.ts|src/stores/userStore*) required=true ;;
    browser_tests/tests/workspace/unifiedWebSession*|.github/workflows/ci-tests-e2e.yaml|.github/actions/preview-gate/*) required=true ;;
  esac
done
echo "$required"
