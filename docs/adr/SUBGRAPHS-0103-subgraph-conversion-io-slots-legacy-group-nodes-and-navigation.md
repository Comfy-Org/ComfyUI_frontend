# ADR-SUBGRAPHS-0103: Subgraph Conversion, IO Slots, Legacy Group Nodes, and Navigation

Date: 2026-12-05

## Status

Accepted

## Context

Converting a selection to a subgraph, unpacking one, the subgraph IO slots,
loading workflows that still contain legacy group nodes, and navigating between
subgraphs and workflows follow rules owned by the `subgraphs` domain, with one
rule for `subgraph-blueprints`. The rules live in `LGraph.ts`,
`unpackSubgraph.ts`, `SubgraphInput.ts`, `SubgraphOutput.ts`, the group-node
migration, `subgraphNavigationStore` and `subgraphStore`. These decisions were
recovered from code comments in the comment purge.

Widget promotion is recorded in ADR-SUBGRAPH-PROMOTION-0009 and
ADR-SUBGRAPH-PROMOTION-0027. Node id minting during unpacking is recorded in
ADR-GRAPH-MODEL-0095.

## Decision

### Conversion (`LGraph.convertToSubgraph`)

The original boundary links are removed before the new subgraph configures.
Its internal links reuse the boundary links' target slots, and the link store
registers ids first-wins, so the originals would otherwise reject them.

### Unpacking (`LGraph.unpackSubgraph`, `unpackSubgraph.ts`)

- Bounds are computed from serialised positions, because interior items are
  not displayed and have no initialised `boundingRect`.
- Groups and reroutes get fresh layout ids, because the shared definition may
  survive the unpack.
- New links are de-duplicated by origin and target slot, to avoid
  disconnect/reconnect cycles on widget inputs that shift slot indices.
- Serialised links are stripped before nodes configure, so callbacks cannot
  resolve subgraph link ids against unrelated links in the parent graph.

### IO slots (`SubgraphInput`, `SubgraphOutput`)

A subgraph input is two-sided: an input from the parent graph and an output
inside the subgraph, much like a reroute. A subgraph output is the mirror. A
subgraph output has at most one link.

### Legacy group nodes

Group nodes are deprecated and migration-only. No new group-node features are
built.

- Workflows that still contain them are converted to subgraphs on load: the
  legacy workflow synthesizes temporary group-node types, which are unpacked
  and repackaged as subgraphs.
- Some loss in that conversion is accepted, but widget values must stay paired
  with their originating inner node; the conversion never shifts values
  between widgets. Bugs that corrupt values are fixed; lossy but
  value-preserving differences are accepted.
- Combo specs in array form are widgets. A `forceInput` input is always a
  socket, matching `litegraphService`.
- Internal links are matched by real slot index, falling back to position for
  unnamed Reroute slots. Converted widgets are processed last, in index order.
  Each outer widget is consumed once, so same-named widgets stay paired with
  their node.
- A missing group type is reported once per instance.
- Group node types use the prefix `workflow` with separator `/` (v1) or `>`
  (v2, since frontend v1.2.63).

### Navigation and viewport (`subgraphNavigationStore`, `subgraphStore`)

- The workflow-switch flag resets via `setTimeout`, not `requestAnimationFrame`,
  so it also resets in background tabs. The outgoing viewport is captured in a
  sync-flush watcher. This stands until the viewport becomes document data as
  proposed in ADR-GRAPH-DOCUMENT-0026.
- A depth counter keeps overlapping async navigations from releasing
  suppression early, and blocks re-entrant `navigateToHash` during
  `router.replace`.
- A failed workflow-load intent is cleared and the live graph republished.
- Navigating to a locator in another workflow opens that workflow and re-reads
  `app.rootGraph`, because the root graph has been swapped.
- Blueprint workflows never unload, because they must stay loaded to be added
  to a graph.

## Consequences

- Conversion and unpacking depend on the link store's first-wins rule; a change
  to that rule needs these paths retested.
- Code handling subgraph IO must treat each IO slot as two-sided.
- Group-node support exists only to convert old workflows; extension code must
  not depend on group-node types surviving load.
- Navigation code must tolerate overlapping async navigations and a root graph
  swapped underneath it.
