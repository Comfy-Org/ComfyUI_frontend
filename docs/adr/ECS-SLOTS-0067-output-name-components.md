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
by graph, node, and output name, and persists in the node's
`properties.outputNames`. Node attach, configure, removal, copy, and snapshot
restore therefore treat it the same way as widget components.

Within one graph, no two outputs of the same type share a name. Naming an output,
connecting from an unnamed output, and attaching a copied node each claim a name;
a name already held by another output of the same type receives the next numeric
suffix. Outputs of different types may share a name, and the picker groups them
under it.

A hidden link without a label of its own shows its output's name, read from the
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
- Allowing duplicate names of one type would make the picker ambiguous, unlike a
  single Set per name in KJNodes.

## Consequences

The widget-component lifecycle covers node-level slot components as well as
widget components, and its node adoption claims unique output names. Workflows
opened by a frontend without this component show such hidden links with their
type instead of the name. Subgraph boundaries are out of scope: names are unique only
within one graph and are not offered across subgraph inputs or outputs.
