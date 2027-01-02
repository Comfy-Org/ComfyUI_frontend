# ADR-ECS-entity-store-keying-and-lifecycle: Entity Store Keying and Lifecycle

Date: 2026-12-05

## Status

Accepted

## Context

Node shell, link, link presentation and widget value stores implement ADR-ECS-entity-component-system and ADR-ECS-IDENTITY-entity-id-collision-policy-and-recovery. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- Detaching a node that may return (undo of deletion) keeps its widget values and drops only ordering; a node whose graph goes away takes its values. `detachAllNodesFromStores` covers subgraph-definition removal; `LGraph.clear` detaches through `teardownOwnedGraphs`, which calls `detachNodeFromStores` with `discard-values` for each node of the graphs it owns.
- Link topology is partitioned by root and owning graph; the root's link-id map is the identity authority. At most one live link targets an input slot, so the target index answers connectivity in one lookup; floating links are not target-indexed. Slot keys are `${owningGraphId}:${nodeId}:${slot}` with target and origin keys branded separately.
- Link presentation stores only non-default entries, so its contents are exactly the serialisation set; the first writer owns an entry.
- `stripGraphPrefix` strips only genuine UUID segments, because node ids can contain colons for other reasons (remapped `insert_workflow` ids).
- `announceValue` announces a locally created widget's value, since registration alone does not reach the document. Widget order reconciliation never drops a tracked id.

## Consequences

Stores reject or reconcile collisions predictably and keep serialisation and identity consistent with the document.
