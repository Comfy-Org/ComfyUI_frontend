# ADR-NODE-SLOTS-compacted-slots-bundle-into-the-title-bar: Compacted slots bundle into the title bar

Date: 2026-11-28

## Status

Proposed

## Context

Nodes with many slot-only inputs and outputs spend most of their height on slot rows. A collapsed Vue node already bundles every input into one bar on the left edge of its title and every output into one on the right, and [ADR-WIDGET-LAYOUT-vue-node-rows-and-slots-are-derived-not-measured](WIDGET-LAYOUT-vue-node-rows-and-slots-are-derived-not-measured.md) derives those anchors from data. Users want the same bundled display on a chosen node while it stays expanded and its widgets stay visible.

The design has to keep the node height stable: connecting, disconnecting, inspecting or picking a slot must never grow the node body. It has to keep every connect and disconnect story reachable, including dragging back from an input to a hidden output, choosing one link out of a bundle, and the existing modifier gestures.

Four designs were compared in FRONT-4430: a side rail with an outward flyout, header-merged bars with a sheet over the body, gesture-only palettes, and a pinned/compact split. This ADR records the chosen combination.

## Decision

### Per-node intent lives in `flags`

A node is compacted when `flags.compactSlots` is `true`. The flag is plain, sparse data, absent when off. It sits in `flags` rather than as a top-level field like `showAdvanced`, because `serialize()` clones `flags` whole and the workflow schema passes unknown flags through, so older frontends keep the value when they re-save. Toggling it is one change-tracker step. Collapse wins over compaction and compaction returns on expand.

The toggle is a node context menu entry that applies to the shallow selection. It is offered only when every selected node supports compaction (not a Reroute, not a node without a title) and, while the feature is experimental, only when `Comfy.Node.SlotCompaction` and Vue nodes are enabled.

The flag is durable workflow state, so it should sync to multiplayer peers as its own `set_node_field` register like `flags.collapsed` and `flags.pinned`. The `@comfyorg/comfy-multi-player` wire schema accepts only `title`, `mode`, `flags.collapsed` and `flags.pinned`, so the frontend does not mint `flags.compactSlots` until that package adds the field. Until then a toggle reaches peers only through whole-workflow sync.

### At rest the bundles sit exactly where a collapsed node puts them

A compacted node renders no slot block. Every slot-only input anchors at the left title edge and every output at the right title edge, using the same rule as a collapsed node (`titleEdgeSlotAnchor`). Collapsing or expanding a compacted node therefore moves no link endpoint. Widget-input sockets stay on their widget rows and keep their own anchors.

The derived anchors are published for every slot, so link endpoints, surface drops (`resolveNodeSurfaceSlotCandidate`) and slot-key drops keep working without a compaction special case. Overlay rows are not a second anchor source: committed links always draw to the derived anchor.

### Overlays float over the body and never resize the node

The full slot list appears only in overlays positioned over the node's own body, above widgets. They take no row in the body layout.

**Drop palette.** While a link is dragged over a compacted node with two or more compatible slots, a palette lists only those slots, taking compatibility and the default slot from the same drag pipeline as an ordinary drop:

1. It opens when the pointer enters the node. Passing nearby opens nothing.
2. The row a plain drop would pick is centered on the height where the pointer entered, so releasing without moving still connects in one step. Near the title the palette rises above the node top rather than pushing that row below the pointer.
3. It closes as soon as the pointer leaves the node, the palette and a 32 screen-pixel margin.

The palette covers the whole node width, so it never opens behind the pointer whichever side the link arrives from. With one compatible slot no palette opens and the surface drop connects directly. Releasing outside the close boundary behaves exactly like releasing on empty canvas. The open and close rule is the pure `nextDropPaletteState` transition.

**Inspection sheet.** Clicking a bundle bar pins a sheet that renders the node's real slot rows over the body. It stays open until the bar is clicked again, the user clicks outside, or presses Escape, so a user can inspect slots and connections while they work. Its rows are the ordinary slot components, so every existing gesture works on them unchanged:

- dragging from an input row detaches that one link or, from a free input, starts a link to an output elsewhere, which is how hidden inputs are reached;
- dragging from an output row starts a link, and Shift moves its existing links;
- the disconnect button on a connected row removes that input's link or every link of that output, and Ctrl/Cmd+Alt+click does the same as a shortcut;
- tapping or clicking a row's dot selects its links, so they can be identified without hover.

Hovering a row also reveals its links, but nothing depends on hover.

### Touch is a first-class input

Every story works with touch alone. Hover and modifier keys are shortcuts, never the only path:

- On a coarse pointer the bundle bars get a hit area of at least 44 px, sheet rows are 40 px tall, and disconnect buttons are always visible at 40 px instead of appearing on hover.
- A tap on a bar opens the sheet and a tap outside closes it.
- During a touch drag the palette rows are 40 px and its close margin is 48 screen pixels. Releasing below the palette on the node body still connects to the default slot through the surface drop.
- The touch metrics apply from the pointer type the drag started with, recorded on the drag state, so a mouse on a touch-capable laptop keeps the compact layout.

## Alternatives considered

- **A momentum model for the palette** (predicting edge crossings from smoothed velocity, a close grace period, a finger lift and an overshoot band). Deferred for v1: it added a timer and per-pointer state, and an unbounded "heading back in" check kept the palette open far from the node. Revisit with real-device feedback.
- **Outward flyouts and palettes.** Rejected for link drops. A link dragged toward a node is moving into it, so a list that opens outward sits behind the pointer; the user must reverse through the gap where the link comes from, and a tight close margin drops the interaction. Outward overlays also cover the neighbouring node's outputs, which is where the drag starts.
- **A top-level `slotCompaction` field next to `showAdvanced`.** Rejected because serialization emits only listed top-level keys. Per-side compaction (`inputs`/`outputs`) is deferred until per-node use shows the need.
- **Re-anchoring links to overlay rows while an overlay is open.** Rejected for now. It would add a transient anchor source beside 0061's single derivation; row hover reveal identifies links instead.
- **Compact unconnected slots live.** Rejected: every connect would add a row and change the height.
- **A pin list that keeps chosen slots as rows.** Deferred. It addresses the shared weakness below and can extend the flag later; slot pins need stable slot identity from [ADR-ECS-SLOTS-slot-records-as-the-source-of-truth](ECS-SLOTS-slot-records-as-the-source-of-truth.md).
- **A disconnect drop zone, such as dragging a detached link into a disconnect circle.** Deferred. Ctrl/Cmd+Alt+click on a sheet row already disconnects in one step, and releasing a detached link on empty canvas follows the configured link-release action. A dedicated zone needs its own placement rules so it cannot compete with the drop palette.

## Consequences

- Compacted nodes keep a fixed height. Toggling compaction does not resize the node; the freed slot rows become body slack that the user can reclaim by resizing.
- At rest, links on a compacted side meet at one point, so which wire enters which slot is visible only through the inspection sheet or a drag. This is the main cost.
- The canvas (litegraph) renderer ignores the flag and draws every slot, so endpoints differ between renderers until it reads the same anchors.
- The 32 px and 48 px margins are first estimates and need tuning against mouse, trackpad, pen and touch drags.
- Until the multiplayer schema gains `flags.compactSlots`, peers in a live session see a toggle only after the workflow reloads.
- Keyboard access to the sheet and palette is not designed yet. On touch the finger can cover the aimed row; whether a lift or a label above the finger is needed should be judged on real devices.
