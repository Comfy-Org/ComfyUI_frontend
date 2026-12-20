# ADR-CANVAS-litegraph-canvas-input-viewport-geometry-and-navigation-mode: Litegraph Canvas Input, Viewport, Geometry, and Navigation Mode

Date: 2026-12-05

## Status

Accepted

## Context

The legacy canvas encodes browser input quirks, viewport state rules and geometry conventions in `CanvasPointer.ts`, `DragAndScale.ts`, `LGraphCanvas.ts`, `LGraphNode.ts`, `LGraphGroup.ts`, `Rectangle.ts` and `SelectedItemsView.ts`. `Comfy.Canvas.NavigationMode` gained per-behaviour override settings in 1.27.4, which needed rules for migrating stored modes. These rules lived in code comments in those files and in `canvasSettings.spec.ts`. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Input, viewport and geometry rules

#### Input devices (`CanvasPointer`, `LGraphCanvas.bindEvents`)

Trackpad detection relies on browser wheel behaviour: two-finger panning
sends both `deltaX` and `deltaY`; pinch-to-zoom arrives as a wheel event with
`ctrlKey` and a small `deltaY`. `trackpadMaxGap` blocks mode switches shortly
after a flick, whose trailing wheel events are sparse but large. Middle-click
`auxclick` is prevented so Linux PRIMARY-selection paste does not fire
(issue #4464). `keyup` must be bound on the document, not on the canvas.

#### Drag bookkeeping (`_lastDragModifiers`, `handleLiveSelect`)

The latest drag modifiers are stored so auto-pan resolves the same item set as
pointer movement (Ctrl/Cmd-drag moves a group without its contents). Live
selection updates the drag rectangle itself, because `pointer.onDrag` can run
before `processMouseMove`.

#### Viewport (`DragAndScale`)

`state` is a plain object that can be proxied without side effects. Any
camera change cancels `animateToBounds`; the canvas advances the animation
once per frame before drawing.

#### Low-quality threshold (`updateLowQualityThreshold`)

The threshold divides by `sqrt(dpr)`, because a higher device pixel ratio
improves readability less than linearly (about 40% at 2, 70% at 3).

#### Geometry (`LGraphNode.pos`, `Rectangle`, `drawSnapGuide`)

Node `pos` is not the top-left of the bounds: the title bar is drawn above
`pos`. Snap guides and other bounds logic must offset by the difference.
`Rectangle` is a `Float64Array`; `pos` and `size` are subarray views on the
same buffer, so writing them writes the rectangle.

#### Groups (`LGraphGroup`)

Title text is lightened only on backgrounds below `darkBgLuminanceThreshold`.
`resizeTo` does not clamp to `minWidth`, so a group fitted to small contents
may be narrower than the minimum.

#### Legacy selection set (`SelectedItemsView`)

`canvas.selectedItems` is a snapshot of the selection store. Its `add`,
`delete` and `clear` dispatch selection commands, so old extensions keep
working while the store stays the only writer; callers re-read the property
to see the result.

### Navigation mode migration keeps demoted custom

- Picking a preset writes the overrides it implies; those writes must not read
  back as a hand-picked override that demotes the mode to `custom`.
- A mode stored before 1.27.4 is the only value on record, so on load its
  overrides are persisted to match the stored preset rather than taking their
  defaults, which describe a different mode.
- Profiles that already loaded a 1.27.4+ build have the mode demoted to
  `custom` with the overrides never written. The original choice is
  unrecoverable, so they are deliberately left as `custom`. Rewriting a stored
  override to match the mode would discard a real user preference.
- The migration is idempotent; its tests read the server value, not the
  in-memory store.

## Consequences

- Input heuristics depend on current browser behaviour and need rechecking
  when browsers change wheel or pointer events.
- Code that positions nodes must account for the title offset.
- Users already demoted to `custom` keep that mode and must pick a preset again themselves. Any future change to the overrides needs the same distinction between a stored preset and an explicit override.
