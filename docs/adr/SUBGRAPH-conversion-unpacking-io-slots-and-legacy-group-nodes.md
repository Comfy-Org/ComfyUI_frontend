# ADR-SUBGRAPH-conversion-unpacking-io-slots-and-legacy-group-nodes: Subgraph Conversion, Unpacking, IO Slots, and Legacy Group Nodes

Date: 2026-12-05

## Status

Accepted

## Context

Converting selections to subgraphs, unpacking them, the subgraph IO slots and widget promotion follow rules that lived in code comments in `LGraph.ts`, `unpackSubgraph.ts`, `SubgraphInput.ts`, `SubgraphOutput.ts`, `SubgraphNode.ts` and `LGraphCanvas.ts`. Group nodes predate subgraphs, and the policy for workflows that still contain them was recorded in `groupNode.spec.ts`. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Conversion, unpacking and IO slot invariants

#### Conversion (`LGraph.convertToSubgraph`)

The original boundary links are removed before the new subgraph configures.
Its internal links reuse the boundary links' target slots, and the link
store's first-wins registration would otherwise reject them in favour of the
originals. The new node is centred with a correction for the title height,
which is part of the bounding box but not of `pos`/`size`.

#### Unpacking (`LGraph.unpackSubgraph`, `unpackSubgraph.ts`)

Bounds are computed from serialised positions because interior items are not
displayed and have no initialised `boundingRect`; the title height is excluded.
Groups and reroutes get fresh layout ids because the shared definition may
survive. New links are de-duplicated by origin and target slot to avoid
disconnect/reconnect cycles on widget inputs that shift slot indices.
Serialised links are stripped before nodes configure so callbacks cannot
resolve subgraph link ids against unrelated links in the parent graph.

#### IO slots (`SubgraphInput`, `SubgraphOutput`)

A subgraph input is both an input (from the parent graph) and an output
(inside the subgraph), much like a reroute; outputs are the mirror. For an
input, the `x` of `arrange` is the right edge of the input node. A subgraph
output has at most one link. When connecting from a subgraph node's empty
slot, the empty slot object is used as is, because it is not in the node's
slot list.

#### Promotion (`SubgraphNode`)

Nested promotion resolves the deepest interior widget so an input fed by
another promoted input still receives widget state and a `widgetId`. Widget
registration is deferred while the node id is unassigned, because every
not-yet-added `SubgraphNode` (for example a discarded clipboard clone) shares
that id and a later instance would inherit its value. `onAdded` performs the
registration once a real id exists (see ADR-SUBGRAPH-PROMOTION-defer-promoted-widget-registration-to-onadded).

### Legacy group nodes convert to subgraphs on load

Group nodes are deprecated. Workflows that still contain them are converted to
subgraphs on load, and some loss in that conversion is accepted. Widget values
must still pair with their originating inner node, so the conversion never
shifts values between widgets.

## Consequences

- Conversion and unpacking depend on the link store's first-wins rule; a
  change to that rule needs these paths retested.
- Code handling subgraph IO must treat each IO slot as two-sided.
- No new group-node features are built. Conversion bugs that corrupt values are fixed; lossy but value-preserving differences are accepted.
