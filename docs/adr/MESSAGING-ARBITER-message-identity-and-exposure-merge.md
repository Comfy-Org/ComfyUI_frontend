# ADR-MESSAGING-ARBITER-message-identity-and-exposure-merge: Message Identity and Exposure Merge

Date: 2026-12-05

## Status

Accepted

## Context

Pushed messages are decided by a pure arbiter and shown through one slot
shared across tabs (see ADR-MESSAGING-ARBITER-one-pure-decision-for-pushed-messages and ADR-MESSAGING-ARBITER-one-pushed-slot-across-tabs-and-attempt-events). These records
were moved out of code comments when the repository adopted a no-comments
policy.

## Decision

- A message id is stable; a text edit keeps the id and bumps `version`.
- At sign-in, install exposure merges into account exposure with the stricter
  value winning: done stays done, showings never decrease, the later snooze
  holds.
- Where Web Locks are unavailable, a tab-local lock holds the slot for that
  tab only.

## Consequences

- Editing a message does not re-show it as new.
- Signing in never resurrects a dismissed message.
