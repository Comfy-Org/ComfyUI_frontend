# ADR-TESTING-RECORDER-comfy-test-recorder-constraints: comfy-test Recorder Constraints

Date: 2026-12-05

## Status

Accepted

## Context

`tools/test-recorder` drives Vite, Playwright, git, gh and coding-agent CLIs on contributors' machines. Several behaviours exist only because of how those tools behave. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Environment checks

- `checks/backend.ts` (`isMultiUser`): `/api/users` returns `{ users }` with `--multi-user` and `{ migrated }` without; `/system_stats` cannot tell them apart.
- `checks/devServer.ts` (`fsProbeUrl`): Vite answers 403 for `/@fs` paths outside its root, so requesting our own `index.html` proves the port serves this checkout.
- `checks/devServerUrl.ts`: the check and the recorder share `devServerUrl()` so a passing check cannot point somewhere the recording does not.
- `checks/engines.ts` (`satisfies`): unparseable engine ranges count as satisfied; guessing wrong is worse than deferring.
- `checks/models.ts`: with no checkpoints the Missing Models dialog covers the canvas and every recorded click fails, so the check warns.
- `checks/playwright.ts`: `playwright install --dry-run` always exits 0, so the browser executable path is resolved directly.

### Process spawning (`cli/run.ts`)

`pnpm` is `pnpm.cmd` on Windows and Node ≥ 18.20 refuses to spawn a `.cmd` without a shell, so Windows uses a shell and POSIX keeps direct exec. With a shell Node does not quote arguments, so `quoteForCmd` quotes spaces and cmd.exe metacharacters.

### Dev server (`devserver/manager.ts`)

The recorder starts Vite with `--port` and `--strictPort` and no bare `--` (Vite ignores everything after it). Unpinned Vite walks upward from 5173 and the recorder would never probe the server it started. A running Vite that the recorder did not start is refused for `--backend` runs, because backend and Cloudflare Access settings live only in that process's environment and cannot be verified over the wire. The suggested alternate port is not probed and must not be described as free. In tests, `node:child_process` is CJS-backed with a non-configurable namespace, so `spawn` is mocked at the module (see the follow-up issue on injecting it).

### Recording (`recorder/template.ts`, `commands/record.ts`, `transform/rules.ts`)

- `storageStateKey`: custom backends key their saved session by a hash of the normalised origin and path, because a shared `custom` key replayed one host's cookies against another and caused auth redirect loops. Scheme-less input such as `localhost:8100` parses with an empty hostname and is treated as unparseable. The storage directory is created `0700` because it holds live session cookies.
- `recordingTarget`: the `comfyPage` fixture boots through OSS-only devtools APIs, so non-local targets get a bare-page template.
- The signed-in session is saved on a timer because the browser window can close at any time and there is no reliable close hook.
- `readMultiline` reports whether stdin survived, because Ctrl+D closes it for every later prompt.
- Transform rules apply top to bottom; specific `page.*` rules precede `replace-bare-page`. Codegen starts at the Record button, so the chosen workflow load is re-inserted. Codegen's `test('test', …)` title is replaced because `playwright/valid-title` rejects it.

### Plan, replay and agent pass

- `runPlan` prints a hand-off for the `playwright-test-generator` agent instead of driving a browser, because `record` relies on a human at `page.pause()`. It skips `runChecks` since it touches no services. `escapeForHandoff` escapes `<`/`>` and flattens newlines so caller text cannot forge handoff tags.
- `agent-replay` checks a path-like `--spec` on disk because a typo otherwise becomes a Playwright filter matching nothing. It does not set `PLAYWRIGHT_LOCAL`, which would turn video on for every run.
- `runAgentRefactor` never runs without the user's consent and allows 10 minutes; the earlier 3-minute budget timed out on real recordings.

### Opening the PR (`pr/gh.ts`, `pr/openPr.ts`)

- The test file is passed to pathspec negation as a repo-relative path; absolute paths slip past `:!<path>`.
- The PR stacks on the branch the user started from, falling back to `main` with a warning if that branch is not on the remote.
- Every other change is stashed before committing because the pre-commit vue-tsc check covers the whole `browser_tests/` project, and a stray broken file would fail the commit.
- `gh pr create` is called without `--fill`, which newer gh rejects alongside `--title`/`--body`.
- A non-TTY caller is never prompted to switch back; the recorder stays on the new branch.

## Consequences

- Windows support depends on the shell path and `quoteForCmd` staying correct.
- Reusing an already-running dev server for `--backend` runs is impossible by design.
