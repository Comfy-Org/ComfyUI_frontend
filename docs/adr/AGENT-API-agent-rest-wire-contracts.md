# ADR-AGENT-API-agent-rest-wire-contracts: Agent REST Wire Contracts

Date: 2026-12-05

## Status

Accepted

## Context

The agent REST client and schemas encode server contracts that cannot be read from the client alone. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- **Skill names** are display-only and clamped, not rejected, so one long name cannot drop a frame or a transcript.
- **`zTurnInProgressError`**: `type: 'TURN_IN_PROGRESS'` is the discriminator (cancel and answer 409s carry no `type`); both ids are optional because the server resolves them best-effort.
- **`DraftSnapshot`** carries no version: `workflow_draft.version` is a projection-cache counter, not a concurrency token.
- **`currentTabUnbound`** tells the server a fresh unsaved tab is selected, so it mints a workflow instead of reusing the thread's previous one.
- **`clientMessageId`** is echoed onto `agent_turn_started` so a sent message can be joined to its turn; absence is a gap in analytics, never a failed send.
- **`client_id`** is this tab's ComfyUI socket id, so local agent runs' execution events reach this canvas.
- **`Retry-After` HTTP-date** is parsed by hand: `Date.parse` accepts non-grammar inputs and is engine-dependent (rolls invalid dates, fixed two-digit-year pivot). RFC 9110 rolling 50-year window, UTC, leap-second handling, and a round-trip check that the date exists are applied; a mismatched weekday is ignored.
- **Cloud workflow listing**: pagination is by offset with no snapshot and an unstable sort, so each page re-reads the previous last row and any shift is reported as `offset_shifted`. A later page failure keeps earlier pages only for transient errors (network, 5xx).

## Consequences

Server-side changes to these endpoints need matching client changes; the reasons are recorded here instead of beside the schemas.
