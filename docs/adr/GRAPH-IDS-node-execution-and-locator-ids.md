# ADR-GRAPH-IDS-node-execution-and-locator-ids: Node, execution and locator ids

Date: 2026-12-05

## Status

Accepted

## Context

Nodes are addressed by local ids, colon-joined execution ids, and
subgraph-UUID locator ids. Several invariants about these forms are not
visible from their types. These records were moved out of code comments when
the repository adopted a no-comments policy.

## Decision

### Root nodes are keyed by bare id

Locator and execution ids key root-graph nodes by their bare id.
`subgraphIdFromState` maps a root-owned node, or one whose root graph is not
yet known, to `null`.

### Colon-bearing root ids are kept whole

comfy-multi-player's `insert_workflow` remaps inserted node ids to derived
strings containing colons (`insert:<opId>:root:node:<id>`) that are not
subgraph scoping. A root-owned node has no ancestor path, so
`executionIdFromState` keeps its raw id whole through
`createLeafNodeExecutionId`; a node that belongs to a subgraph still goes
through the strict segment-splitting path.

### Workflow ids and prompt ids differ in type

Runtime node ids are branded strings. `serializeNodeId` narrows integer-like
ids back to numbers for the workflow JSON, while the API prompt keys nodes by
string. The two halves disagree on type by design.

### Detached nodes

LiteGraph clears `node.graph` before `onNodeRemoved` fires.
`getExecutionIdForNodeInGraph` takes the graph explicitly so ids can still be
resolved for a detached node.

### Ancestor activity for missing assets

Scanners check only each node's own mode. `isAncestorPathActive` is applied
afterwards so a muted or bypassed subgraph suppresses its interior entries
without every scanner carrying ancestor state. In
`missingResourceAbsorption`, promoted-source matching runs before the
host-identity gate, because an unlifted interior error never carries the host
id; and value equality is not enough when the error names an input, so a
same-valued sibling widget's blocking error stays red.

### `fixBadLinks` and live slots

Live `NodeInputSlot` and `NodeOutputSlot` mirrors are derived from the store
and need no repair; only serialized plain slots carry writable link fields.

Repair is best effort. When the data is ambiguous, for example two links
claiming one input, `fixBadLinks` can keep the wrong link. Workflow
validation runs it with `fix: true` on load when `Comfy.Validation.Workflows`
is on, so a repaired workflow should be checked by eye before it overwrites
the saved one.

### Group node type prefixes

Group node types use prefix `workflow` with separator `/` (v1) or `>` (v2,
since frontend v1.2.63).

## Consequences

Code that splits ids on `:` must first decide whether the node is root-owned.
Id helpers must not assume `node.graph` is set during removal.
