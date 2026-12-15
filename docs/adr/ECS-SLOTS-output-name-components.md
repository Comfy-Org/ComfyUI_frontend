# ADR-ECS-SLOTS-output-name-components: Output names are node components keyed by output

Date: 2026-12-04

## Status

Proposed

## Context

Named hidden links let an input connect to an output by a user-chosen name,
reaching parity with KJNodes' SetNode/GetNode without adding a node pair. A name
must exist before the output has any links, survive save and load, follow the
node when it is copied, and identify one output the way a KJNodes Set name
identifies one Set node.

## Decision

Store an output's name as a component in a dedicated store built on the shared
widget-component lifecycle (ADR-WIDGET-COMPONENTS-shared-component-lifecycle-and-persistence). The component is keyed
by graph, node, and output slot name, and persists in the node's
`properties.outputNames`. Two outputs on one node with the same slot name are
keyed like duplicate widget names (ADR-ECS-entity-component-system): the first keeps the slot name
and a repeat takes the first free `name#n`, without renaming the slot. An output
without a slot name is keyed by `#` and its type, made unique the same
way, so adding an output of another type before it leaves its key alone. When outputs move, their
names are read under the old keys and written under the new ones. Node attach, configure, removal, copy, and snapshot
restore treat it the same way as widget components.

The store holds storage and keying only. The rules for names, rebinding, and
connecting live in `src/core/graph/namedOutputs`, beside
`transferLinkPresentation`. Both renderers and the slot action bar build a
slot's link section from one options builder in `src/composables/graph`; the
classic canvas reads it through a slot menu source the app registers on the
canvas, so litegraph imports no app code for it.

The component separates identity from display, as a widget's `name` and
`label` do. Its `name` is unique among outputs of the same type within one
graph; its `label` is the text the user typed. Naming an output with a name
another output of the same type holds rebinds the name, as renaming a KJNodes
Set node to an existing name does: the holder's hidden links without a label of
their own move to the newly named output when a normal link could connect them,
the rest are disconnected as Remove Name disconnects them, the holder loses the
name, and all of it happens in one undo step.

Shift-dragging links from an output to another output moves them; dragging a
nametag moves only the links under that tag. A moved link without a label of its
own carries the output's name once no link left on the old output shows it, so
the name stays with the links that stayed when a drop connects only some.

Naming implicitly, by connecting from an unnamed output, and a node entering the
graph through paste, load, or subgraph unpacking keep any existing holder; the
incoming name takes the first free `label#n`, the suffix widget identities use,
and no existing link changes. Labels may therefore repeat after a copy: badges
and the picker show the label, and the picker groups outputs that share a label,
one entry per output.

A hidden link without a label of its own shows its output's label, read from the
component when the badge is drawn. Renaming or copying an output therefore
changes what its hidden links show without rewriting each link, and a label a
user sets on one link still overrides it.

A workflow records `extra.outputNamesVersion` once any of its outputs is named.
Loading a workflow without it names each labelled hidden link's origin output
after the link's label, so links labelled before this component load as getters,
and a name the user later removes does not return on the next load. Workflows
that never name an output serialize as before.

Converting a setter into a subgraph follows its links: the subgraph node's
output that takes over a labelled hidden link also takes the label as a name, so
getters outside stay bound. A name never resolves from inside a subgraph to its
parent graph, or the reverse; that is intentionally unsupported.

Reroute and PrimitiveNode nodes never take part: they are not named, offered in
pickers, given or sent getters, or converted. Both change their output's type
in place as their connections change, which would break per-type uniqueness,
and getters dropped on them would lose their name.

### Resolution rules

Each rule follows from two principles: a name stays with its output wherever
that output's links go, and no two outputs of one type hold the same name.

| Change                                                    | Result                                                                                                                                                                       |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Slot label renamed (Rename Slot, subgraph IO rename)      | Nothing moves; names are not keyed by label.                                                                                                                                 |
| Slot `name` changed by a node-def update or an extension  | Names stored under the old slot name no longer resolve, like widget components; their getters keep their links, outlined.                                                    |
| An output is removed                                      | Its names and links are dropped; later outputs keep theirs, re-keyed when a repeated or empty slot name shifts.                                                              |
| Subgraph outputs are reordered                            | Each host output keeps its names.                                                                                                                                            |
| Missing-node replacement                                  | Names follow `output_mapping` like links; unmapped outputs drop them; the new node then claims its names.                                                                    |
| An output changes type (matchtype)                        | Links the new type rejects disconnect; an unnamed output's names follow its new type key; a name the new type already holds takes the next `#n` identity, keeping its label. |
| A node enters by paste, load, or unpacking                | A name another output of that type holds takes the next `#n` identity; existing links do not change.                                                                         |
| A getter is shift-dropped onto a Reroute or PrimitiveNode | The drop is refused and the getter stays on its setter.                                                                                                                      |
| A name crosses a subgraph boundary                        | Never; names resolve only within one graph.                                                                                                                                  |

## Alternatives considered

- Moving names on Reroute and PrimitiveNode slot renames and re-claiming them on
  a type change made those nodes' code aware of this feature for little gain;
  native reroutes and direct links cover the same layouts.
- Workflow `extra.outputNames` keyed by slot index did not follow copy and
  paste.
- Keying every output by `#` and slot index kept names through slot `name`
  changes, but gave intentionally named outputs opaque keys, unlike the
  name-keyed identity widgets use.
- Keying unnamed outputs by `#` and slot index moved their names to another
  output whenever an output was inserted before them.
- Storing the name on each consuming input duplicated it per link and could not
  name an output before it had links.
- Copying the name into each hidden link's label left labels stale after a
  rename while the link was shown, and after paste suffixed the output.
- Allowing duplicate names of one type would leave no single identity per name,
  unlike a single Set per name in KJNodes.
- Showing the suffixed name (`model#1`) exposed the identity key to users, which
  widgets avoid by displaying their label.
- A `_n` suffix (`nextUniqueName`) differed from the `#n` suffix every other
  name-keyed identity uses.
- Suffixing an explicitly typed duplicate name left the user no way to move a
  name, and its consumers, to a new source; rebinding matches Set/Get.

## Consequences

The widget-component lifecycle covers node-level slot components as well as
widget components. Node attach and configure, not the shared lifecycle, claim unique output
names, so ADR-WIDGET-COMPONENTS-shared-component-lifecycle-and-persistence's lifecycle stays free of feature rules.
Code that removes or reorders outputs without `removeOutput` or the subgraph
reorder leaves names on the old indices, as it would leave links. Workflows
opened by a frontend without this component show such hidden links with their
type instead of the name. Names are unique only within one graph and are not offered across subgraph
inputs or outputs.
