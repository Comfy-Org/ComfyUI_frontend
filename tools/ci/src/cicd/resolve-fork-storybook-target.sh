#!/usr/bin/env bash
set -euo pipefail

fail() {
  echo "Error: $1" >&2
  exit 1
}

: "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is required}"
: "${GITHUB_OUTPUT:?GITHUB_OUTPUT is required}"
: "${RESOLVED_PR_NUMBER:?RESOLVED_PR_NUMBER is required}"
: "${RUN_HEAD_SHA:?RUN_HEAD_SHA is required}"
: "${RUN_HEAD_REPOSITORY:?RUN_HEAD_REPOSITORY is required}"

pages_project="${STORYBOOK_PAGES_PROJECT:-comfy-storybook}"

[[ "$RESOLVED_PR_NUMBER" =~ ^[1-9][0-9]{0,9}$ ]] ||
  fail "PR number '$RESOLVED_PR_NUMBER' is not a positive integer"
[[ "$RUN_HEAD_SHA" =~ ^[0-9a-f]{40}$ ]] ||
  fail "workflow_run head SHA is not a full commit SHA"
[[ "$pages_project" =~ ^[a-z0-9]([a-z0-9-]{0,56}[a-z0-9])?$ ]] ||
  fail "Pages project '$pages_project' is not a valid Cloudflare Pages project name"

pr_json=$(gh api "repos/$GITHUB_REPOSITORY/pulls/$RESOLVED_PR_NUMBER")

pr_field() {
  jq -r "$1 // \"\"" <<<"$pr_json"
}

[[ "$(pr_field '.number')" == "$RESOLVED_PR_NUMBER" ]] ||
  fail "API returned a different PR than #$RESOLVED_PR_NUMBER"
[[ "$(pr_field '.state')" == "open" ]] ||
  fail "PR #$RESOLVED_PR_NUMBER is not open"
[[ "$(pr_field '.base.repo.full_name')" == "$GITHUB_REPOSITORY" ]] ||
  fail "PR #$RESOLVED_PR_NUMBER does not target $GITHUB_REPOSITORY"
[[ "$(pr_field '.head.sha')" == "$RUN_HEAD_SHA" ]] ||
  fail "PR #$RESOLVED_PR_NUMBER head SHA does not match the workflow_run head SHA"
[[ "$(pr_field '.head.repo.full_name')" == "$RUN_HEAD_REPOSITORY" ]] ||
  fail "PR #$RESOLVED_PR_NUMBER head repository does not match the workflow_run head repository"
[[ "$RUN_HEAD_REPOSITORY" != "$GITHUB_REPOSITORY" ]] ||
  fail "PR #$RESOLVED_PR_NUMBER is not from a fork"

{
  echo "number=$RESOLVED_PR_NUMBER"
  echo "branch=fork-pr-$RESOLVED_PR_NUMBER"
  echo "project=$pages_project"
} >>"$GITHUB_OUTPUT"
