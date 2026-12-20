# ADR-CRDT-RECONCILE-projecting-the-follower-document-onto-the-live-graph: Projecting the Follower Document onto the Live Graph

Date: 2026-12-05

## Status

Accepted

## Context

`AgentCrdtProjection`, `DocChangeCollector`, `liveGraphApplier`, `LocalWidgetWrites`, and the rejected-op helpers apply document changes to LiteGraph. Their rules were in code comments. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- **Collection**: Y observers fire synchronously in `applyRemoteUpdate`, so each frame sees its own changes; changes stay collected until a graph exists.
- **Local write holds**: a frame's value for a register with an in-flight local write is held until the document shows the local value or the write settles; only the latest local value per register counts. Interior (`path`) writes are not tracked. A dropped own-echo frame settles holds against the document.
- **Rejected batches**: only the registers the rejected ops claimed are restored from the document; nodes the document lacks are removed with their links. A rejected batch can have an applied prefix (schema §4), shown as `partial`. Widget-write rejection copy requires both a widget code and a widget-write op, since some codes also apply to `add_node`.
- **Lineage reset**: the new lineage's first frame replaces the graph; nothing is cleared before it arrives.
- **Synced fields**: only title, mode, flags, properties and similar; slots follow links and layout stays local. `flags.ghost` is never document state.
- **Validation**: node shapes `configure` maps over unchecked are validated; empty combo option lists are allowed (the loader accepts them); slot link refs are not validated because they are discarded.
- **Widgets**: values are stored by name and projected to the positional order `configure` expects. Named entries beat overflow aliases, judged against the whole document map. Apply order is live widgets, then aliases, then unmounted names, retried each round.
- **Sizing**: sizes are floored at `computeSize()` to match every human path, or undo records a phantom edit. Pending bounds are measured without writing the collapsed-width cache.
- **Subgraph definitions**: document root ids are passed to id dedupe before definitions register. `namedValuesRestore` is set only around definition configure. `__proto__` keys are filtered. Shared types are read via `toJSON()` because `structuredClone` throws on them and one throw would stall the whole reconcile. Order registers keep first occurrences, like LiteGraph. `promotedNames` is `undefined` (no definition) vs `null` (unreadable, fail closed).
- **Telemetry**: only the actor kind is reported; the rest of the actor string identifies a user. Constructor-fallback shells are tracked separately from nodes with errors.
- **Debug snapshot**: read through the package's read-only snapshot API so reporting never creates roots or writable handles.

## Consequences

Applier changes must keep human paths and remote paths producing the same live state, or undo and change tracking diverge.
