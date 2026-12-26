# ADR-SUBGRAPHS-legacy-group-nodes-convert-to-subgraphs-on-load: Legacy group nodes convert to subgraphs on load

Date: 2026-12-05

## Status

Accepted

## Decision

Group nodes predate subgraphs and are deprecated. Workflows that still contain them are converted to subgraphs on load: the group-node migration (`extensions/core/groupNode.ts`) synthesizes temporary group-node types, unpacks them, and repackages the contents as subgraphs. A group whose member type is not registered is never registered itself, so its instances load as missing-node placeholders and the group type is reported (`registerFromWorkflow`). A group node whose member type cannot be created in the graph stays a group node and the member type is reported (`convertLoadedGroupNodes`). Any other failure is best effort: cleanup tries to remove the expanded members, and the group node may be lost. Group-node support exists only for this conversion, and no new group-node features are built.

Some loss in the conversion is accepted. The one thing it may never do is shift values between widgets: every widget value must stay paired with its originating inner node. Bugs that corrupt values are fixed; lossy but value-preserving differences are accepted.

## Considered Options

- Keep group nodes as a maintained runtime feature next to subgraphs. Rejected: two overlapping grouping models for one concept.
- Refuse to load workflows with group nodes. Rejected: breaks existing user workflows.

## Consequences

Extension code must not depend on group-node types surviving load, nor on every loaded group node having become a subgraph.
