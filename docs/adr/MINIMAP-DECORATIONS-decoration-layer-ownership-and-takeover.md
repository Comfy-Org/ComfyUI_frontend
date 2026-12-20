# ADR-MINIMAP-DECORATIONS-decoration-layer-ownership-and-takeover: Decoration Layer Ownership and Takeover

Date: 2026-12-05

## Status

Accepted

## Context

Features decorate nodes on the minimap through registered layers. These
records were moved out of code comments when the repository adopted a
no-comments policy. See ADR-MINIMAP-LIFETIME-scope-owned-pull-rendering for rendering lifetime.

## Decision

### Ownership

Producers own which nodes are decorated and when their layer is disposed. The
minimap alone owns projection, palette, paint order and animation scheduling.

### Duplicate ids

Registering an id that is already held is reported as a producer bug, but the
newest registrant takes the id over. Handing it a no-op layer instead left the
surviving producer unable to paint for the rest of the session. The outgoing
layer is marked disposed, so its own `dispose()` returns early instead of
deleting the replacement, and its `replace()` calls stop mutating anything.

## Consequences

- A leaked registration cannot block a newer producer.
