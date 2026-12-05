# ADR-AGENT-CONSENT-0083: Startup Offer Answer Scope

Date: 2026-12-05

## Status

Accepted

## Context

The agent panel shows a startup offer that the user can close or skip. This record was moved out of code comments when the repository adopted a no-comments policy.

## Decision

A close or Skip answers the startup offer for the account/workspace scope it happened in, so a held or late offer for that scope stays closed while another scope still gets its own. An answer given while the scope is resolving belongs to the next scope that resolves, not every later one.

## Consequences

Users are not re-offered after dismissing, and account switches behave independently.
