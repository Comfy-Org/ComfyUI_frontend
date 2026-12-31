# ADR-NODE-OUTPUTS-subgraph-node-outputs-are-kept-per-instance: Subgraph Node Outputs Are Kept Per Instance

Date: 2026-11-17

## Status

Accepted

This decision supersedes the output ownership and lifetime rules in
[Named-slot live previews](NODE-PREVIEW-live-previews-derive-from-named-slot-sources.md).
Its preview derivation design remains unchanged.

## Context

Every instance of a subgraph definition shares one `Subgraph` object, and so
one `LGraphNode` per interior node. The backend still runs each instance on its
own path and reports results by execution ID: two hosts `5` and `6` of one
definition produce `executed` events for `5:10` and `6:10`.

`nodeOutputStore` keyed outputs and live preview URLs only by `NodeLocatorId`
(`<definition-uuid>:10`). Every write converted the execution ID to that
locator, so the last instance to run overwrote the others:

- an exposed preview on host `6` showed the image host `5` produced;
- an `executed` message with `merge: true` from one instance appended to
  another instance's images;
- when one instance's interior node started, the frontend revoked the live
  preview of every instance.

The by-execution-ID getters and the tests that covered them hid this: the
getters converted to the locator first, and the tests mocked that conversion
as the identity function.

A root node's execution ID equals its locator, so root nodes and root-level
subgraph hosts were already per instance. Only nodes inside subgraphs
collapsed.

## Decision

### Two layers

`nodeOutputStore` keeps outputs and live preview URLs as one
`NodeOutputLayers` pair each. The `shared` layer is keyed by locator. The
`instances` layer holds entries for nodes inside subgraphs, grouped by locator
and keyed by execution ID. The store's `nodeOutputs` and `nodePreviewImages`
are shallow read-only views of the `shared` layers; the `instances` layers stay
internal.

An execution ID is per instance when it **resolves** into a subgraph.
Counting colons is not enough: `insert_workflow` node IDs contain colons and
still sit at the root.

### Writes

- **From execution** (`executed`, `b_preview_with_metadata`, queue history
  load, change-tracker restore): write the locator entry as before, and for
  nodes inside subgraphs also the instance entry. `merge` and input-preview
  preservation apply to that instance's previous value. When the write
  replaces the locator entry's uploaded input preview, the store retains that
  upload separately from execution results. Copies that have not run keep
  showing the upload, including copies created after the execution.
- **An `executed` message without output** writes nothing, except that it
  clears the text preview of `PreviewAny` and `SaveText`. The store and the
  change tracker's `executed` listener share this rule (`executedWrite`) and
  both resolve `display_node` before `node`.
- **From the node itself** (upload widget, mask editor, clipspace, widget
  select, GLSL and webcam previews): write the locator entry and clear that
  locator's instance entries. Interior widget values belong to the definition,
  so such a write applies to every instance.
- **Revoking** a live preview by execution ID affects only that instance. The
  release is delayed, and it releases only the frame that was current when it
  was scheduled: a newer frame for the same key, from another instance or from
  a workflow restored in the meantime, survives it.

### Reads

Reading by execution ID:

- a root ID reads the locator entry;
- an interior ID reads the locator entry while the locator has no instance
  group, and its own instance entry once the group exists. An instance with no
  entry in an existing group shows the retained uploaded input preview
  if one exists, since that belongs to the definition, and otherwise nothing;
  it never shows a sibling's result.

The group's lifetime carries the rule. A write from execution creates the
group. A write from the node itself, or removing the node's outputs, deletes
it. Pruning a removed host, or releasing an instance's live frame, removes
only that entry and keeps the group, even when it is left empty, so the
remaining hosts show nothing rather than the removed host's result.

Readers that hold only a node object, such as `getNodeOutputs(node)`, the
canvas's own node previews, and extensions, keep reading the locator entry,
which is the last writer for interior nodes. A subgraph node's activity
preview, on the canvas and in Vue nodes, reads the instance entries under its
own execution path.

### Lifecycle

- Removing any node from any graph, on screen or not, prunes the instance
  entries whose execution path no longer resolves and releases their blob URLs.
  Removing a subgraph node drops its instances; removing an interior node drops
  that node's entries in every instance. The store listens for the `remove_node` graph intent. `LGraph.remove`
  emits it for every graph after the node has left the graph, so the pruning
  does not depend on a renderer.
- Removing a node's outputs, unpacking a subgraph, resetting, and stashing or
  restoring previews on a workflow switch cover both layers. Adding live
  previews to a stash, and restoring it, decide per locator: a locator written
  from the node itself while the workflow was off the canvas keeps that write,
  and its stashed instance frames are released. A restore then prunes
  instances that no longer resolve, as a removal does.
- `snapshotOutputs` returns the two layers as separate fields, `shared` and
  `instances`, plus retained uploads in `inputPreviews` when present. The change
  tracker's `executed` listener writes later runs with the same rule as the
  store, so `restoreOutputs` copies the fields
  back without resolving keys or depending on their order. A locator and an
  execution ID can be the same string when a root node's ID equals a
  definition UUID, so the two never share a map.

### Extension compatibility

`app.nodeOutputs`, `app.nodePreviewImages`, the `onNodeOutputsUpdated` payload,
`node.onExecuted`, and the node's canvas fields keep their keys and meaning.
The `instances` layers are not reachable from extensions.

Every store write echoes back through the `app.nodeOutputs` mutation view, so
the legacy write path cannot tell an extension write from the store's own.
Setting a key therefore updates only the locator entry. Deleting a key, or
replacing `app.nodeOutputs`, also deletes the instance groups of the locators
it removes.

## Relation to widget components

[Widget components](WIDGET-COMPONENTS-shared-component-lifecycle-and-persistence.md) are durable data owned by a widget. On node removal,
`clearNodeOwnedStoreState` copies them into the node's detached metadata and
then clears the live copies, so undo and paste restore them.

Per-instance outputs are execution state, not widget components, and are not
registered with the component system. Removal follows the same order: the node
detaches, then its per-instance entries are cleared. Nothing is copied into
metadata. A host restored by undo or paste has not run, so it shows nothing
until it runs.

The clearing runs from the `remove_node` intent rather than from
`clearNodeOwnedStoreState`. That function runs before the node leaves its
graph, and `LGraph` imports it, so importing `nodeOutputStore` there creates an
import cycle through the workflow store.

## Relation to the frontend document model

[The frontend document model](GRAPH-DOCUMENT-frontend-document-model.md) keys runtime state by document session uid,
`${uid}:${locator}`. The uid answers which document; this decision answers
which instance within a document. They compose: when the uid lands, both layers
move under it, giving `${uid}:${locator}` and `${uid}:${executionId}`.

## Alternatives considered

- **Execution-keyed only, locator derived.** Writes from the node itself have
  no execution ID, so this still needs a definition-level bucket, plus a
  derived `app.nodeOutputs` that the mutation view would write back into.
- **One map with both key kinds.** Every iterating reader, including
  extensions walking `app.nodeOutputs`, would have to skip execution keys.
- **A transient per-run overlay.** It would lose per-instance results on
  workflow switch and on history load.

## Consequences

- Exposed previews on subgraph nodes, both final outputs and live frames, show
  their own instance's results.
- One extra reference per interior output and one extra retain per interior
  live preview URL.
- Interior nodes viewed from inside a subgraph still show the last writer
  until the frontend knows which instance was opened.

## Open questions

1. **Instance context when entering a subgraph.** Showing interior nodes per
   instance needs the host the user entered from.
   `subgraphNavigationStore.currentHost` (#23291) now names it, but the store
   does not read it yet. What to show when a subgraph is entered without a host
   (URL hash, reload) is undecided.
2. **Promoted per-host values on interior input previews**, such as a
   promoted `LoadImage.image`. The upload preview is written per node, so the
   interior preview shows one host's file. Undecided.
3. **Extension state set in `onExecuted`** (text previews, Load3D, audio)
   lives on the shared node object and shows the last instance that ran.
   Passing instance identity to extensions is undecided.
