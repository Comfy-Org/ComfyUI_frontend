# ADR-MODULES-ACCESSORS-litegraph-app-layer-seams: Litegraph App-Layer Seams

Date: 2026-12-05

## Status

Accepted

## Context

Litegraph must not import the app layer (Vue, Pinia stores, pricing, DOM
widgets) and must avoid re-entering its own barrel during initialisation. The
seams that enforce this were explained in code comments in
`litegraphInstance.ts`, `nodeBadgeDraw.ts`, `nodeEmphasis.ts` and
`SubgraphNode.ts`. They were moved here when the repository adopted a
no-comments policy. ADR-MODULES-ACCESSORS-late-bound-accessors-break-import-cycles is the parent decision.

## Decision

### Late-bound singleton (`litegraphInstance.ts`)

The module imports `LiteGraphGlobal` as a type only. Modules in the widget
initialisation chain (such as `draw.ts`, reached from `BaseWidget`) read
constants through `litegraph()` instead of the barrel, which would re-enter it
and evaluate `LegacyWidget extends BaseWidget` before `BaseWidget` exists. The
barrel constructs the singleton and registers it.

### Registered providers (`registerBadgeRowsProvider`, `registerNodeEmphasisQuery`, `SubgraphNode.createPromotedHostWidget`)

Badge rows, node emphasis and promoted DOM host widgets are supplied by the
app through registration or overridable hooks. Litegraph keeps a default that
works without the app, so it never imports the store, pricing or DOM code.

## Consequences

- New app-dependent behaviour in litegraph needs a registered seam.
- Widget-chain modules must not import the barrel.
