# ADR-DEVEX-LINT-adopt-fallow-with-new-only-baselines: Adopt Fallow with New-Only Baselines

Date: 2026-06-29

## Status

Accepted

## Context

We already run [knip](https://knip.dev/) in CI (the lint-format check) and in
the pre-push hook to catch unused files, exports, and dependencies. It does not
cover duplication or complexity and has no diff-aware gate.

[Fallow](https://github.com/fallow-rs/fallow) covers that wider set and adds
`fallow audit`, which compares a change against the base branch and, with
baselines, fails only on newly-introduced problems. See its docs for what each
check does.

Two repo-specific facts shape how we adopt it. The repo already carries
inherited findings (litegraph and store members kept for the extension API,
intra-lib cycles, duplicate test fixtures, a marketing file waiting on a page
that imports it); gating on those would block unrelated work. And static
analysis cannot tell intentional-but-unreferenced code from real dead code, so
build and Storybook entry points, the extension API surface, lazily-loaded
modules, build-time icon sets, and hoisted phantom deps have to be declared.

## Decision

Adopt Fallow, introduced as a stack of small PRs so each cleanup is reviewable
on its own: remove the real findings first, then record what stays. Exceptions
go in `.fallowrc.jsonc` (Fallow reads JSONC, so each entry carries a comment
explaining why it is there) and inherited findings go in `.fallow-baselines/`
under `audit.gate: new-only`, so `audit` only flags new issues. Where they
overlap, the exceptions mirror the existing knip ones. No complexity threshold
was lowered and no rule disabled; the baselines are a migration aid to shrink
and re-save as code is cleaned up, not the target state.

### Gating

`fallow audit` gates every pull request and every merge-queue entry. The
`fallow` job in `ci-tests-e2e.yaml` audits the change against its base
(`HEAD^1` for a pull request, the queue base for `merge_group`). The
`preflight` job fails unless that job succeeded, and the required
`e2e-status` check fails whenever `preflight` does, so a new finding blocks the
merge. Fallow has no required check of its own. The pre-push hook runs the same
audit locally against the branch's base.

Knip stays. Each finding class has one owning tool:

| Finding class                  | Owner  | Gate                                                     |
| ------------------------------ | ------ | -------------------------------------------------------- |
| Unused files                   | knip   | `lint-and-format`, pre-push; Fallow through `e2e-status` |
| Unused exports                 | knip   | `lint-and-format`, pre-push; Fallow through `e2e-status` |
| Unused dependencies            | knip   | `lint-and-format`, pre-push; Fallow through `e2e-status` |
| Duplication                    | Fallow | `e2e-status` through `preflight`, pre-push               |
| Complexity                     | Fallow | `e2e-status` through `preflight`, pre-push               |
| Unused class and store members | Fallow | `e2e-status` through `preflight`, pre-push               |

Fallow's dead-code rules for unused files, exports, and dependencies keep their
default `error` severity, so a new finding in those classes also fails
`e2e-status` through Fallow. Knip still owns them: when the two tools disagree,
knip's exception list is the reference and `.fallowrc.jsonc` mirrors it. Fallow
also reports import cycles, which dependency-cruiser owns.

### Baselines

The pull request that removes, moves, or splits baselined code re-saves the
affected file in `.fallow-baselines/`. No one owns a periodic refresh. A
baseline only ever shrinks or follows code it already covered; adding a new
finding to it needs the same justification as a new entry in `.fallowrc.jsonc`.

## Consequences

### Positive

- Coverage knip does not have: duplication, complexity, and a diff-aware gate.
- The cleanup stack removed real unused deps, dead exports, an unused type, and
  a duplicate component.
- The new-only gate lets us adopt without first clearing the backlog.

### Negative

- Two tools gate unused files, exports, and dependencies, so an exception has
  to be recorded in both `knip.config.ts` and `.fallowrc.jsonc`.
- Fallow's verdict reaches branch protection only through `e2e-status`, so a
  Fallow failure reads as an E2E failure until the reader opens `preflight`.
- A baseline can hide a new instance of an already-baselined pattern when it
  lands in an already-baselined file; baselines need re-saving as code changes.
- Contributors have to learn which findings are real and which belong in the
  exception list.

## Notes

Gating was decided in
[#14769](https://github.com/Comfy-Org/ComfyUI_frontend/issues/14769) and wired
in [#18760](https://github.com/Comfy-Org/ComfyUI_frontend/pull/18760).
