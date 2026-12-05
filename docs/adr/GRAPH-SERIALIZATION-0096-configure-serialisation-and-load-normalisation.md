# ADR-GRAPH-SERIALIZATION-0096: Configure, Serialisation and Load Normalisation

Date: 2026-12-05

## Status

Accepted

## Context

`LGraph.configure`, `LGraph.add`, the serialisation helpers, and the link
realignment and subgraph de-duplication passes depend on ordering and identity
rules that are not visible from the code. The workflow format also carries
shapes written by older frontends, external tools and custom nodes that the
loader must accept. Where the serializer module lives is decided in
ADR-GRAPH-SERIALIZATION-0065; store keying and node id minting are in
ADR-GRAPH-MODEL-0095. The decisions below were recovered from code comments in
the comment purge.

## Decision

### Configure and add ordering

#### Node creation order (`LGraph.configure`)

Nodes are added to the graph before they configure, otherwise `configure`
cannot create links. All nodes are created first and configured afterwards so
they can reach each other.

#### Registration order (`LGraph.add`)

The ghost flag is set before the node registers so its stored state carries
it. Layout attachment and the version bump run after `onNodeAdded`, so hooks
that `onNodeAdded` defers run before those writes flush to Vue.

#### Store scope on reload

`configure` adopts the payload's graph id (`_configureBase`), while `clear`
only drops store entries keyed by the id the graph held before configure.
Anything the stores still hold for the incoming id would survive the reload
and be re-adopted instead of being read from the payload. `configure` must
therefore clear graph-scoped stores for the incoming id.

### Ids from payloads

#### Link ids are detached before configure (`detachSerialisedLinks`)

Serialised link ids are removed from slots before configure, because the
destination graph's link map may hold unrelated links with the same ids.

#### Remint then remap link endpoints (`remintLinkRemap.ts`)

When `configure` adds a payload node whose id collides with a live
registration, the registry rejects it and `attachNodeToStores` remints the
node (ADR-ECS-IDENTITY-0016, ADR-CRDT-MINT-0018). Links from the same payload
still name the node by its serialised id. Configure records requested → final
ids and repoints only payload links, never incumbent links, before nodes
configure their slots; otherwise those links would attach to the incumbent
(link theft) or dangle. The remap applies only to unambiguous remints: when
more than one payload node requests the same id, links stay on the first
claimant rather than being guessed onto a remint. When a duplicate link id is
rejected at registration, slot realignment follows the rejected alias through
to the registered link.

#### Colliding ids across subgraph definitions (`subgraphDeduplication.ts`)

Node, group and reroute ids are de-duplicated across subgraph definitions and
the root, because the widget, layout and reroute stores key them per root
graph and `GraphCanvas.vue` keys node components by bare id. Definitions from
older frontends or external tools may number from scratch. The stores never
merge colliding entities: the later registration is rejected and receives a
fresh id, and every reference is patched, so each scope still owns exactly one
of each entity. The root graph keeps the ids it declared; definitions move. A
host node's legacy `proxyWidgets` follow its own definition's remap.

Definitions are configured leaves first so a `SubgraphNode` always finds its
definition populated; on cycles the original order is kept.

### Realigning links by name (`realignGroupWidgetChildLinks`, `realignInputLinkSlots`)

Group widgets (dynamic combos) name child inputs `<group>.<key>` and rebuild
them when their value changes, handing each link to the new input of the same
name. A link on the wrong slot (the definition lays out the default option,
`target_slot` counts the serialised layout) would be dropped, and through a
subgraph boundary the promoted widget would demote. So links are realigned by
name before group values apply, with ordinary inputs in the same atomic batch.
Autogrow groups are excluded from that early pass, because they renumber their
slots during configure. Ownership comes from the `applyAutogrow` registry, not
from a dotted name, since any input name may contain a dot. Autogrow links are
realigned in configure's final pass.

### Serialisation shape

#### `toJSON`, `asSerialisable` and `clone`

`LGraph`, `LGraphCanvas` and `NodeSlot` define `toJSON` to avoid circular
references; the canvas must never be serialised in place of its graph.
`asSerialisable` returns a shallow copy meant for immediate serialisation or
`structuredClone`; callers must discard it. `LGraphNode.clone` deep-clones
`serialize()` output because it returns shared containers. `LGraph.config`
holds only serialisable values.

#### Root `extra` key order is not stable

`_configureBase` deletes `extra.linkExtensions` on load. The serializer's
`extra` writers run in the order ADR-GRAPH-SERIALIZATION-0065 fixes, but a
`reroutes` key that survived the load keeps its earlier position, so the
resulting key order puts `linkExtensions` after `reroutes`. A save after a load
can therefore differ from the input only in `extra` key order. Snapshots are
compared structurally, not as bytes, and the save reaches a fixed point at the
second save.

#### Reroute association lives in `extra.linkExtensions`

In schema 0.4 the reroute that a link passes through is not stored on the
link. `serialize()` rebuilds it into `extra.linkExtensions`, which needs its
own preservation checks.

### Load normalisation

#### Unregistered node types are kept as placeholders

When a node type is missing, `configure` creates a placeholder `LGraphNode`
that is marked errored and serialises its original data, so loading never
drops information and a round trip preserves it. Registering the type later
does not upgrade the placeholder; the real node appears only when the
workflow is loaded again.

#### Duplicate link survivor rule

When two links contend for the same target slot, `normalizeConfiguredTopology`
keeps one survivor and remaps every reference (`input.link`, `output.links`,
subgraph boundary `linkIds`, reroute `linkIds`, `linkExtensions`) through
`remapLinkReferences`. When the two links share an origin, `links[]` order
decides the survivor, not the id that `input.link` names. When origins differ,
the link referenced by `input.link` wins.

#### Nested subgraph definitions are flattened

Subgraph definitions nested in another definition's `definitions.subgraphs`
are normalised and surfaced in the flat top-level list, and the nested list is
cleared. Callers read only the flat list.

#### Loader schemas (`zSparseSubgraphDefinition`, `zLegacyLoadableNode`)

These validate only what `LGraph.createSubgraphs` and `LGraph.configure`
actually traverse: a document-minted subgraph definition may omit every other
field, and a loadable node needs only a type and an id.

### `widgets_values` forms

#### Accepted shapes

The workflow schema's `widgets_values` accepts the object form, which
VideoHelperSuite nodes use for dynamic widgets. It keeps `null` entries in both
forms, because `LGraphNode.serialize` writes `val ?? null` on ordinary saves.
Some custom nodes also replace `widgets_values` at runtime with an array-like
object (length and index access only); code must not call array methods on
`ISerialisedNode.widgets_values`.

#### Positional and named values

`widgets_values` and `widgets_values_named` are produced from a single read,
so each named value matches a positional one. A named map holds one value per
name, so when names repeat it keeps only the last widget's value and is not a
lossless replacement for `widgets_values`. Diffing the two compares each
widget instance individually, because collapsing positional values into a
name-keyed map hides the value of an earlier same-named widget.

## Consequences

- Reordering `configure` or `add` steps can silently break link creation or
  extension hooks; tests must cover the order.
- Merge and paste paths never silently attach links to the wrong node.
- Any new id-keyed store scoped per root graph needs the same de-duplication.
- Graph reloads are deterministic with respect to store state, provided the
  previous owner of the root id is cleared.
- Round-trip tests compare entity sets, not bytes.
- Workflows with duplicate links or nested definitions load to one canonical
  shape.
- Schema changes must keep the object, array-like and `null` forms of
  `widgets_values`.
