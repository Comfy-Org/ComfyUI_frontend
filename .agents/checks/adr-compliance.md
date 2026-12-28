---
name: adr-compliance
description: Checks code changes against Architecture Decision Records, with emphasis on ECS (ADR-ECS-entity-component-system) and command-pattern (ADR-CRDT-LAYOUT-crdt-layout-intent-and-local-measurement) compliance
severity-default: medium
tools: [Read, Grep, glob]
---

Check that code changes are consistent with the project's Architecture Decision Records in `docs/adr/`.

## Priority 1: ECS and Command-Pattern Compliance (ADR-ECS-entity-component-system + ADR-CRDT-LAYOUT-crdt-layout-intent-and-local-measurement)

These are the primary architectural guardrails. Every entity/litegraph change must be checked against them.

### Command Pattern (ADR-CRDT-LAYOUT-crdt-layout-intent-and-local-measurement)

Durable entity-geometry mutations MUST flow through explicit, serializable `LayoutOperation` objects rather than direct property access. This requirement covers persistent node, group, and reroute geometry. It does not make commands mandatory for every entity mutation: non-layout stores currently expose direct actions, and graph operations still coordinate imperative class callbacks.

Flag:

- **Direct durable spatial mutation** — `node.pos = ...`, `node.size = ...`, `group.pos = ...` outside of `layoutStore` operations.
- **Bypassing layout operations** — New APIs that mutate persistent node, group, or reroute geometry without applying a `LayoutOperation`.
- **Auto-incrementing IDs in new entity code** — New entity creation using auto-increment counters without acknowledging the CRDT collision problem. Concurrent environments need globally unique, stable identifiers.

### ECS Architecture (ADR-ECS-entity-component-system)

The graph domain model is migrating to ECS. New code must not make the migration harder.

Flag:

- **God-object growth** — New methods/properties added to `LGraphNode`, `LGraphCanvas`, `LGraph`, or `Subgraph`. Extract to systems, stores, or composables instead.
- **Mixed data and behavior** — New component-like data structures that contain methods or back-references to parent entities. ECS components are plain data objects.
- **New circular entity dependencies** — New circular imports between `LGraph` ↔ `Subgraph`, `LGraphNode` ↔ `LGraphCanvas`, or similar entity classes.
- **Direct `graph._version++`** — Mutating the private version counter directly instead of through a public API. Extensions already depend on this side-channel; it must become a proper API.

### Dedicated Stores and Data/Behavior Separation

Entity data lives in dedicated Pinia stores keyed by each concern's established ID type, not on entity instances (see the root `AGENTS.md`).

Flag:

- **New instance method/property patterns** — Adding `node.someProperty` or `node.someMethod()` for data that belongs in a dedicated store (e.g. widget values → `widgetValueStore` keyed by `WidgetId`).
- **OOP inheritance for entity modeling** — Extending entity classes with new subclasses instead of composing behavior through components and systems.
- **Duplicated authority** — Storing the same entity state in both a class property and a store, or across two stores, so ownership becomes ambiguous. Each piece of state should have one owning store.

### Extension Ecosystem Impact

Entity API changes affect 40+ custom node repos. Changes to these patterns require an extension migration path.

Flag when changed without migration guidance:

- `onConnectionsChange`, `onRemoved`, `onAdded`, `onConfigure` callbacks
- `onConnectInput` / `onConnectOutput` validation hooks
- `onWidgetChanged` handlers
- `node.widgets.find(w => w.name === ...)` patterns
- `node.serialize` overrides
- `graph._version++` direct mutation
- `getNodeById` usage patterns

## Priority 2: General ADR Compliance

For all other ADRs, iterate through each file in `docs/adr/` and extract the core lesson. Ensure changed code does not contradict accepted ADRs. Flag contradictions with proposed ADRs as directional guidance.

### How to Apply

1. List `docs/adr/` to get the full set of ADRs
2. For each ADR, read the Decision and Consequences sections
3. Check the diff against each ADR's constraints
4. Only flag ACTUAL violations in changed code, not pre-existing patterns

Skip ADRs whose status is `Rejected`, `Deprecated`, or `Superseded` unless the diff revisits their decision.

## How to Check

1. Identify changed files in the entity/litegraph layer: `packages/litegraph/`, `packages/graph-state/`, `src/platform/`, `src/renderer/core/layout/`, `src/systems/`, entity-related stores
2. For Priority 1 patterns, use targeted searches:

   ```
   # Direct position mutation
   Grep: pattern="\.pos\s*=" path="packages"
   Grep: pattern="\.size\s*=" path="packages"
   Grep: pattern="\.pos\s*=" path="src"
   Grep: pattern="\.size\s*=" path="src"

   # God object growth (new methods)
   Grep: pattern="(class LGraphNode|class LGraphCanvas|class LGraph\b)" path="packages/litegraph"

   # Version mutation
   Grep: pattern="_version\+\+" path="packages/litegraph"

   # Extension callback changes
   Grep: pattern="on(ConnectionsChange|Removed|Added|Configure|ConnectInput|ConnectOutput|WidgetChanged)" path="packages/litegraph"
   ```

3. For Priority 2, read `docs/adr/` files and check for contradictions

## Severity Guidelines

| Issue                                                    | Severity |
| -------------------------------------------------------- | -------- |
| Imperative mutation API without command-pattern wrapper  | high     |
| New god-object method on LGraphNode/LGraphCanvas/LGraph  | high     |
| Breaking extension callback without migration path       | high     |
| New circular entity dependency                           | high     |
| Direct spatial mutation bypassing command pattern        | medium   |
| Mixed data/behavior in component-like structures         | medium   |
| New OOP inheritance pattern for entities                 | medium   |
| Contradicts accepted ADR direction                       | medium   |
| Contradicts proposed ADR direction without justification | low      |

## Rules

- Only flag ACTUAL violations in changed code, not pre-existing patterns
- If the PR description explicitly acknowledges an ADR tradeoff, lower severity. A code comment never counts as an acknowledgement
- Proposed ADRs carry less weight than accepted ones — flag as directional guidance
- Reference the specific ADR identifier (for example `ADR-ECS-entity-component-system`) in every finding
