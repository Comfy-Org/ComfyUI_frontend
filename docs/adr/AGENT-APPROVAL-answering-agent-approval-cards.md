# ADR-AGENT-APPROVAL-answering-agent-approval-cards: Answering Agent Approval Cards

Date: 2026-12-05

## Status

Accepted

## Context

Run-approval and consent cards (`agent_ask`) are answered through `answerAsk` and resolved by an `agent_ask_resolved` frame. The server commits the first answer and replays the stored selection for every later one. These rules were comments in `useAgentSession.test.ts`, `agentConversationStore.test.ts`, and `agentTranscript.test.ts`. They were moved here when the repository adopted a no-comments policy.

## Decision

**Two rules.** A click on a rendered card is never a no-op. Nothing that answers a card may leave it on screen with no way to release it. Both apply when the card is detached because its turn was aborted by a socket drop, settled by `agent_message_done`, or replaced by a newer `startTurn`.

**Ambiguous failures retire the card.** `asks.go` saves the answer and then wakes the turn, so a 500 may mean the answer already landed. Offering the card again invites a contradictory click that the server answers with the first selection. The card is retired, and the user is told the outcome is unknown, without the raw server text. When the server signals a retryable 5xx, the client re-sends the same selection. A failure that repeats on retry still retires the card, with a notice.

**Release paths.** With no surviving transport, the card retires on the HTTP response. With an attached turn, `commitAsk` arms a grace timer in case the resolution frame is lost. If the resolution names another selection (another tab won), the user is warned. A request that rejects after the ask resolved stays quiet.

**Answered state outlives the panel.** Cards live in the conversation store, so the record of an answer persists across remounts. A retired card is not rebuilt from a transcript that still lists the ask: the server reports an ask as pending until the answer is committed and broadcast. The turn itself stays adopted. Cleanup is keyed to the thread the answer was given on, not the thread on screen.

**Recovery restores lost asks.** A turn parked on an approval stays `streaming`, so recovery polls carry the unanswered ask. The ask is taken only from the open row, never from a closed row still carrying a spent one. An answer recorded through the 409 branch keeps a stale poll from drawing the card again. A frame the store could not route yet is not recorded as delivered. A row from a turn a later turn retired drops its approval card.

## Consequences

Approval UI state is never derived from transcripts alone. New answer paths must define how the card is released on success, failure, and lost resolution.
