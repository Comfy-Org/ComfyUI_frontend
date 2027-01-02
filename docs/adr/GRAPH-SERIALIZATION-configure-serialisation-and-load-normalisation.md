# ADR-GRAPH-SERIALIZATION-configure-serialisation-and-load-normalisation: Graph Configure, Serialisation, and Load Normalisation

Date: 2026-12-05

## Status

Accepted

## Context

`LGraph.configure`, `LGraph.add`, the serialisation helpers, and the link realignment and subgraph de-duplication passes depend on ordering and identity rules that are not visible from the code. Litegraph serialisation tests also recorded facts about the workflow format and its normalisation. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Configure and serialise invariants

#### Node creation order (`LGraph.configure`)

Nodes are added to the graph before they configure, otherwise `configure`
cannot create links. All nodes are created first and configured afterwards so
they can reach each other. When a node type is missing, configure creates a
placeholder `LGraphNode` that keeps the serialised data, so loading never
drops information.

#### Registration order (`LGraph.add`)

The ghost flag is set before the node registers so its stored state carries
it. Layout attachment and the version bump run after `onNodeAdded`, so hooks
that `onNodeAdded` defers run before those writes flush to Vue.

#### Serialisation shape (`toJSON`, `asSerialisable`, `LGraphNode.clone`)

`LGraph`, `LGraphCanvas` and `NodeSlot` define `toJSON` to avoid circular
references; the canvas must never be serialised in place of its graph.
`asSerialisable` returns a shallow copy meant for immediate serialisation or
`structuredClone`; callers must discard it. `LGraphNode.clone` deep-clones
`serialize()` output because it returns shared containers. `LGraph.config`
holds only serialisable values.

#### Link ids from payloads (`detachSerialisedLinks`)

Serialised link ids are removed from slots before configure, because the
destination graph's link map may hold unrelated links with the same ids.

#### Realigning links by name (`realignGroupWidgetChildLinks`, `realignInputLinkSlots`)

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

#### Subgraph definitions on load (`subgraphDeduplication.ts`)

Node, group and reroute ids are de-duplicated across subgraph definitions
because the widget, layout and reroute stores key them per root graph, and
`GraphCanvas.vue` keys node components by bare id. Definitions from older
frontends or external tools may number from scratch. Definitions are
configured leaves first so a `SubgraphNode` always finds its definition
populated; on cycles the original order is kept.

### Workflow load and save normalisation

#### Root `extra` key order is not stable

`_configureBase` deletes `extra.linkExtensions` on load, and `serialize` re-appends it after `extra.reroutes`. A save after a load can therefore differ from the input only in `extra` key order. Snapshots are compared structurally, not as bytes, and the save reaches a fixed point at the second save.

#### Reroute association lives in `extra.linkExtensions`

In schema 0.4 the reroute that a link passes through is not stored on the link. `serialize()` rebuilds it into `extra.linkExtensions`, which needs its own preservation checks.

#### Unregistered node types are not restored

`configure` keeps a node whose type is not registered as an errored placeholder that serialises its original data, so a round trip preserves it. Registering the type later does not upgrade the placeholder; the real node appears only when the workflow is loaded again.

#### Positional and named widget values

`widgets_values` and `widgets_values_named` are produced from a single read, so each named value matches a positional one. A named map holds one value per name, so when names repeat it keeps only the last widget's value and is not a lossless replacement for `widgets_values`. Diffing the two registers compares each widget instance individually, because collapsing positional values into a name-keyed map hides the value of an earlier same-named widget.

#### Duplicate link survivor rule

When two links contend for the same target slot, `normalizeConfiguredTopology` keeps one survivor and remaps every reference (`input.link`, `output.links`, subgraph boundary `linkIds`, reroute `linkIds`, `linkExtensions`) through `remapLinkReferences`. When the two links share an origin, `links[]` order decides the survivor, not the id that `input.link` names. When origins differ, the link referenced by `input.link` wins.

#### Nested subgraph definitions are flattened

Subgraph definitions nested in another definition's `definitions.subgraphs` are normalised and surfaced in the flat top-level list, and the nested list is cleared. Callers read only the flat list.

## Consequences

- Reordering `configure` or `add` steps can silently break link creation or
  extension hooks; tests must cover the order.
- Any new id-keyed store scoped per root graph needs the same de-duplication.
- Round-trip tests compare entity sets, not bytes.
- Workflows with duplicate links or nested definitions load to one canonical shape.
