# ADR-CRDT-APPLIER-live-graph-applier-and-subgraph-host-reconcile: Live Graph Applier and Subgraph Host Reconcile

Date: 2026-12-05

## Status

Accepted

## Context

`LiveGraphApplier` and the subgraph follower apply document changes to the live LiteGraph graph. The document comes from comfy-multi-player (cmp), whose storage shapes differ from LiteGraph's. These rules were comments in the applier, subgraph follower, and insert-workflow tests. They were moved here when the repository adopted a no-comments policy.

## Decision

**Readers never throw and never reshape.** Subgraph-definition readers run inside the follower's frame reconcile, where one unreadable value would stall every node. `structuredClone` throws on Y types, and a doc host can place any Y type in a value slot. Readers must not call `Y.Doc.getMap`, because that creates the shared type as a side effect.

**Inserted ids carry colons.** cmp's `insert_workflow` remaps node ids to `insert:<opId>:<scope>:node:<id>`. Widget registration keys on the full id, so `stripGraphPrefix` must not cut the id at its last colon.

**Repeated widget names.** The frontend cannot hold two widgets under one name. The second occurrence is refused at registration and reported. Writes to that register apply in the document and are skipped on the canvas with a report, never sent to the kept widget. On initial configure the named key beats its positional alias, and a later alias-only frame does not overturn it.

**Provenance is synchronous.** Remote provenance covers only the synchronous graph operation. Callback work queued past it is a separate local edit.

**Subgraph hosts.** The definition, not the opaque array, owns the promoted surface. cmp's `applyPromotedHostWrite` deletes the empty `widgets` map and sets `__widgets_opaque` in one transaction. The follower treats that as an opaque promoted write. A longer opaque array is reported as drift and the current value is kept. A shorter one keeps the current value. A Y.Array edited in place is still re-read. A malformed opaque payload is skipped. Initial load registers host widgets under promoted names, never positional keys. cmp writes host slots only as `grow` claims them, so a missing declared slot keeps its live link and is not synthesized as `link: null`. A link retargeted onto an undeclared slot is removed live. Drift is reported once per session, not per frame. "Already live" means the same node type, so a retyped node, or a host retyped to another definition, is rebuilt.

## Consequences

Applier code must treat document contents as untrusted shapes. Subgraph host changes must keep promoted names as the identity.
