# ADR-AGENT-TRANSCRIPT-restoring-persisted-agent-transcripts: Restoring Persisted Agent Transcripts

Date: 2026-12-05

## Status

Accepted

## Context

`agentTranscript.ts` rebuilds a conversation from persisted rows. Its rules about tool-call state and live turns were in code comments. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- **Attachments**: preview and media URLs are not rehydrated; `ref` resolves the file. `kind` comes from `attachment_refs` because library assets are attached under a content hash with no extension.
- **Tool-call state**: on a restored row, `pending`/`running` is clamped to `done` (no transport will settle it). Only the live row keeps `streaming`. A live row entry without a `tool_call_id` is dropped, because the later live frame is keyed by the real id and could never settle it.
- **Dedupe**: tool calls are deduped across all assistant rows of a turn, keeping the first position. A later terminal status replaces an earlier non-terminal one for the same call. An unknown status counts as terminal so the dedupe never overwrites it.
- **`settleLiveMessage`**: a row that will not get a transport has running tool calls clamped and open `runApproval` asks removed, so no enabled card posts to an inactive turn.
- **`liveTranscriptTurn`**: only the newest turn's newest assistant row can be live; an older `streaming` row is a stale write.

## Consequences

Transcript restore must never produce a part or card that nothing can settle.
