# ADR-CI-TOKENS-pr-branch-pushes-run-in-workflow-run-consumers: PR branch pushes run in workflow_run consumers

Date: 2026-12-21

## Status

Accepted

## Context

Two `pull_request` workflows push generated commits back to the PR branch:
`i18n: Update Core` pushes translated locales to `version-bump-*` branches,
and the lint job in `CI: Tests E2E` pushes lint and format fixes. Both push
with `PR_GH_TOKEN`, a personal access token, because GitHub does not start
workflows for commits pushed with `GITHUB_TOKEN`. Without it, the pushed
commit has no CI and its required checks never report.

A `pull_request` workflow runs the workflow files from the PR's merge commit.
Anyone who can push a branch can rewrite those files, so any job in that
workflow can be edited to read a secret it can reference. Core CD M0 reduced
the exposure: generation runs without the token, and a separate push job
binds it only to allowlisted steps on the event SHA, which a contract test
checks. The token still sits in a workflow that the PR's own files define.

## Decision

Keep `PR_GH_TOKEN` for these pushes, and move every job that uses it out of
`pull_request` workflows into a `workflow_run` consumer. A consumer runs the
workflow files from the default branch, so a PR cannot change what it does
with the token.

Each consumer follows the pattern of `PR: Apply Lockfile Repair`:

1. The producer uploads its patch and the commit it was generated on as an
   artifact, and holds no push credentials.
2. The consumer resolves the PR from the run, requires a branch in this
   repository, and checks that the artifact's base commit is the run's head
   commit.
3. It applies the patch to that commit and rejects any change outside the
   paths the producer owns, and any symlink.
4. It confirms the PR head has not moved, then pushes with a lease on that
   commit.

The two consumers are:

- `PR: Push Core Locales`, a consumer of `i18n: Update Core`. It accepts only
  changes under `src/locales/`.
- `PR: Push Lint Autofix`, a consumer of `CI: Tests E2E`. It accepts any change
  outside `.github/`.

The producer workflows no longer reference `PR_GH_TOKEN`, and a contract test
checks that.

## Alternatives considered

The lint autofix runs inside `CI: Tests E2E`, whose `lint-and-format` check is
required, so its consumer runs only when that whole workflow completes. The
lint job fails after it uploads a patch, which keeps the unfixed commit's
required check red and skips the test jobs, so the run ends early and the fix
commit gets its own full run. These options were rejected:

- A separate `CI: Lint Autofix` producer with its own consumer, with the E2E
  lint job reduced to verifying. Fixes would land sooner, but every revision
  would be linted twice.
- Keeping the M0 split, where the push job stays in the `pull_request`
  workflow and an allowlist test limits the steps that can see the token. The
  token would still be reachable from a workflow that the PR's own files
  define.

## Consequences

- A PR cannot change how the consumer workflows use `PR_GH_TOKEN`. Whether a
  workflow the PR defines can read the token depends on the secret's own
  scope, which these workflows do not set.
- A consumer takes effect only after it reaches the default branch, so a PR
  that changes one cannot test the new consumer on itself.
- The push happens one workflow later, so a fix commit arrives after the
  producer run finishes instead of within it. For lint fixes, that means
  after the E2E run, and the fix commit then starts a new E2E run.
