# GitHub Workflows

## Naming Convention

Workflow files follow a consistent naming pattern: `<prefix>-<descriptive-name>.yaml`

### Category Prefixes

| Prefix     | Purpose                             | Example                              |
| ---------- | ----------------------------------- | ------------------------------------ |
| `ci-`      | Testing, linting, validation        | `ci-tests-e2e.yaml`                  |
| `release-` | Version management, publishing      | `release-version-bump.yaml`          |
| `pr-`      | PR automation (triggered by labels) | `pr-claude-review.yaml`              |
| `api-`     | External Api type generation        | `api-update-registry-api-types.yaml` |
| `i18n-`    | Internationalization updates        | `i18n-update-core.yaml`              |

## Documentation

Each workflow file contains comments explaining its purpose, triggers, and behavior. For specific details about what each workflow does, refer to the comments at the top of each `.yaml` file.

The candidate dependency prototype lives in `ci-tests-e2e.yaml`. See
[CI-PREREQUISITES-gate-expensive-candidate-tests](../../docs/adr/CI-PREREQUISITES-gate-expensive-candidate-tests.md)
for measured runtimes, required-check compatibility, and rollout limits.

## Repeating changed tests

`ci-tests-repeat-changed.yaml` runs on pull requests and reports the
`Repeat changed tests` check. It is not a required check. It runs each Vitest and
Playwright test case that the PR adds or changes 5 times with retries off. One
failed repetition fails the check. A PR with no changed test files passes without
installing dependencies.

A test case is changed when its own source differs from the base, including its
title, the titles and options of its `describe` blocks, and the list of a loop
that generates it. Edits to hooks, fixtures, helpers, or data declared outside
the case do not select it.

Playwright specs run against the build their project needs. Tests that only
belong to the `performance`, `audit`, `custom-nodes`, `agent-harness`, or
`cloud-live` projects are not repeated. Each Vitest and Playwright job stops after
40 minutes.

To see what a branch would repeat, and to repeat its Vitest tests:

```bash
pnpm exec tsx tools/ci/src/cicd/changed-tests.ts origin/main HEAD
PLAN='["src/path/to/file.test.ts:12"]' pnpm exec tsx tools/ci/src/cicd/repeat-changed-tests.ts vitest
```

For GitHub Actions documentation, see [Events that trigger workflows](https://docs.github.com/en/actions/writing-workflows/choosing-when-your-workflow-runs/events-that-trigger-workflows).
