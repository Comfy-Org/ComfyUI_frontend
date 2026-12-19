# @comfyorg/test-recorder

Interactive CLI for recording and transforming Playwright browser tests for ComfyUI.

## Quick Start

**Prerequisites:** Node.js version matching this repo's `engines` field in `package.json`, pnpm, a running ComfyUI backend. See the [Browser Tests README](../../browser_tests/README.md) for detailed environment setup including Playwright installation and backend configuration.

```bash
pnpm comfy-test check       # Verify your environment is ready
pnpm comfy-test record      # Record a new test interactively (alias: recorder; needs a real terminal)
pnpm comfy-test plan --description "<what to test>"  # Non-interactive: print a plan for an agent to hand to playwright-test-generator
pnpm comfy-test transform <file>  # Transform raw codegen to conventions
pnpm comfy-test pr <file>   # Open a PR for a generated test
pnpm comfy-test list        # List available workflows
```

## For QA Testers

See the [Browser Tests README](../../browser_tests/README.md) for full setup instructions.

A test plan can prefill every setup answer in one copy-pastable command:

```bash
pnpm comfy-test record --distribution cloud --workflow default --tags @canvas,@widget --feature-flags node_library_essentials_enabled:true --use-case test-plan-step --description "seed stays fixed across runs" --name fixed-seed
```

Supplied answers are confirmed and their prompts are skipped. Invalid values
show a warning and return to the corresponding prompt.

`pnpm comfy-test recorder` is an alias of `pnpm comfy-test record`; both accept
the same flags.

Record flags:

- `--distribution <cloud|cloud-staging|cloud-prod|local>` selects the backend environment.
- `--backend <url>` connects to a custom backend and implies a custom distribution. Use it for any host without a named distribution, such as `--backend https://nightly.engcomfy.com`. For `record` it takes precedence when `--distribution` is also supplied. `check` accepts `--backend <url> --distribution custom`, which is the same as `--backend <url>` alone, and rejects `--backend` with any other `--distribution` value. `custom` is not a valid `--distribution` value without a backend URL.
- `--workflow <name>`, `--tags <a,b>`, and `--feature-flags <key:value,...>` configure the recording.
- `--use-case <reproduce-bug|verify-change|test-plan-step|contribute>`, `--description <text>`, and `--name <slug>` describe and name it.
- `--pr <number>` verifies the checkout revision before recording and offers to switch safely. It fails closed when the PR cannot be verified, never switches a checkout with uncommitted changes, and only continues on another checkout when you explicitly choose that fallback.
- `--force` replaces an existing spec with the same name without asking. Without it, `record` asks before overwriting and refuses when stdin is closed.

### Backends behind Cloudflare Access

The recorder opens a fresh browser profile with no Cloudflare Access session, so
a gated backend bounces every request to the Access login page and the app hangs
on the loading screen. Supply a service token instead — the dev server forwards
it on every proxied backend request:

```bash
export DEV_SERVER_CF_ACCESS_CLIENT_ID=<client id>
export DEV_SERVER_CF_ACCESS_CLIENT_SECRET=<client secret>
pnpm comfy-test record --backend https://nightly.engcomfy.com
```

Ask the team that owns the environment for a service token; never commit one.
Both variables must be set together, and the token is only forwarded to an
`https` backend (or a loopback address). While a token is configured the dev
server also refuses to act as an authenticated relay for another page: it
rejects cross-origin WebSocket upgrades, and answers `403` to a foreign-origin
HTTP request on every proxied route before the token is attached. Requests from
the dev server's own pages, and from non-browser callers that send neither
`Origin` nor `Sec-Fetch-Site`, are unaffected.

`--backend` configures the dev server through its own environment, and a
running Vite does not report which backend it proxies to. So when `--backend`
is used and a dev server is already listening, the recorder refuses to reuse it
rather than silently recording against the wrong host or without the token.
Either stop that server and re-run, or leave it running and give the recorder a
free port of its own:

```bash
COMFY_TEST_DEV_PORT=5174 pnpm comfy-test record --backend https://nightly.engcomfy.com
```

The recorder starts and configures that one itself, pinning it to the port with
`--port <port> --strictPort` so it cannot land somewhere the recorder is not
watching.

The distribution selector fetches and displays the currently deployed backend
version for each cloud environment. `comfy-test check --distribution <id>`
prints the same backend, ComfyUI, and deployment-environment information.

Cloud recordings pass feature flags as repeatable `?ff=name:value` URL
parameters. These overrides are scoped to the opened browser tab and disappear
when it closes. Local recordings continue to seed the existing `ff:<name>`
local-storage overrides through the test fixture.

### Storage-state retention

Each cloud backend keeps its own sign-in session file under
`~/.comfy-test` (`storage-state.<backend>.json`). These files hold live
session cookies, so at recorder start the folder is pruned: the newest
8 non-active files are kept, anything older than 30 days is removed, and
the file for the backend being recorded is never touched. For custom
backends the recorder first tries to remove the obsolete
`storage-state.custom.json` from before per-backend isolation; if that
survives, the same pruning rules apply to it. Pruning is best-effort —
a file that is locked or whose metadata cannot be read is skipped
without failing the session. A pruned backend means you sign in again
on your next recording for it; nothing else is affected.

## For Agents

`record` requires an interactive terminal and a human clicking a real
browser — it refuses to run under non-TTY stdin. Use `plan` instead:
non-interactive, no browser, no backend/dev-server dependency (it only
reads the filesystem and prints text). It validates your tags/workflow
and prints a plan block ready to hand to the `playwright-test-generator`
agent (`.claude/agents/playwright-test-generator.md`), which writes a
convention-compliant spec directly — then `comfy-test pr <file>` opens
the PR. See [Browser Tests README § For agents](../../browser_tests/README.md#for-agents)
for the full chain.

`agent-replay` runs the recorded agent conversations as tests against a
running dev server. On a terminal with no flags it asks which recording to
replay and whether to watch it; `--case <id>` narrows to one recording,
`--headed` shows it, `--video` records it, and `--help` prints usage without
running anything. `--spec <path>` replays the recordings through a spec other
than the default `agentConversation` ones — anything that asserts something
else about the same recordings, such as rendered node geometry, is reachable
through the CLI rather than a hand-written Playwright invocation. A spec
answers `--case` when it titles its cases `recorded <case id>`, the
convention `browser_tests/tests/agent/agentConversationReplay.spec.ts`
follows. The replay workflow is in
`.claude/skills/agent-integration-replay/SKILL.md`.

## Development

```bash
cd tools/test-recorder
pnpm build     # Compile TypeScript
pnpm dev       # Watch mode
```

Run unit tests from the repo root:

```bash
pnpm test:unit -- tools/test-recorder
```
