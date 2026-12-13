#!/usr/bin/env bash
set -euo pipefail
shopt -s nocasematch

required=false
while IFS= read -r -d '' file; do
  if [[ ${1:-} == --api ]]; then
    IFS= read -r -d '' patch || exit 1
  fi
  case "$file" in
    package.json|pnpm-workspace.yaml|pnpm-lock.yaml|packages/account-core/package.json|packages/account-ui/package.json)
      if [[ $# == 2 ]]; then
        patch=$(git diff --no-renames --no-ext-diff --unified=0 "$1" "$2" -- "$file")
      fi
      if [[ ( ${1:-} == --api && -z "$patch" ) || "${patch:-}" =~ (^|$'\n')[+-][^$'\n']*(firebase|vuefire|@comfyorg/(account-core|account-ui|api-client)) ]]; then
        required=true
      fi
      ;;
    *.md|*.test.*|*.stories.*) ;;
    .github/scripts/preview-auth*) required=true ;;
    packages/account-core/src/*|packages/account-ui/src/auth/*|packages/api-client/src/*Session*|packages/api-client/src/*Auth*|packages/api-client/src/ComfyApi.ts|packages/api-client/src/retryPolicy.ts) required=true ;;
    src/platform/account/components/CurrentUser*.vue|src/platform/account/components/ProfileMenuWorkspace.vue) required=true ;;
    src/platform/workspace/stores/teamWorkspaceStore.ts|src/platform/workspace/api/workspaceApi.ts|src/platform/workspace/api/workspaceApiAuth.ts) required=true ;;
    src/platform/remote/ingest/ingestApi.ts|src/platform/remote/ingest/ingestApiUrl.ts|src/platform/remote/ingest/webSessionAdapter.ts) required=true ;;
    src/extensions/core/cloudRemoteConfig.ts|src/platform/remoteConfig/refreshRemoteConfig.ts|src/platform/remoteConfig/remoteConfigStore.ts) required=true ;;
    src/platform/auth/*|src/platform/account/auth/*|src/platform/account/*WorkspaceMenu*|src/platform/account/*WorkspaceSwitcher*|src/platform/account/*WorkspaceHeader*) required=true ;;
    src/platform/cloud/onboarding/*|src/platform/cloud/oauth/*|src/platform/billing/sdk/webSession*) required=true ;;
    src/composables/useFeatureFlags.ts|src/router.ts|src/bootstrap.ts|src/main.ts|src/App.vue|src/scripts/api.ts|src/extensions/core/cloudSessionCookie*|src/composables/useCoreCommands.ts|src/stores/bootstrapStore.ts|src/stores/userStore*) required=true ;;
    browser_tests/tests/workspace/unifiedWebSession*|.github/workflows/ci-tests-e2e.yaml|.github/actions/preview-gate/*) required=true ;;
  esac
done
echo "$required"
