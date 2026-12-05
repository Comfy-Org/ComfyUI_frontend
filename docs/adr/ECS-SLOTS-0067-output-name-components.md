# ADR-ECS-SLOTS-0067: Output names are node components keyed by output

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
widget-component lifecycle (ADR-WIDGET-COMPONENTS-0058). The component is keyed
by graph, node, and output slot name, and persists in the node's
`properties.outputNames`. Two outputs on one node with the same slot name are
keyed like duplicate widget names (ADR-ECS-0008): the first keeps the slot name
and a repeat takes the first free `name#n`, without renaming the slot. Node attach, configure, removal, copy, and snapshot
restore therefore treat it the same way as widget components.

The component separates identity from display, as a widget's `name` and
`label` do. Its `name` is unique among outputs of the same type within one
graph; its `label` is the text the user typed. Naming an output with a name
another output of the same type holds rebinds the name, as renaming a KJNodes
Set node to an existing name does: the holder's hidden links without a label of
their own move to the newly named output, the holder loses the name, and both
happen in one undo step. Shift-dragging links from a named output to another
output carries the name with them: from the output slot every link and the name
move; from a nametag only the links under that tag move, and the name moves only
when the tag shows the output's name rather than links' own labels. Naming implicitly, by connecting from an unnamed
output, and attaching a copied node keep any existing holder; the new name
takes the first free `name#n`, the suffix widget identities use. Labels may
therefore repeat after a copy: badges and the picker show the label, and the
picker groups outputs that share a label, one entry per node.

A hidden link without a label of its own shows its output's label, read from the
component when the badge is drawn. Renaming or copying an output therefore
changes what its hidden links show without rewriting each link, and a label a
user sets on one link still overrides it.

## Alternatives considered

- Workflow `extra.outputNames` keyed by slot index did not follow copy and paste
  and broke when slots were reordered.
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
widget components, and its node adoption claims unique output names. Workflows
opened by a frontend without this component show such hidden links with their
type instead of the name. Subgraph boundaries are out of scope: names are unique only
within one graph and are not offered across subgraph inputs or outputs.
