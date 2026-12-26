# ADR-ECS-SLOTS-slot-identity-reactivity-and-legacy-link-mirrors: Node Slot Identity, Reactivity, and Legacy Link Mirrors

Date: 2026-12-05

## Status

Accepted

## Context

`LGraphNode`, `NodeSlot` and their subclasses are read by the Vue renderer through shallow reactivity and by extensions through legacy patterns. A saved workflow carries every connection twice: the link records in `graph.links`, and the legacy mirrors on slots (`input.link`, `output.links`). Node packs and third-party repair tools read and write those mirrors. These rules lived in code comments in `LGraphNode.ts`, `NodeSlot.ts`, `NodeInputSlot.ts`, `NodeOutputSlot.ts`, `nodeBadgeDraw.ts`, `LGraphCanvas.ts` and the slot tests. These records were moved out of code comments when the repository adopted a no-comments policy. They extend ADR-ECS-SLOTS-slot-records-as-the-source-of-truth.

## Decision

### Slot identity and reactivity

#### Array and object identity (`LGraphNode.inputs`, `_setConcreteSlots`, `NodeSlot` constructor, `badgeDrawObjects`)

Assigning `inputs`/`outputs` splices in place, because the renderer tracks the
`shallowReactive` array identity. `_setConcreteSlots` upgrades duck-typed
entries in place so `indexOf(slot)` keeps working and leaves concrete entries
untouched so per-frame calls do not invalidate subscribers. The slot
constructor returns its `shallowReactive` proxy so in-place renames and
retypes reach Vue. Badge rows are rebuilt when the store's array identity
changes. `_widgetSlotsDirty` avoids a per-frame scan in `drawConnections`.

#### Legacy link mirrors (`addInput`, `addOutput`, slot constructors)

Extensions re-add slots from saved objects that carry stale `link`/`links`
mirrors. These are stripped before `Object.assign` so the deprecated setters
are not triggered. Slot index helpers are module functions, not prototype
getters, because a getter-only property would collide with `Object.assign` of
a serialised slot carrying the same key.

#### Slot index maintenance (`removeOutput`)

Link indices are updated in ascending order so each decrement re-keys a link
to a slot index that was already processed.

#### Widget-backed inputs (`_measureSlots`, `_arrangeWidgetInputSlots`, `NodeSlot` centre)

Nodes without widgets (for example unrecognised node types) lay out converted
widget inputs as ordinary inputs. Widget lookup prefers the slot's direct
`_widget`, because names can repeat across promoted inputs. Slot centres use
the slot height, since widget input slots may be thinner than wide. In Vue
mode, promoted widget inputs have no DOM slot, so `input.pos` is the fallback
for `getSlotPosition`, and `drawNode` still computes slot metrics for
hit-testing and links although it draws nothing.

#### Extension-facing contracts (`onConnectionsChange`, `hideOutputImages`)

`onConnectionsChange` also fires for connections restored during
deserialisation. Only `hideOutputImages === false` enables the default
executed-output preview in Vue mode.

### Legacy slot link mirrors

#### Records win over mirrors on load

Mirrors are derived from link records, not stored. `NodeInputSlot.link` returns `linkIdOf(this)`, and the slot constructor strips the serialized mirror before `Object.assign`. A disagreement in the file therefore does not survive the load: the record wins and the mirror is rebuilt. This decides what repair tools such as rgthree's `link_fixer`, which detect corruption by finding a disagreement, can still see. Only an orphan record whose endpoints are both missing remains for them to find.

#### Legacy link writes are removal-only

Writes through the legacy mirrors can only remove links. Array presence is preserved, so an explicit `links: []` (or an array emptied by disconnects) stays an empty array rather than becoming `null`.

#### Links name slot indices

Links identify their target by slot index. Reordering a node's inputs makes each slot pick up whichever link targets its new position.

#### Ecosystem write patterns are supported

Node packs rebuild `node.widgets` and replace or trim `node.inputs` by writing to the arrays directly, for example `updateInputLabels` and `trimEmptyAutogrowSlots` in mobcat40/ComfyUI-PromptChain. These patterns are kept working and tested against.

## Consequences

- Replacing slot arrays or slot objects breaks Vue updates.
- The stripping code can go once the deprecated mirrors are removed.
- Corrupt mirrors in old workflows are repaired silently on load.
- Extensions that write the mirror arrays cannot create links through them.
