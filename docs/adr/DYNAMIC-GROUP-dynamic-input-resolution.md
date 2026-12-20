# ADR-DYNAMIC-GROUP-dynamic-input-resolution: Dynamic Input Resolution

Date: 2026-12-05

## Status

Accepted

## Context

Autogrow groups and DynamicCombo options create inputs at runtime. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- `liveAutogrowGroupOf` uses the node's own `comfyDynamic.autogrow` registration, confirmed with `resolveAutogrowOrdinal`, not name shape, which has false positives and negatives.
- `revealDynamicInputSlot` verifies the socket exists after selecting options, because search reports types reachable only through nested combos, and rolls back any selection on failure.

## Consequences

Link-release and search can offer dynamic sockets without leaving nodes half-changed.
