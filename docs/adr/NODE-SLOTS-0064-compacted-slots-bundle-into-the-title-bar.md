# ADR-NODE-SLOTS-0064: Compacted slots bundle into the title bar

Date: 2026-11-28

## Status

Proposed

## Context

Nodes with many slot-only inputs and outputs spend most of their height on slot rows. A collapsed Vue node already bundles every input into one bar on the left edge of its title and every output into one on the right, and [ADR-WIDGET-LAYOUT-0061](WIDGET-LAYOUT-0061-vue-node-rows-and-slots-are-derived-not-measured.md) derives those anchors from data. Users want the same bundled display on a chosen node while it stays expanded and its widgets stay visible.

The design has to keep the node height stable: connecting, disconnecting, inspecting or picking a slot must never grow the node body. It has to keep every connect and disconnect story reachable, including dragging back from an input to a hidden output, choosing one link out of a bundle, and the existing modifier gestures.

Four designs were compared in FRONT-4430: a side rail with an outward flyout, header-merged bars with a sheet over the body, gesture-only palettes, and a pinned/compact split. This ADR records the chosen combination.

## Decision

### Per-node intent lives in `flags`

A node is compacted when `flags.compactSlots` is `true`. The flag is plain, sparse data, absent when off. It sits in `flags` rather than as a top-level field like `showAdvanced`, because `serialize()` clones `flags` whole and the workflow schema passes unknown flags through, so older frontends keep the value when they re-save. Toggling it is one change-tracker step. Collapse wins over compaction and compaction returns on expand.

The toggle is a node context menu entry that applies to the shallow selection. While the feature is experimental it is shown only when `Comfy.Node.SlotCompaction` is enabled.

### At rest the bundles sit exactly where a collapsed node puts them

A compacted node renders no slot block. Every slot-only input anchors at the left title edge and every output at the right title edge, using the same rule as a collapsed node (`titleEdgeSlotAnchor`). Collapsing or expanding a compacted node therefore moves no link endpoint. Widget-input sockets stay on their widget rows and keep their own anchors.

The derived anchors are published for every slot, so link endpoints, surface drops (`resolveNodeSurfaceSlotCandidate`) and slot-key drops keep working without a compaction special case. Overlay rows are not a second anchor source: committed links always draw to the derived anchor.

### Overlays float over the body and never resize the node

The full slot list appears only in overlays positioned over the node's own body, above widgets. They take no row in the body layout.

**Drop palette.** While a link is dragged toward a compacted node with two or more compatible slots, a palette lists only those slots. Its placement follows the pointer's momentum:

1. It opens when the pointer is inside the node or will cross the node's edge within 120 ms at its current velocity. Passing nearby opens nothing.
2. It attaches to the edge the pointer crossed and extends in the direction of travel. Direction comes from the edge and the smoothed velocity, not from slot kind, so dragging back from an input into a compacted output side opens it leftward.
3. The row a plain drop would pick sits at the height where the pointer entered, so releasing without moving still connects in one step.
4. Rows are aimed by height. Each row's hit band extends past the far edge, so overshooting keeps the aim.
5. It closes only after the pointer has been outside the node, palette and a 32 screen-pixel margin for 200 ms, and never while the pointer is heading back in.

With one compatible slot no palette opens and the surface drop connects directly. Releasing outside the close boundary behaves exactly like releasing on empty canvas. The open and close rule is the pure `nextDropPaletteState` transition.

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
- During a touch drag the palette rows are 40 px, its close margin is 48 screen pixels, and the default row is lifted 56 screen pixels above the contact point so the finger does not cover the row it is aiming at. Releasing below the palette on the node body still connects to the default slot through the surface drop.
- The touch metrics apply from the pointer type of the gesture that started the drag, so a mouse on a touch-capable laptop keeps the compact layout.

## Alternatives considered

- **Outward flyouts and palettes.** Rejected for link drops. A link dragged toward a node is moving into it, so a list that opens outward sits behind the pointer; the user must reverse through the gap where the link comes from, and a tight close margin drops the interaction. Outward overlays also cover the neighbouring node's outputs, which is where the drag starts.
- **A top-level `slotCompaction` field next to `showAdvanced`.** Rejected because serialization emits only listed top-level keys. Per-side compaction (`inputs`/`outputs`) is deferred until per-node use shows the need.
- **Re-anchoring links to overlay rows while an overlay is open.** Rejected for now. It would add a transient anchor source beside 0061's single derivation; row hover reveal identifies links instead.
- **Compact unconnected slots live.** Rejected: every connect would add a row and change the height.
- **A pin list that keeps chosen slots as rows.** Deferred. It addresses the shared weakness below and can extend the flag later; slot pins need stable slot identity from [ADR-ECS-SLOTS-0017](ECS-SLOTS-0017-slot-records-as-the-source-of-truth.md).
- **A disconnect drop zone, such as dragging a detached link into a disconnect circle.** Deferred. Ctrl/Cmd+Alt+click on a sheet row already disconnects in one step, and releasing a detached link on empty canvas follows the configured link-release action. A dedicated zone needs its own placement rules so it cannot compete with the drop palette.

## Consequences

- Compacted nodes keep a fixed height. Toggling compaction does not resize the node; the freed slot rows become body slack that the user can reclaim by resizing.
- At rest, links on a compacted side meet at one point, so which wire enters which slot is visible only through the inspection sheet or a drag. This is the main cost.
- The canvas (litegraph) renderer ignores the flag and draws every slot, so endpoints differ between renderers until it reads the same anchors.
- The 120 ms, 200 ms and 32 px values are first estimates and need tuning against mouse, trackpad, pen and touch drags.
- Keyboard access to the sheet and palette is not designed yet. Touch feedback for the aimed palette row relies on the lift; whether a separate label above the finger is needed should be judged on real devices.
