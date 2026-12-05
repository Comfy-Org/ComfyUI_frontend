# ADR-ECS-SLOTS-0017: Slot Records as the Source of Truth

Date: 2026-08-24

## Status

Accepted

## Context

The ECS migration moved node shell state, widget values, link topology, and
reroute chains into stores. Slot metadata is the remaining exception.

Today:

- `NodeState.inputs` and `NodeState.outputs` contain `INodeInputSlot` and
  `INodeOutputSlot` class instances.
- The arrays are store-held, but fields such as name, type, geometry, and flags
  live on those class instances. Slots have no records, store, or IDs.
- Link connectivity already lives in `linkStore`. The deprecated `input.link`
  and `output.links` accessors derive their values from that store.

PR #15544 explores descriptors and Proxy-backed arrays as compatibility layers.
Those layers may change how extensions access slots, but they do not answer
which representation owns the data during the migration. This ADR establishes
one source of truth.

## Decision

Each slot will eventually have an ID-keyed record in a store. That record will
own the slot's state.

`LGraphNode.inputs`, `LGraphNode.outputs`, descriptors, Proxies, and
extension-facing slot objects may remain during the migration. Once a slot
field moves into a store record, every compatibility view must read and write
that record rather than keep separate state.

The current class-owned state is a temporary exception recorded in
`docs/exceptions-log.md`. The exception closes when store records own slot state
and the class-owned arrays and any descriptor or Proxy layer have been removed.

PR #15779 adds a stable Proxy around `LGraphNode.inputs` as an interim
compatibility view. It converts plain slots assigned through numeric writes
into `NodeInputSlot` instances without becoming a new source of truth. Once
ID-keyed records land, the view must project those records and the Proxy must be
removed with the class-owned arrays after compatibility coverage is in place.

We will introduce slot records when implementation work can replace the current
representations. We will not add them only to make the code resemble an
abstract ECS model.

### Slot keys

This ADR does not choose between structural keys, such as
`graphId:nodeId:direction:index`, and minted IDs. Structural keys make reuse
straightforward but must account for slot renames and reordering. Minted IDs
need explicit collision and reminting behavior.

The implementation that chooses the key format must document its collision
behavior in ADR-ECS-0008 and test it in
`src/stores/storeCollisionContracts.test.ts`.

### Interim slot contracts and legacy link mirrors (2026-12-05)

These rules were recovered from code comments in the comment purge. They govern
the class-owned slots while the exception above is open. A saved workflow
carries every connection twice: the link records in `graph.links`, and the
legacy mirrors on slots (`input.link`, `output.links`). Node packs and
third-party repair tools read and write those mirrors.

#### Array and object identity

Assigning `inputs` or `outputs` splices in place, because the Vue renderer
tracks the `shallowReactive` array identity. `_setConcreteSlots` upgrades
duck-typed entries in place so `indexOf(slot)` keeps working, and leaves
concrete entries untouched so per-frame calls do not invalidate subscribers.
The slot constructor returns its `shallowReactive` proxy so in-place renames
and retypes reach Vue. Badge rows are rebuilt when the store's array identity
changes.

#### Records win over mirrors

Mirrors are derived from link records in `linkStore`, not stored, and floating
links are never included. `NodeInputSlot.link` returns `linkIdOf(this)`. Live
`NodeInputSlot` and `NodeOutputSlot` mirrors therefore need no repair from
`fixBadLinks`; only serialised plain slots carry writable link fields.

Extensions re-add slots from saved objects that carry stale `link` or `links`
mirrors, and the slot constructor strips the serialised mirror before
`Object.assign`, so the deprecated setters are not triggered. A disagreement in
the file does not survive the load: the record wins and the mirror is rebuilt.
This decides what repair tools such as rgthree's `link_fixer`, which detect
corruption by finding a disagreement, can still see. Only an orphan record
whose endpoints are both missing remains for them to find. Slot index helpers
are module functions, not prototype getters, because a getter-only property
would collide with `Object.assign` of a serialised slot carrying the same key.

#### Legacy link writes are removal-only

Writes through the legacy mirrors can only remove links. Array presence is
preserved, so an explicit `links: []` (or an array emptied by disconnects)
stays an empty array rather than becoming `null`.

#### Links name slot indices

Links identify their target by slot index. Reordering a node's inputs makes
each slot pick up whichever link targets its new position.

#### Ecosystem write patterns are supported

Node packs rebuild `node.widgets` and replace or trim `node.inputs` by writing
to the arrays directly, for example `updateInputLabels` and
`trimEmptyAutogrowSlots` in mobcat40/ComfyUI-PromptChain. These patterns are
kept working and tested against.

#### Widget-backed inputs

Nodes without widgets (for example unrecognised node types) lay out converted
widget inputs as ordinary inputs. Widget lookup prefers the slot's direct
`_widget`, because names can repeat across promoted inputs. In Vue mode,
promoted widget inputs have no DOM slot, so `input.pos` is the fallback for
`getSlotPosition`, and `drawNode` still computes slot metrics for hit-testing
and links although it draws nothing.

#### Extension-facing contracts

`onConnectionsChange` also fires for connections restored during
deserialisation. Only `hideOutputImages === false` enables the default
executed-output preview in Vue mode.

## Migration path

1. Keep the current slot classes and extension API while the exception is open.
2. Move each migrated slot field into store state. Compatibility objects must
   read and write that state.
3. Add ID-keyed slot records, migrate readers and writers, and test the chosen
   collision behavior.
4. Remove the class-owned arrays and any descriptor or Proxy layer after
   ecosystem tests cover indexed access, array mutations, reflection, and
   stable slot identity.

## Consequences

- Slot metadata will have one source of truth, consistent with other migrated
  entity state.
- Extensions can keep using slot arrays while the migration is in progress.
- Compatibility behavior must be tested before either interim representation
  is removed.
- Replacing slot arrays or slot objects breaks Vue updates.
- The mirror-stripping code can go once the deprecated mirrors are removed.
- Corrupt mirrors in old workflows are repaired silently on load, and
  extensions that write the mirror arrays cannot create links through them.
- The slot key format remains undecided until the implementation has enough
  information to choose it.

## References

- ADR-ECS-0008, "Entity Component System"
- `docs/architecture/output-slot-connectivity.md`
- `docs/architecture/node-data-store.md`
- `docs/exceptions-log.md`
- PR #14246, ECS migration
- PR #15544, descriptor and Proxy boundary proposal
- PR #15779, interim input-slot compatibility Proxy
