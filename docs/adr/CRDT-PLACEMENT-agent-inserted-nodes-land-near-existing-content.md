# ADR-CRDT-PLACEMENT-agent-inserted-nodes-land-near-existing-content: Agent-Inserted Nodes Land Near Existing Content

Date: 2026-09-19

## Status

Accepted

## Amendments

Amended 2026-09-24 by
[FE-2504](https://linear.app/comfyorg/issue/FE-2504/agentcrdt-remove-store-first-remote-apply-and-every-reconciliation):
the trigger, offset, and pure decision function are unchanged; the seam moved
from `graphMutations`' prepare/commit batch and its `SemanticPlacementPort` to
`LiveGraphApplier.placeBatch`, which runs after each frame's nodes are created
on the live graph.

Amended 2026-10-21 by
[PM-2232](https://linear.app/comfyorg/issue/PM-2232/workflow-inserted-into-an-existing-tab-lands-on-top-of-the-existing):
in a live frame written by an agent turn, a batch with a node that lands on an
existing node now also moves, by the same offset, whatever the viewport shows.
See "Trigger".

Amended 2026-12-05: a colliding batch moves to the nearest clear area instead
of beside the existing hull. The lost rule is unchanged. See "Offset".

Amended 2026-12-10 by [PM-965](https://linear.app/comfyorg/issue/PM-965): after
the batch offset, a live agent turn also separates new nodes of the same batch
that overlap each other, whether or not the batch links to an existing node and
whether or not the canvas was empty. See "Separation inside a batch".

## Context

The in-app agent inserts nodes through the CRDT follower: the server emits
`add_node` operations whose `pos` values are computed remotely — for a
workflow template, from the template's own baked-in absolute layout. The
follower creates the live node at the document's `pos` verbatim. Nothing
between the wire and the canvas considers what is already there or where the
user is looking.

When the canvas already has content (a LoadImage node the user just placed),
an inserted template can therefore land thousands of pixels away from
everything else. The nodes exist and render, but as an island the user cannot
see and does not know to hunt for. The human-driven "load template" flow never
hits this because it replaces the whole canvas.

Forces that constrain where a fix can live:

- **The server cannot know the client viewport.** Placement relative to what
  the user is looking at is inherently client information. The server _can_
  place relative to existing doc content (it holds the document), and a
  server-side improvement is worth pursuing in the service that computes
  `pos` — but the frontend cannot rely on every writer, every version, doing
  so. A client-side invariant is correct regardless of what the server sends.
- **The layer rule.** The follower lives in `src/workbench/`, and the layered
  architecture (`.oxlintrc.json`, `comfy/no-restricted-paths`) forbids
  workbench importing from `src/renderer/` — which is where the viewport lives
  (the canvas's `DragAndScale`). Node geometry is readable from the live
  `LGraphNode` (`pos`, `size`) without crossing that line; the viewport is
  supplied through a dependency implemented at the composition root
  (`AgentPanelRoot.vue`).
- **Post-insert layout is already local-first.** Node moves are never minted
  into the document, and the applier excludes `pos`/`size` from in-place field
  sync (`SYNCED_NODE_FIELDS`). A node's doc coordinates matter once, at
  insertion; afterwards each client owns its local geometry. Any fix that
  adjusts placement locally is therefore consistent with the system's existing
  convergence model, not a new kind of divergence.
- **Batches are visible at one choke point.** `LiveGraphApplier.applyChanges`
  handles one delivered frame and knows which nodes it created, so a
  batch-wide decision (one shared offset) has a natural home.

## Decision

Enforce a client-side invariant at the follower's apply path: **a batch of
agent-inserted new nodes must land within reach of the content the user
already has.** Concretely:

### Seam

`LiveGraphApplierDeps.viewportBounds()` is a renderer-owned callback implemented
in `AgentPanelRoot.vue`: it returns the canvas's `ds.visible_area` in canvas
coordinates when the displayed graph is the root graph the follower is bound
to, and `null` otherwise (no canvas mounted, or the user is inside a subgraph,
where the visible rectangle says nothing about where a root-graph batch
lands). The viewport participates only when known; otherwise the bounding-box
condition alone decides.

All decision logic is a pure function in workbench
(`src/workbench/extensions/agent/crdt/batchPlacement.ts`): given the existing
nodes' rects, the viewport rect (nullable), and the incoming batch's rects, it
returns a single `{ dx, dy }` or `null`. `LiveGraphApplier.placeBatch` calls
it after a frame's nodes and links are on the graph, with "existing" being
every live node the frame did not create and "incoming" the nodes it did. The
offset is applied by assigning `node.pos` inside the same remote-provenance
scope as the rest of the frame, so the layout store records the move under the
remote actor and nothing mints it back.

Eligibility is "created by this pass". A node the frame only updated, or
recreated because its document `type` changed, is not moved. Applying the
changes collected while a tab was inactive (`applyCollected`) uses the same
`placeBatch` for the nodes it creates, with the lost rule only: the collected
changes do not record which writer made them, so the collision rule (see
"Trigger"), which needs a live agent-turn writer, does not run there. A client
that returns to a tab and finds far, offscreen nodes inserted while it was away
places them exactly as it would have had it received them live; an insert that
landed on existing nodes while the tab was inactive keeps its overlap (see
"Negative"). A fresh client replaying the whole document onto an empty canvas
has no existing content and receives no offset.

### Batch granularity

A batch is one applied doc frame. On the wire, one agent tool call's operations
travel together as a single `graph_ops` event and apply as a single frame —
verified against the recorded conversation corpus: a batched tool call
carries its multiple `add_node` ops in one `graph_ops` event
(`agent-rec-batched-ops.json`), while three separate sequential tool calls
arrive as three separate events (`agent-rec-three-sequential-adds.json`). A
template insertion is one tool call, so its nodes are one batch and their
internal layout is preserved by the single shared offset. Separate tool calls
are separate batches by design: each is independently subject to the trigger,
anchored to the then-current content (including nodes a previous batch
placed), which parks each new far insertion beside the growing cluster. Frame
coalescing in the follower's queue can only merge frames, never split one, so
a widened batch remains a single offset. Should a future writer split one
logical insert across frames, the pieces would anchor independently — an
accepted limitation of the frontend half; the server, which owns the split,
also owns not splitting.

### Trigger

The batch as a whole moves only when the scope already contains at least one
node or group before the batch. An empty canvas keeps the template's own
layout, matching the human template flow, except that a live agent turn still
separates new nodes that overlap each other (see "Separation inside a batch").
Otherwise the batch moves in either of two cases.

**Collision.** The frame is a live write by an agent turn (its `actor` is
`agent:…` and it is not a subscribe catch-up), and the bounds of any incoming
node or group intersect the bounds of any existing node or group. A new group
that frames only existing nodes is not part of the incoming batch and stays
where the document put it. A template
inserted into a populated tab arrives at its baked-in coordinates, which
commonly sit on top of the user's graph (PM-2232: the Z-Image template's nodes
span x −420 to 1350, the same region as the default workflow). The agent does
not overlap nodes on purpose, so the viewport does not veto this case. A batch
that sits inside or near the existing hull without touching any node or group
is not a collision and is left alone.

Catch-up frames, changes applied on tab return (`applyCollected`) and human
writes never move for a collision: a replay can recreate a node a human
deliberately pasted over another, and moving it would undo the human's
placement.

**Lost.** All of the following hold:

1. The incoming batch's bounding box is disjoint from the existing graph's
   bounding box inflated by `DISCONNECTED_GAP_PX` (600). Content placed near
   or interleaved with existing content is not lost.
2. The incoming bounding box does not intersect the current viewport, when a
   viewport is known for this scope (see `viewportBounds` above). Content the
   user can already see is not "lost", so it stays where the writer put it. An
   unavailable viewport does not veto: condition 1 alone decides.

The anchor is existing content, not the user's current viewport — an explicit
choice. Landing beside the nodes the batch relates to keeps the association
visible once the user finds either; centering on wherever the user happens to
have parked the viewport could drop a template into empty space unrelated to
anything, and requires a viewport that background-workflow applies do not
have.

The rule applies to every agent batch, single- or multi-node, whether it
arrived as `add_node` ops or as one `insert_workflow`. The geometric
predicates — a node-on-node collision, or disjoint beyond the gap _and_
offscreen — are the actual discriminators; node count is only a proxy for
them, and a single far offscreen node is exactly as lost as forty.

### Offset

Every move uses one translation for the entire batch and preserves its
internal relative layout.

The lost rule aligns the batch's top edge with the existing hull and places
its left edge `PLACEMENT_GUTTER_PX` (80) beyond the hull's right edge.

The collision rule moves the batch the shortest distance, in any direction, to
where it is at least the gutter away, on every side, from every existing node
and group. `nearestClearOffset` in `@comfyorg/graph-model` computes that
translation; subgraph unpacking places its contents with the same function.
What it measures depends on the batch:

- A batch that has a link between a new node and an existing node, and no new
  groups to translate
  ([PM-965](https://linear.app/comfyorg/issue/PM-965)), is measured node by
  node. Its nodes may settle among the existing nodes they connect to.
- Any other colliding batch is measured as its bounding box. An inserted
  template stays one block: its nodes keep their arrangement and no existing
  node or group ends up inside its bounding box. The block lands beside, above,
  or below the user's graph, or in a gap inside it that holds the whole block
  with the gutter.

Existing node positions and clear connected additions within reach keep their
positions. Equal distances resolve toward the smaller horizontal move, then
right before left and down before up, so the result does not depend on the
order the nodes are listed in. The viewport takes no part in the destination.

### Separation inside a batch

The offset above checks the batch against existing content only. It never
checks the batch's own nodes against each other. PM-965 showed that this is
where agent-built graphs overlap. The agent plans a turn's positions from
nominal node sizes, and a Partner node grows taller once its widgets mount
(Flux Kontext Pro was planned 200 units tall and rendered 274). Two such nodes
stacked on the nominal stride land on each other. The reported cases are
pipelines built from an empty tab: the batch has no existing node to link to,
so it is not a connected batch. Separation therefore cannot be limited to
connected batches without leaving the reported defect in place.

After the batch offset, on a live agent turn (`moveCollisions`), each new node
that is not framed by a group the same batch places is checked in order:

- A node whose bounds intersect existing content, or a new node already
  settled, moves to the nearest clear spot (`nearestClearOffset`, with the
  gutter). That spot also avoids the planned bounds of the batch's later nodes.
- Any other node keeps its planned position.

The test is strict intersection, not the gutter. Nodes the writer placed close
together but not overlapping stay where they are, so a template's intentional
arrangement survives: the whole-batch offset translates it as one block, and
separation then finds nothing to move. Only nodes that actually overlap a
sibling move. Nodes framed by a group the batch places are left as planned, and
count as obstacles, so the group still frames them.

This differs from measuring the batch node by node against existing content,
which the Alternatives section rejects. That alternative moves every node of a
template independently through the gaps of the user's graph. Separation moves
only nodes that overlap, and only away from each other or from existing
content that the block offset has already cleared.

Separation is skipped for batches of more than `MAX_SEPARATED_BATCH` (256) new
nodes. Each placement checks against every node already placed and every later
planned node, so the cost grows with the square of the batch size. A batch that
large is a bulk import, not a turn the agent planned node by node, and it keeps
its planned layout.

### What is deliberately not done

The shared document is untouched. The offset is a `node.pos` assignment inside
the frame's `agent-remote` provenance scope; the doc-op minter mints from
`local` graph intents only and never from moves, so there is no echo, no wire
change, and no protocol change. The doc keeps the server's coordinates.

### Alternatives considered

- **Server-side fix only** (in the private cloud service that computes
  `pos`). Right place for content-relative placement — it sees the document —
  and worth doing as a follow-up there. Rejected as the _only_ fix: the
  server can never see the client viewport, other and older writers exist,
  and the client invariant stays correct under any server behavior. The
  frontend change does not mask that work; it is the half only the client
  can do.
- **Renderer-layer post-processing after the frame.** Repositioning after
  the frame's provenance scope has closed and the canvas has drawn means
  visible double-placement, and a second stream of move operations whose
  provenance is wrong: a local-actor move is attributed to the human. It also
  splits placement across two modules.
- **Importing renderer geometry directly in the applier.** Forbidden by the
  layer rule; the rule is why `viewportBounds` is an injected dependency.
- **Minting corrected positions back into the doc.** Breaks the follower's
  "remote applies never re-mint" invariant, and two clients would race to
  correct the same batch with different answers.
- **Multi-node-only scoping.** Rejected above: count proxies the geometric
  condition the trigger tests directly.
- **Parking every colliding batch beside the existing hull.** The original
  collision offset. It sent a single node that overlapped its neighbour to the
  far right edge of the whole graph, away from where the writer planned it and
  often off screen. The nearest clear area keeps the batch next to its planned
  position.
- **Measuring every colliding batch node by node.** A template inserted over a
  populated tab would thread its nodes through the gaps in the user's graph.
  Unconnected batches are therefore measured as one bounding box. Separation
  inside a batch is not this alternative: it moves only nodes that overlap.
- **Separating only connected batches.** Smaller, and closer to the original
  connected-batch rule. Rejected because PM-965's overlap occurs in pipelines
  built from an empty tab, which have no existing node to link to.
- **Separating with the gutter as the trigger.** Would also move template nodes
  that sit closer than 80 units without overlapping, and so rearrange layouts
  the writer chose. Strict intersection is the trigger. The gutter applies only
  to where a moved node lands.
- **No size cap.** A bulk insert of thousands of nodes would make one frame's
  placement quadratic. Capped at 256.

## Consequences

### Positive

- Agent-inserted content is findable: it lands adjacent to what the user was
  working with, with the template's internal layout intact.
- The invariant is enforced at the single choke point every agent insert
  flows through, for any writer and any server version.
- The decision logic is a pure function with injected geometry, unit-testable
  without a renderer; the workbench module stays renderer-free and the layer
  rule holds without exceptions.
- No wire, protocol, or document schema change.

### Negative

- Local coordinates diverge from doc coordinates at insertion. Accepted:
  the system already treats post-insert geometry as local-first (moves are
  never minted, `pos` is never resynced), so this adds no new class of
  divergence — but it does mean two clients watching the same insert can see
  the batch in two places until someone arranges it.
- A fresh client replaying the full document onto an empty canvas has no
  pre-existing content to anchor to, so it sees the original scattered
  layout. The durable cure for the document itself is the server-side
  follow-up.
- Catch-up places the nodes it creates against whatever is live at that
  moment, so a client that receives an insert live and one that receives it on
  tab return can offset the same batch differently if their canvases differed.
  Accepted: post-insert geometry is already local-first.
- The gap and gutter values are heuristics. The gap is chosen conservative so
  the lost rule moves only clearly-lost content; a legitimate placement
  between 0 and 600 px of gap is never touched, and anything visible on screen
  is touched only when a live agent turn lands it on an existing node.
- An agent that deliberately places a new node on top of an existing one, for
  example to stand in for a node it deletes in a later frame, sees the new
  node moved to the nearest clear area instead. A delete and add in the same frame is
  unaffected, because the deleted node is gone before placement runs.
- An agent insert that lands while its tab is inactive is applied on tab
  return without collision placement, so it can still overlap. The collected
  changes do not record which writer made them.
- A colliding batch can land above, below, or left of existing content, or
  inside its bounding box when a gap there is large enough. It no longer has
  one predictable side.
- Collision uses each node's measured bounds, title band included, and each
  group's bounds, so two nodes that touch only through a title band collide.
- A template whose unframed nodes overlap each other in its own baked-in layout
  has the later of each overlapping pair moved apart on a live agent turn. A
  template that overlaps nodes on purpose, outside a group, loses that overlap.
- Separation uses the same pre-mount measurement as the batch offset (next
  item), with the same bounded error. Batches above 256 new nodes are not
  separated.
- A node that has not been drawn yet, which includes every node of the batch,
  is measured from its configured `pos`/`size` the way its first frame will
  measure it. Under Vue nodes it can render taller than that once it mounts
  (see the measurement amendment in
  [ADR-CRDT-LAYOUT-crdt-layout-intent-and-local-measurement](CRDT-LAYOUT-crdt-layout-intent-and-local-measurement.md));
  the error is bounded and the gutter absorbs it. Subgraph unpacking, which
  uses a smaller gutter, corrects for it by solving again once its nodes have
  mounted.

## Notes

- The offset is a `pos` assignment on a node that already exists, so it
  reaches the layout store as an ordinary `moveNode` operation stamped with the
  remote actor — no new `LayoutOperation` kind, consistent with the command
  contract of
  [ADR-CRDT-LAYOUT-crdt-layout-intent-and-local-measurement](CRDT-LAYOUT-crdt-layout-intent-and-local-measurement.md).
- The follower boundary this decision lives inside is described by
  [ADR-CRDT-FOLLOWER-in-app-agent-crdt-follower-and-distribution-resolved-boundaries](CRDT-FOLLOWER-in-app-agent-crdt-follower-and-distribution-resolved-boundaries.md).
- The decision function is covered by `batchPlacement.test.ts`; its wiring
  through the applier by `liveGraphApplier.test.ts`, including an unconnected
  template that keeps its relative layout and an empty-tab batch whose
  overlapping nodes are separated. The browser case
  `browser_tests/tests/agent/agentMultiStagePlacement.spec.ts` covers
  separation of rendered Partner nodes.
