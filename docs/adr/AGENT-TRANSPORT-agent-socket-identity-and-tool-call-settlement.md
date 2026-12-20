# ADR-AGENT-TRANSPORT-agent-socket-identity-and-tool-call-settlement: Agent Socket, Identity, and Tool-Call Settlement

Date: 2026-12-05

## Status

Accepted

## Context

The agent event socket, the identity lookup and the local agent's owner handoff have constraints the code does not state. `agentEventTransport` turns agent wire frames into message parts and holds canvas-mutating tool calls at "streaming" until the CRDT follower catches up. These rules lived in code comments in the transport sources and in the transport and conversation store tests. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Agent socket, identity lookup, and owner handoff

- **`agentEventSource` connect**: a stale auth read (generation changed) leaves the `connecting` latch alone. The latch is released after the auth read returns, because the rest up to `open()` is synchronous; releasing earlier allowed a second read and an orphaned socket. An unreadable credential is retried on backoff. Only a connection that lasted `maxReconnectDelayMs` resets the backoff. `disconnect()` clears the latch so a hung auth read cannot block future connects.
- **Identity lookup (`agentIdentity`)**: the report budget equals `MAX_ATTEMPTS` and is separate from the attempt budget, which resets on every socket reopen. Terminal failures (401/403/404) always report. After the budget, one "still failing" marker distinguishes long flapping from a single cycle; `totalFailures` resets only on `reset()`.
- **Owner handoff**: the local agent server moves ownership only when a request carries the new credential and the previous owner's credential (`authority.go`, `HandOff`). The previous credential is overwritten everywhere by the time a `credential_not_owner` refusal arrives, so it is captured at identity change (`captureOutgoingCredentialForHandoff`, from `peekLastAgentCredential`) and held in a mailbox. Taking it clears the mailbox so only one racing refusal retries. If the handoff is refused, no retry can help; restarting ComfyUI is the only route (`AgentOwnerHandoffFailedError`).

### Tool-call settlement and wire identity

**Only canvas-mutating successes wait for the canvas.** Failed tool calls mutate nothing, and most tools are read-only or navigational, so neither produces a `doc_update`. They settle at once. Otherwise they would wait at the spinner for `STALE_AFTER_MS`.

**Catch-up can come before the terminal frame.** On a healthy doc host, the op's `doc_update` usually arrives while the tool is still running. The transport records applied updates, so a terminal frame that arrives later settles immediately.

**Live tool frames key on `tool_call_id`.** A restored part is matched by the provider `tool_call_id`, never by the audit row id.

**`message_id` is optional on `agent_active_tab`.** The thread alone must be enough to place the tab link, except when a background thread has more than one unsettled turn: `soleLiveBackgroundTurn` then finds no single recipient and the frame is dropped rather than guessed.

## Consequences

- Socket and identity changes must keep backoff growing under flapping and keep reporting bounded. The handoff depends on capturing the credential before anything overwrites it.
- The mutating-tool set controls user-visible latency.
