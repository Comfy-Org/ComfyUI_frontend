# ADR-REGISTRY-0173: External Service Contracts

Date: 2026-12-05

## Status

Accepted

## Context

Several services talk to external APIs with specific conventions. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- The Comfy Registry client disables PHP-style array params in favour of repeated params. `inferPackFromNodeName` relies on the registry's ranking: preemption match, then `search_ranking`, then installs.
- `nodeHelpService` rejects HTML responses because SPA fallbacks return 200 HTML for missing docs.
- `userFileStore` normalises timestamps that can be milliseconds or ISO strings from Go's `time.Time`.

## Consequences

Changes to these clients must preserve these wire conventions.
