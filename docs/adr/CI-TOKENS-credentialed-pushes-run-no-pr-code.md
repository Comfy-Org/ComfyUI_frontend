# ADR-CI-TOKENS-credentialed-pushes-run-no-pr-code: Credentialed pushes run no PR code

Date: 2026-12-29

## Status

Accepted

## Context

Step M0 of the Core Continuous Delivery TDD hardens release provenance and CI
token handling. It landed in
[PR 25717](https://github.com/Comfy-Org/ComfyUI_frontend/pull/25717). Before
it, `ci-lint-format.yaml` checked out same-repo PRs with `PR_GH_TOKEN`
persisted in the checkout, ran `pnpm lint:fix` and the formatters (PR code and
its dependencies) in that job, then pushed and commented. `i18n-update-core.yaml`
did the same for locale generation. Any script or dependency the PR could
change could read a token with `contents: write`.

`PR_GH_TOKEN` is kept instead of `github.token` because commits pushed with
`github.token` do not trigger CI, and auto-fix commits must be checked like any
other commit.

## Decision

Split each credentialed push into a producer job and a push job in the same
workflow:

- The producer runs PR code with read-only `github.token` and
  `persist-credentials: false`. It uploads a patch artifact and reports the
  commit it ran on.
- The push job runs no repository code. It checks out the event head SHA
  (`github.event.pull_request.head.sha`, or `github.sha` for manual locale
  runs), applies the patch by artifact id, refuses patches outside its allowed
  paths (no `.github/` for auto-fix, only `src/locales/` for locales), and
  pushes with `--force-with-lease` against that SHA. It is skipped when the
  producer saw a different commit.
- A contract test keeps it that way: steps in credentialed jobs must be
  SHA-pinned allowlisted actions or plain `git`/`echo` shell lines, and the
  push steps are exercised against scratch remotes.

The other M0 calls recorded in the same PR:

- Release build, draft, type publish and summary all act on
  `merge_commit_sha`, and nothing publishes unless the merge changed
  `package.json` `version`.
- Only PRs labelled `nightly-bump` build the nightly channel until the M4
  cutover; every other release builds stable.
- M0 retires no release workflow. Each removal is its own PR after its
  replacement trigger exists and has run once.

## Alternatives considered

- **`workflow_run` push workflow.** `.github/AGENTS.md` prefers this two-workflow
  split, and it would also stop a PR from editing the push job itself. Deferred,
  not rejected: a same-repo PR author can already edit any workflow on their
  branch, so the realistic threat (PR code or a dependency reading the token)
  is closed by the in-workflow split. The move changes the event, ref and
  metadata plumbing for both push jobs, so it is a separate change: the
  auto-fix push moves to a `workflow_run` workflow triggered by "CI: Tests
  E2E" ([FRONT-5416](https://linear.app/comfyorg/issue/FRONT-5416)), accepting
  that auto-fix then lands after the full E2E run instead of after lint. The
  auto-fix comment still posts from the `pull_request` workflow, as it did
  before M0, until that move.
- **Keep the in-job push.** Rejected: it is the exposure M0 removes.
- **Push with `github.token`.** Rejected: auto-fix commits would skip CI.

## Consequences

- A lint run that saw an older branch tip pushes nothing; the next run fixes it.
- Auto-fix never touches `.github/`; those files must be fixed locally.
- New steps in the push jobs must pass the allowlist test or the test fails.
- Revisit when the `workflow_run` follow-up lands, or if CI needs a push job to
  run repository scripts.
