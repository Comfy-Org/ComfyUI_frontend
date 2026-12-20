# ADR-AGENT-REPLAY-agent-conversation-recording-and-local-harness: Agent Conversation Recording and the Local Agent Harness

Date: 2026-12-05

## Status

Accepted

## Context

The agent conversation recorder (`scripts/agentConversation*.ts`) turns a live agent session or Langfuse traces into a replayable fixture, and `scripts/dev-agent-*` runs the cloud agent stack locally. Both depend on facts about external services. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Assembly gates (`scripts/agentConversationAssemble.ts`)

- psql returns a JSON column as an object, a string or NULL; `zJsonColumn` accepts all three.
- `appliedOps` reads the CRDT-on op echo or the CRDT-off ack summary, and ignores bare count keys because read tools also return them. The wire envelope is stripped; the replay mints its own.
- `checkTurnAgreement` requires exactly one terminal frame and one parent audit row per tool call, matching on tool and outcome as well as id. Set equality would hide a duplicated frame (ops replayed twice) or a duplicated row (dropped from the replay but counted in the draft). `buildResponse` relies on these checks and does not repeat them.
- `checkDraft`: the cached draft is the only witness that applied ops reached the document, so it must match the replay's own projection on every node's class, widget values and link, compared structurally because a JSON column may reorder keys. Subgraph interiors and layout are outside this guarantee.

### Langfuse source (`scripts/agentConversationFromLangfuse.ts`)

Only the turn span carries thread and turn ids; children inherit no attributes and find their turn through `parentObservationId`. The engine's launch span also carries the ids but no text; `gen_ai.operation.name = invoke_agent` marks the turn span (cloud `loop/host.go`). Langfuse never sees the socket's tab frame, so one is synthesised because the assembler binds through it. Langfuse credentials are never logged or written to an artifact.

### Live recorder (`scripts/agentConversationRecord.ts`)

Socket frames may lack a `data` object, unlike the replay union. `readRows` raises the buffer to 64 MiB because a draft plus tool results exceeds Node's 1 MiB default. redis-cli off a TTY prints envelopes one line at a time. The first turn only seeds the workflow and is not recorded.

### Local harness (`scripts/dev-agent-options.ts`, `dev-agent-record-mode.ts`, `dev-agent-supervisor.ts`)

The Temporal UI port is the gRPC port plus 1000, as in the cloud's dev server; the doc host defaults to 8096 beside the cloud stack's 8095 and Temporal's 7233. Record mode uses fixed user and workspace ids so reruns seed nothing new and the printed recorder command is stable; the seed statement contains only module constants. Postgres and Redis are checked with a TCP connect, and Temporal is polled because it binds a moment after starting. A catalog is written because `AGENT_CRDT_MODE=on` fails closed without one. `AGENT_TASK_QUEUE` stays at its default so the agent's own worker serves it. The supervisor treats any watched child exiting, even with code 0, as a failure.

## Consequences

- A recording that fails any gate is refused rather than repaired.
- The recorder and harness break when the cloud's wire format, span layout or ports change.
