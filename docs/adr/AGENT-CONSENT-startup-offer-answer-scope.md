# ADR-AGENT-CONSENT-startup-offer-answer-scope: Startup Offer Answer Scope

Date: 2026-12-05

## Status

Accepted

## Context

The agent panel shows a startup offer that the user can close or skip. This record was moved out of code comments when the repository adopted a no-comments policy.

## Decision

Closing the agent panel or choosing Skip on the consent card answers the startup offer for the account/workspace scope it happened in, so a held or late offer for that scope stays closed while another scope still gets its own. An answer given while the scope is resolving belongs to the next scope that resolves, not every later one. Dismissing the consent card without a decision is not an answer: the card is not shown again in that scope on the same page, but no introduction response is saved, so a later eligible launch can offer it again.

## Consequences

Users are not re-offered after closing the panel or choosing Skip, and account switches behave independently.
