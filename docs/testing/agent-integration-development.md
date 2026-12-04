# Local agent integration development

Use this environment when changing the frontend, the in-workspace
`@comfyorg/comfy-multi-player` package, and the standalone agent backend together.
One foreground command starts the agent under Air and the frontend under Vite. Both
reload when their source changes, and stopping the command tears down both processes
and deletes the temporary agent database.

```diagram
┌──────────────────────────────┐
│ pnpm tsx dev-agent…          │
└───────────┬──────────────────┘
            ├──▶ Vite :6207 ─────▶ frontend + workspace package HMR
            │       │
            │       ├── /api, /ws ─────────────────────▶ ComfyUI :8188
            │       └── /api/workflows, /api/agent (ws) ▶ standalone agent :6286
            │
            └──▶ Air ── rebuild/restart ──▶ Comfy-Org/cloud/services/agent
```

## Start here

Three jobs. Replay needs only ComfyUI on 8188. The other two need `../cloud`,
`air` on PATH and `ANTHROPIC_API_KEY`; recording also needs `cloud up` running
in `../cloud`.

**1. Replay the recorded conversations as tests** (specs and recordings arrive
with [#16764](https://github.com/Comfy-Org/ComfyUI_frontend/pull/16764) and
[#16776](https://github.com/Comfy-Org/ComfyUI_frontend/pull/16776))

```bash
DISTRIBUTION=cloud DEV_SERVER_COMFYUI_URL=http://127.0.0.1:8188 pnpm dev
```

```bash
PLAYWRIGHT_LOCAL=1 PLAYWRIGHT_TEST_URL=http://localhost:5173 DISTRIBUTION=cloud pnpm exec playwright test agentConversation --project=cloud
```

Add `--headed -g <case id>` to watch one. Set `TEST_COMFYUI_DIR` to the ComfyUI
install behind 8188 (or put it in `.env`) so the suite backs up and restores its
user data.

**2. Run the real agent locally.** Not needed for replay, where the agent's side
is data. Do it to drive the real model with hot reload while changing agent or
panel code, to run the unmocked smoke, or as the first step of recording.

```bash
pnpm tsx scripts/dev-agent-integration.ts
```

It prints the frontend URL once the agent is healthy; Ctrl-C stops Vite and Air
and deletes the temporary SQLite directory; `--help` lists the path and port
overrides. In a second terminal, the unmocked smoke (any spec under
`browser_tests/tests/agent` runs the same way):

```bash
PLAYWRIGHT_LOCAL=1 PLAYWRIGHT_TEST_URL=http://127.0.0.1:6207 pnpm exec playwright test agentHarnessSmoke --project=agent-harness
```

**3. Record a new conversation** (the recorder arrives with
[#16782](https://github.com/Comfy-Org/ComfyUI_frontend/pull/16782))

```bash
cd ../cloud && cloud up
```

```bash
AGENT_MODEL=claude-opus-5 COMFY_BIN=~/.local/bin/comfy pnpm tsx scripts/dev-agent-integration.ts --record --engine temporal --catalog <conversation fixture>
```

Paste the recorder command it prints, one `--prompt` per turn.

## Setup

1. Use Node 26 (`package.json` requires `>=26.8.2 <27`; see `.nvmrc`) and install
   this repository with `pnpm install`.
2. Check out `Comfy-Org/cloud` next to this repository, or pass its location with
   `--cloud-repo`.
3. Install the agent's file watcher:

   ```bash
   go install github.com/air-verse/air@v1.67.4
   ```

4. Build the agent's doc host once, in the cloud checkout. The standalone agent
   launches it on loopback and refuses to start without it, because the shared
   document write path is the only one it supports. It is a separate Node package
   with its own lockfile; `services/agent/dochost/start.sh` in the cloud repo shows
   the install and build it expects, and the agent looks for the built
   `services/agent/dochost/dist/server.js`.

5. Put `comfy-cli` on `PATH` (`pip install comfy-cli`). The agent reads its widget
   catalog through it and refuses to start if it is missing.
6. Start a local ComfyUI backend at `http://127.0.0.1:8188`.
7. Export `ANTHROPIC_API_KEY`. `ANTHROPIC_BASE_URL` may be used instead for a local
   compatible model endpoint.
8. To complete a turn through the Comfy model proxy without a browser login, start the
   harness with a Comfy API key:

   ```bash
   DEV_AGENT_COMFY_TOKEN=comfyui-… pnpm tsx scripts/dev-agent-integration.ts
   ```

   Vite forwards it to the standalone agent: a token that starts with `comfyui-` as
   `X-API-KEY`, anything else as a bearer token. The panel then sends without asking a
   signed-out user to sign in. Without it, a signed-out send opens the sign-in dialog.

   The browser learns this from `VITE_DEV_AGENT_PROXY_CREDENTIAL`, which
   `vite.config.mts` defines as `'true'` whenever the agent proxy is configured and
   `DEV_AGENT_COMFY_TOKEN` is set. Do not set it yourself: it is derived, it is read
   only in development mode, and the token itself never reaches the browser. It is the
   name to grep for when a signed-out panel sends anyway.

The root dependency on `@comfyorg/comfy-multi-player` may use the published npm
package or `workspace:`. The launcher warns that package source edits will not
hot-reload when the published package is selected, and refuses `pnpm link`; use
`workspace:` when developing the package alongside the frontend.

## Running the agent yourself

The launcher above is the supported path and nothing in this section is needed for it.
Start the agent in its own terminal only when you need to attach a debugger to it, run
a build Air does not produce, or keep it alive across frontend restarts. Then Vite needs
to be told where the agent published itself rather than handed a token:

```bash
VITE_AGENT_STANDALONE=true DEV_AGENT_URL=http://127.0.0.1:6286 \
  DEV_AGENT_DATA_DIR=~/.comfy-agent \
  pnpm dev --port 6207 --strictPort
```

`DEV_AGENT_DATA_DIR` is the agent's `AGENT_DATA_DIR` (its default is `~/.comfy-agent`).
Vite reads the token out of that directory's `agent.json` on each agent request, so
restarting the agent recovers on its own — no Vite restart, no page reload. It is
mutually exclusive with `DEV_AGENT_SESSION_TOKEN`.
Only the token is rediscovered. Vite continues forwarding to `DEV_AGENT_URL`, so an
agent restart on a different port still requires restarting Vite with the new URL.

Give it a path that already exists and that exists _as written_: Vite refuses to start
on a `DEV_AGENT_DATA_DIR` that is not a readable directory, so start the agent once
before using it. The shell expands `~` in the command above, but `.env` is read by
`dotenv`, which does not — a `DEV_AGENT_DATA_DIR=~/.comfy-agent` line in `.env` points
at a literal `./~/.comfy-agent` and the dev server will say so rather than answering 401
forever.

Starting Vite before the agent is fine once the directory exists: requests answer `401`
until the agent publishes `agent.json`, then succeed.

## How it works

The Vite proxy keeps the standalone session token server-side and sends it as
`X-Comfy-Agent-Session`. Without `DEV_AGENT_COMFY_TOKEN`, the browser's own `Authorization`
or `X-API-KEY` reaches the agent as the user's credential; with it, the proxy's header
replaces the browser's header of the same name. Browser REST and event WebSocket traffic use
same-origin `/api/agent` routes, and the saved-workflow index uses `/api/workflows`, while
all other `/api` and `/ws` traffic continues to reach ComfyUI.

### Modes

|                     | Standalone (no flag)                               | Record (`--record`)                                                                                |
| ------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| What runs           | frontend plus the agent alone: SQLite, no Docker   | the agent on the cloud repo's own local stack (`cloud up`): Postgres, Redis, the doc host it ships |
| Who uses it         | the dev loop; the smoke drives one real turn on it | whoever records a replay fixture                                                                   |
| Records graph edits | no: this configuration writes no per-op audit rows | yes                                                                                                |
| Cancels a turn      | no: the inline engine has no cancellation handle   | yes, with `--engine temporal`                                                                      |

### Pipeline

![Record, replay and smoke pipeline](./agent-replay-pipeline.svg)

HTTP and the socket are stubs because a replay must be deterministic and
model-free, so the agent's side is data; the in-process doc host runs the same
library the real host runs. The smoke is the only path that proves the real
HTTP, socket and agent together; it runs on the standalone harness, which
unsets `DOC_HOST_ENDPOINT` so the agent launches its own doc host on loopback
rather than using an external one. The harness does not select a CRDT mode: it
runs the same shared-document write path production runs. Every frame carries its offset from
the turn's first frame; replay sends back to back by default and
`AGENT_REPLAY_TIMING=recorded` waits out the recorded gaps.

## Glossary

- **Air:** the Go file watcher that rebuilds and restarts the local agent.
- **HMR:** hot module replacement; Vite updates frontend and workspace-package modules
  without a full development-server restart.
- **Standalone agent:** the Cloud repository's laptop mode, backed by local SQLite and
  an in-process event bus rather than Postgres, Redis, ingest, or Temporal.
- **Vite proxy:** the development-only same-origin bridge that forwards agent requests
  and injects the standalone session credential outside browser code.
- **`VITE_DEV_AGENT_PROXY_CREDENTIAL`:** the build-time flag Vite derives from
  `DEV_AGENT_COMFY_TOKEN` to tell the browser that the proxy supplies a user
  credential, so a signed-out send skips the sign-in dialog. Derived, never set by
  hand, and never the token.
- **`agent.json`:** the discovery file the standalone agent writes into its data
  directory on every start — `{ port, token, pid }`, mode 0600. It is how a local client
  finds the running agent and its current token without scanning ports.
