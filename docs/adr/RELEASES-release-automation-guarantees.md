# ADR-RELEASES-release-automation-guarantees: Release Automation Guarantees

Date: 2026-12-05

## Status

Accepted

## Context

Release sheriff assignment, backport labelling, stranded-fix detection, SDK release planning and the Slack changelog each exist because a release went wrong. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Release sheriff (`scripts/release-sheriff/release-sheriff.ts`)

- The sheriff owns backports, version bumps and automation-authored PRs, because bot PRs sat unassigned for weeks. gh reports apps as `app/<slug>`. Version-bump branches must include the version number (`version-bump-fix-…` is a feature branch); backports match the `[backport` title prefix written by `pr-backport.yaml`, not a substring.
- Existing assignees and review requests are never overwritten. Candidates come from narrow queries merged by number, then re-filtered by `isSheriffPr`.
- `POST …/assignees` silently ignores a login without push access and still returns 201, so `assigneeAccepted` checks the echoed list. Assignment and review request are independent; one failing does not undo the other.
- Reads retry GraphQL 502/503. Mutations retry once only, since their failures (422, 403) are usually permanent. Assignment retries are safe because adding an assignee is idempotent.
- Workflow outputs are forced to one line (`singleLine`) and `degraded` is written once, because a heredoc output ends at the first matching delimiter line and a second record misparses. The failure step reads it so the Slack alert says why.

### Backport labels (`tools/ci/src/cicd/backport-label.ts`, `backport-token-scopes.test.ts`)

- `pr-backport.yaml` applies the `backport` label only when it creates the PR itself. Conflicted cherry-picks are finished by hand and arrive unlabelled, which hides them from `backport-auto-merge.yaml`. The label is therefore derived from the branch name.
- `toSafeBranchName` copies the workflow's `tr '/' '-'` exactly, including its collisions; matching the producer is the point. The pattern allows a `<user>/` prefix because hand-finished backports use one (PRs 15102 and 15103), while the `\d+-to-` core and base check keep branches merely about backports out.
- Workflows running under `PR_GH_TOKEN` use REST instead of `gh pr edit`, which needs `read:org` over GraphQL. The label cleanup must read, then decide, then delete, and must not pipe the read into `grep`, where a failed read looks like an absent label.

### Stranded fixes (`check-stranded-release-commits.ts`)

- Merged onto a release branch is not shipped: v1.47.10 was tagged before a backported fix, ComfyUI pinned it, and users reported the fixed bug for a week. Only lines users consume are checked: the ComfyUI-pinned minor and the newest minor on PyPI.
- Fix subjects include bare `Fix …` leads (PR 14116 had no colon). Git is called with `execFileSync` because ref names may contain shell metacharacters.
- Same-line lag of the pin is a defect; stable trailing the newest minor is intended. The newest version is compared per line on PyPI, not against the pin.
- A branch version ahead of its newest tag is a pending bump needing recovery, not a new dispatch (1.48.8/1.48.9 were burned this way). Dispatch fails closed when either value is unreadable. The stranded pinned line is emitted so CI can cut the patch. `resolveTargetVersion` applies the same rule.

### SDK releases (`scripts/sdk-release-plan.ts`)

`account-core` keeps `ingest-types` external, so schema changes ship through the `ingest-types` release alone. A version raised by a reviewer on the open release PR is kept. A bump whose publish failed is not a release and is planned again; nothing is planned on the release merge itself while its publish is running.

### Slack changelog (`release-slack-changelog.ts`)

- Moved from Comfy-PR's polling task, which posted 89 KB bodies inline. A short headline is posted first and the changelog follows as sequential replies, because Slack orders a thread by arrival. Chunks are 3500 characters (Comfy-PR's readability size, not a protocol limit), split on whole lines and never blank, since `chat.postMessage` rejects empty text.
- Posts are paced at about one per second per channel. A 429 has no JSON body, so status is checked before parsing; a 200 with `ok: false` is a failure.
- The section ends at `## ` not `###`, since GitHub emits category subheadings inside What's Changed. PRs are counted by distinct URL because New Contributors repeats them.
- Duplicate detection matches the release URL with a boundary (v1.56.1 is a prefix of v1.56.10), because un-publishing to roll back Latest re-fires `published`. If the history read lacks `channels:history`, it posts anyway: a silent release is worse than a duplicate.
- The release JSON is read from a file and never enters the environment: release bodies already reach about 90 KB, most of Linux's 128 KB `MAX_ARG_STRLEN`, and a body that grows past it would fail every later step with "Argument list too long". The entry avoids top-level await so `tsx -e` imports still work.

## Consequences

- Release tooling favours a noisy failure or a duplicate post over a silent miss.
- Changes to `pr-backport.yaml` branch naming must be mirrored in `toSafeBranchName`.
