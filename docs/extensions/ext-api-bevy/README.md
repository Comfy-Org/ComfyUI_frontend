# Extending ComfyUI: The Bevy-Inspired ECS Extension API Guide

> **Preview Status:** `ECS_API_STABLE = false` (`ECS_API_VERSION = '0.1.0-preview'`). This guide documents Proposal D (`@comfyorg/ext-ecs`) in `src/platform/extApiEcs/`.
>
> Looking for copy-paste solutions? Jump straight to the **[Custom Node Recipes Cookbook](./recipes.md)** or the **[1-Page Mental Model & Cheat Sheet](./mental-model-cheat-sheet.md)**.

---

## Meet the Four Builders

Most frontend extension docs hand you a flat alphabetical list of hooks and leave you to discover—six months later—which one silently dirties workflows or wipes out `Ctrl+Z`. Instead, we will walk through the Bevy-inspired ECS model alongside four extension authors shipping real packs onto the same ComfyUI canvas:

| Persona   | What They Are Building                                                           | What Keeps Them Up at Night                                                                                 |
| :-------- | :------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------- |
| **Maya**  | `VideoExport` codec controls & `SmartSwitch` dynamic input-slot workflow pack    | _"I want zero-cast widget types from my schema, and dynamic slots that never oscillate or ruin undo."_      |
| **Devon** | LoRA & Prompt power-tool pack (`<lora:` autocomplete, `Ctrl+ArrowUp`, wildcards) | _"Twenty other packs share this prompt box. Autocomplete, shortcuts, and prompt transforms must coexist."_  |
| **Taro**  | Interactive 2D SAM / `ResolutionPad` canvas widget & Audio Region selector pack  | _"Pointer drags fire 60 times a second. My custom DOM/Canvas widget must feel silky and undo in one step."_ |
| **Priya** | Live Execution Profiler (per-node timing badges) & Workspace Chrome status pack  | _"Live execution badges and toolbar counters must NEVER mark the workflow dirty or pollute saved JSON."_    |

By the end of this guide, Maya, Devon, Taro, and Priya's packs will run side by side inside one ComfyUI document—sharing nodes, widgets, prompt boxes, and execution ticks—without monkey-patching a single prototype.

---

## Why an ECS Mental Model?

In legacy V1 ComfyUI extensions, everything mutated live `LGraphNode` objects directly. One pack wrapped `nodeType.prototype.onNodeCreated`, another overwrote `node.badges`, a third mutated `widget.hidden = true` inside `onDrawForeground`, and a fourth fired graph edits inside `graphToPrompt`. The result was predictable: hidden load-order bugs, corrupted positional `widgets_values`, and accidental dirty flags.

Proposal D borrows the cleanest ideas from **Bevy ECS** and adapts them to a visual node editor:

- **Data is decoupled from behavior.** Nodes, groups, and the workspace are plain IDs (`Entities`). State lives in typed tables (`Components`) and singletons (`Resources`).
- **Behavior runs in explicit, phase-locked passes (`Systems`).** Each tick advances deterministically through `load` → `edit` → `present`, while execution events run in `exec`.
- **Structural edits are buffered (`ctx.cmd.*`).** Systems never half-mutate the graph mid-iteration; they emit deferred commands that are preflight-validated and committed atomically.
- **Persistence is part of the type system.** Ephemeral UI (`persist: false`) and saved document data (`persist: true`) are separated at both compile time and runtime.

### The 4-Phase ECS Tick Loop

```mermaid
flowchart LR
  Host["Host Graph / Action / Event"] --> Sync["Sync Graph into EcsWorld\n(Advance Monotonic Tick)"]
  Sync --> P1["Phase 1: load (LoadCtx)\nOne-way legacy migration\nNo undo step"]
  P1 --> P2["Phase 2: edit (EditCtx)\nRead snapshot + emit ctx.cmd.*\nBounded local re-entry (<= 4 passes)"]
  P2 --> Preflight["Atomic Preflight & Commit\nvalidateCommandBuffer -> Resolve PendingNodeIds\n1 Undo Step (or Full Rollback)"]
  Preflight --> P3["Phase 3: present (PresentCtx)\nPure ephemeral UI & chrome\n(persist: false only)"]
  Queue["Prompt Queue Events"] --> P4["Phase 4: exec (ExecCtx)\nLive ExecState, badges & previews\n(persist: false only)"]
  P3 --> Render["Vue / Canvas Renderer"]
  P4 --> Render
```

Every pack declares its tokens, systems, observers, and UI contributions in one immutable object passed to `defineExtension(...)` and registered via `registerEcsExtension(def)`:

```ts
import { registerEcsExtension } from '@/platform/extApiEcs/index'
import { defineExtension } from '@/platform/extApiEcs/tokens'

const myPack = defineExtension({
  id: 'maya:video-toolkit',
  version: '1.0.0',
  systems: {
    load: [migrateLegacyVideoProps],
    edit: [reconcileSmartSwitchSlots],
    present: [deriveVideoExportWidgetUI]
  }
})

const dispose = registerEcsExtension(myPack)
```

When `dispose()` or `unregisterEcsExtension(packId)` runs (including on hot-reload), the runtime aborts the pack's `AbortSignal` and strips every badge, presentation override, menu, keybinding, completion provider, system, and observer owned by that pack—while leaving every peer pack untouched.

---

## Chapter 1: Entities as Phantom-Typed Value IDs

In V1, storing a reference to an `LGraphNode` meant holding a ticking time bomb: undo, redo, or reloading a workflow rebuilt node objects and left stored pointers dangling. Even raw LiteGraph numeric IDs collided across subgraphs or silently referred to a brand-new node after delete-and-undo.

In `@comfyorg/ext-ecs`, entities are **plain, branded string IDs**—never live OOP wrappers:

| Entity ID Type               | Example / Constant  | What It Identifies                                                                                      |
| :--------------------------- | :------------------ | :------------------------------------------------------------------------------------------------------ |
| `NodeId<S = unknown>`        | `NodeId<VideoS>`    | A live graph node, optionally carrying a phantom widget schema `S` for zero-cast typing                 |
| `PendingNodeId<S = unknown>` | `'pending:1'`       | A node queued via `ctx.cmd.spawnNode(...)` before the deferred command buffer flushes                   |
| `NodeRef<S = unknown>`       | `NodeId \| Pending` | Union accepted by `ctx.cmd.*` methods so live and pending nodes compose seamlessly                      |
| `GroupId`                    | `GroupId`           | A canvas group entity                                                                                   |
| `LinkId`                     | `LinkId`            | A wire connecting an output slot to an input slot                                                       |
| `WorkspaceEntityId`          | `WORKSPACE`         | Singleton entity (`'__workspace__'`) for workspace-wide components (`Selection`, `Groups`, `AppChrome`) |

### Maya's Zero-Cast Widget Typing (`defineNodeSpec` + Phantom `NodeId<S>`)

Maya wants strict TypeScript autocompletion on her `VideoExport` node's widgets without scattering `as 'mp4' | 'webm' | 'gif'` casts across every system. She defines a `NodeSpec` once using the built-in zero-dependency `t.*` schema builders:

```ts
import { t } from '@/platform/extApiEcs/schema'
import { defineNodeSpec } from '@/platform/extApiEcs/tokens'

export const VideoExportSpec = defineNodeSpec('VideoExport', {
  format: t.enum(['mp4', 'webm', 'gif']),
  crf: t.number({ min: 0, max: 51 }),
  loop: t.boolean()
})
```

Now look at how the phantom type parameter `S` flows effortlessly from query to read to write:

```ts
// 1. Query returns readonly NodeId<VideoExportSchema>[]
const videoNodes = ctx.query({ spec: VideoExportSpec })

for (const id of videoNodes) {
  // 2. Zero-cast typed read (returns undefined if node isn't 'VideoExport')
  const widgets = ctx.get(id, VideoExportSpec.widgets)
  if (widgets?.format === 'gif') {
    // 3. Compile-time checked widget patch! Passing { format: 'avi' } is a TS error.
    ctx.cmd.setWidgets(id, { loop: true })
  }
}
```

Because `S` is a phantom property, `NodeId<VideoExportSchema>` has **zero runtime overhead** and remains assignable to plain `NodeId` whenever Maya passes it to generic APIs like `ctx.get(id, NodeMeta)` or `ctx.cmd.setMode(id, 'bypass')`.

---

## Chapter 2: Components & Resources

In ECS, **Components** are per-entity data attached to a `node`, `group`, or `workspace` entity, while **Resources** are world-wide singletons (services and host state).

### Custom Components (`defineComponent`)

Packs declare their own strongly-typed components with explicit target and persistence contracts:

```ts
import { t } from '@/platform/extApiEcs/schema'
import { defineComponent } from '@/platform/extApiEcs/tokens'

// Saved in workflow JSON, attached to nodes, with one-way V1 migration
export const ExportPreset = defineComponent('maya:exportPreset', {
  target: 'node',
  persist: true,
  schema: t.object({ profile: t.enum(['draft', 'archive', 'web']) }),
  defaultValue: () => ({ profile: 'web' as const }),
  migrateLegacy: (legacy) =>
    typeof legacy.preset === 'string' ? { profile: 'web' as const } : undefined
})

// Ephemeral profiling telemetry — NEVER saved in workflow JSON
export const ProfileTiming = defineComponent<
  { readonly lastMs: number; readonly runs: number },
  false
>('priya:profileTiming', {
  target: 'node',
  persist: false
})
```

Every token carries compile-time target enforcement (`EntityForTarget<Target>`): passing a `GroupId` to read a `'node'` component or passing a `NodeId` to read a `'workspace'` component fails TypeScript compilation immediately.

### Built-In Components (20 Canonical Tokens)

The host hydrates 20 built-in component tokens in `src/platform/extApiEcs/tokens.ts`. The core 12 you will reach for most often are:

| Token                | Target      | `persist` | What It Holds                                                                                                |
| :------------------- | :---------- | :-------- | :----------------------------------------------------------------------------------------------------------- |
| `Widgets`            | `node`      | `true`    | Persisted node widget values (`Record<string, WidgetValue>`)                                                 |
| `Slots`              | `node`      | `true`    | Input & output `SlotSpec` arrays (`name`, `type`, `label`, `isConnected`, `linkIds`)                         |
| `Links`              | `node`      | `true`    | `incoming` and `outgoing` `LinkRecord` arrays for the node                                                   |
| `NodeMeta`           | `node`      | `true`    | Identity, `type`, `title`, `color`, `bgcolor`, `selected`, `hasImagePreview`                                 |
| `NodeMode`           | `node`      | `true`    | Execution mode: `'always' \| 'mute' \| 'bypass' \| 'never'`                                                  |
| `LegacyProperties`   | `node`      | `true`    | Raw legacy V1 `node.properties` bag for one-way migration during `load`                                      |
| `Groups`             | `workspace` | `true`    | Workspace-level list of canvas groups and their member `NodeId[]` (read via `WORKSPACE`)                     |
| `NodeBadge`          | `node`      | `false`   | Merged ephemeral multi-badge tray map (`Record<string, NodeBadgeSpec>`)                                      |
| `WidgetPresentation` | `node`      | `false`   | Merged ephemeral widget overrides (`state`, `reason`, `label`, `tooltip`, `normalize`)                       |
| `NodePresentation`   | `node`      | `false`   | Merged ephemeral node UI (`fitHeight`, `minSize`, `resizable`, `tint`, `slotDecorations`)                    |
| `Selection`          | `workspace` | `false`   | Currently selected `nodeIds` and `groupIds` (read via `WORKSPACE`)                                           |
| `ExecState`          | `node`      | `false`   | Live execution status (`'idle' \| 'executing' \| 'executed' \| 'error'`), timestamps, `durationMs`, `output` |

Additional built-in tokens cover geometry and chrome: `NodeBounds` (`node`, persisted), `GroupBounds` (`group`, persisted), `WidgetMeta` (`node`, ephemeral), `NodePreview` (`node`, ephemeral), `GroupMembers` (`group`, ephemeral), and workspace chrome tokens `AppChrome`, `ActionBar`, and `TopBarBadges` (`workspace`, ephemeral).

### Built-In Resources (8 Host Singletons)

Read any resource in any phase via `ctx.resource(Token)`:

| Resource Token | Capabilities                                                                                                      |
| :------------- | :---------------------------------------------------------------------------------------------------------------- |
| `Settings`     | Read/write typed `SettingToken<T>` values (`get`, `getRaw`, `set`); check changes via `ctx.settingChanged(token)` |
| `Models`       | Discover model folders and files (`list(folder)`, `folders()`) — Devon uses this for LoRA autocomplete            |
| `Assets`       | Upload blobs to `'input' \| 'temp'`, build asset URLs (`url`, `assetUrl`), and `fetch` backend routes             |
| `QueueStatus`  | Live queue snapshot (`pending`, `running`, `isExecuting`, `activePromptId`, `activeNodeId`)                       |
| `Toast`        | Show transient notifications (`show({ severity, summary, detail, life })`)                                        |
| `Dialog`       | Open modal dialogs (`open(spec)`), text prompts (`prompt(opts)`), and confirmations (`confirm(opts)`)             |
| `Storage`      | Schema-backed pack-scoped persistent storage (`get`, `set`, `remove`, `list`) via `defineStorage`                 |
| `RemoteConfig` | Runtime environment (`isCloud`, `distribution: 'oss' \| 'cloud' \| 'desktop'`, `apiBaseUrl`, `flags`, `getFlag`)  |

---

## Chapter 3: Change-Detection Discipline & the Cold-Load Union Rule

Scanning every node on a 5,000-node workflow on every tick wastes CPU. Instead, `EcsWorld` maintains a **monotonic `tick` counter** (`ctx.tick`) and records per-component `addedTick`, `changedTick`, and same-tick `removed` sets:

- **`ctx.added(Token)`** — Entities that gained `Token` for the first time on this tick.
- **`ctx.changed(Token)`** — Entities whose `Token` value changed on this tick (structurally equal writes are ignored and do **not** bump `changedTick`).
- **`ctx.removed(Token)`** — Entities that had `Token` removed on this tick (clears automatically on the next tick).
- **`ctx.query({ spec, type, with, without, changed, selected })`** — Filtered entity queries, including `changed: [Widgets]` shorthand.

### The Cold-Load Union Rule

> [!IMPORTANT]
> **Always union `ctx.added(T)` and `ctx.changed(T)` when reconciling components across both fresh workflow loads and live edits.**

Why? When a saved workflow first loads (or a pack registers mid-session and syncs against an existing graph), nodes enter the world as brand-new components (`addedTick === currentTick`). On subsequent user edits, those same components fire `changed(T)` only (`added(T)` is empty). Furthermore, if your system depends on two components (say `Widgets` and `Links`), a node may have `Widgets` added while `Links` changes, or vice versa.

Writing a small helper set guarantees your system never misses a cold-loaded node **or** a live edit:

```ts
function reconcileVideoExportUI(ctx: PresentCtx) {
  const dirty = new Set([
    ...ctx.added(VideoExportSpec.widgets),
    ...ctx.changed(VideoExportSpec.widgets)
  ])

  for (const nodeId of dirty) {
    const w = ctx.get(nodeId, VideoExportSpec.widgets)
    if (!w) continue
    ctx.setWidgetUI(nodeId, 'crf', {
      state: w.format === 'gif' ? 'hidden' : 'visible',
      reason:
        w.format === 'gif' ? 'GIF does not use CRF quantization' : undefined
    })
  }
}
```

When `VideoExportSpec.widgets` is passed to `ctx.added(...)` or `ctx.changed(...)`, the world automatically filters to nodes whose `NodeMeta.type === 'VideoExport'`—so an unrelated node that happens to have a `format` widget never wakes Maya's system.

---

## Chapter 4: Deferred Command Buffer, Preflight & `PendingNodeId`

Systems inside `load` and `edit` do not mutate LiteGraph directly. Instead, they queue structural operations on `ctx.cmd` (`DeferredCommandBuffer`): `spawnNode`, `removeNode`, `setWidgets`, `addInput`, `removeInput`, `connect`, `disconnect`, `setMode`, `setNodeTitle`, `setNodePosition`, `setNodeSize`, `setNodeColors`, `setComponent`, `deleteLegacyProperty`, `spawnGroup`, `fitGroup`, `setGroupNodes`, `notify`, `openDialog`, and `queuePrompt`.

### Deferred Command Buffer & `PendingNodeId` Resolution

```mermaid
sequenceDiagram
  participant Sys as System / Command Handler
  participant Buf as EcsCommandBuffer (ctx.cmd)
  participant Pre as validateCommandBuffer (Preflight)
  participant Host as Host Graph & EcsWorld

  Sys->>Buf: p1 = cmd.spawnNode(VideoExportSpec, { widgets: { format: "mp4" } })
  Buf-->>Sys: PendingNodeId = "pending:1"
  Sys->>Buf: p2 = cmd.spawnNode("PreviewImage")
  Buf-->>Sys: PendingNodeId = "pending:2"
  Sys->>Buf: cmd.connect({ nodeId: p1, slot: 0 }, { nodeId: p2, slot: 0 })
  Sys->>Buf: cmd.setWidgets(p1, { crf: 18 })
  Note over Sys,Buf: System exits -> Runtime drains buffer
  Buf->>Pre: Validate all ops against live snapshot
  alt Any op fails (e.g. NODE_NOT_FOUND, duplicate slot, missing slot)
    Pre-->>Host: { ok: false, code, message } -> FULL ROLLBACK (0 mutations)
  else All ops valid
    Pre-->>Host: { ok: true } -> Resolve "pending:1" & "pending:2" to real NodeIds
    Host->>Host: Commit atomically as 1 Undo Step & advance tick
  end
```

### Honest Tradeoff: Reads After `ctx.cmd.*` See the Pre-Commit Snapshot

Because commands are **deferred**, calling `ctx.cmd.setWidgets(nodeId, { crf: 22 })` does **not** immediately change what `ctx.get(nodeId, VideoExportSpec.widgets)` returns on the next line of the same system:

```ts
// Inside an edit system:
ctx.cmd.setWidgets(nodeId, { crf: 22 })

// Still reads the pre-commit snapshot (e.g. 18), NOT 22!
const current = ctx.get(nodeId, VideoExportSpec.widgets)
```

This is an intentional ECS tradeoff—not a bug:

1. **Deterministic system snapshots:** Every system in the same pass observes the exact same consistent world snapshot, regardless of registration order.
2. **True atomic rollback:** If op #5 fails preflight validation (for instance, referencing a retired `NodeId` or adding a duplicate slot name), ops #1–#4 never touched the graph or the world.
3. **Single undo step:** All ops emitted by a command, action, or edit pass flush together as one ChangeTracker entry.

If you need the newly written value within the same function, keep it in a local variable (`const nextCrf = 22`). Downstream `present` systems automatically see the committed value on the post-flush pass.

### Taro's Smooth Pointer Drags (`coalesceKey` & `defineAction`)

Taro builds custom DOM/Canvas widgets (`widgetRenderers` and `attachedWidgets`) for his 2D SAM point-picker and `ResolutionPad`. Pointer drags fire dozens of updates per second—if each update recorded its own undo entry, `Ctrl+Z` would step backward one pixel at a time.

Proposal D solves this in two complementary ways:

- **Direct widget coalescing:** `binding.setValue(nextVal, { coalesceKey: 'res-pad:drag' })` or `ctx.cmd.setWidgets(id, { width, height }, { coalesceKey: 'res-pad:drag' })` merges consecutive rapid updates with the same key into a single undo entry.
- **Coalesced ECS Actions:** Declare `const DragRegion = defineAction<RegionPayload>('taro:dragRegion', { schema: RegionSchema, coalesce: true })`. When Taro's canvas calls `binding.dispatch(DragRegion, payload)`, the runtime validates the payload against the schema and automatically passes `coalesceKey: 'action:taro:dragRegion'` when flushing the observer's `cmd` buffer.
- **Canvas gesture isolation:** Setting `interaction: { captureDrag: true, captureWheel: true }` on a `WidgetRendererContribution` or `AttachedWidgetContribution` prevents LiteGraph from panning or zooming the canvas while Taro's user drags inside the widget.

---

## Chapter 5: Compile-Time + Runtime Phase Locks

Priya's #1 rule for her Execution Profiler and Workspace Chrome pack is non-negotiable: **live telemetry and UI derivation must never dirty the workflow or trigger a save prompt.**

Proposal D enforces that boundary structurally across both TypeScript and runtime JavaScript:

```mermaid
flowchart TD
  Token{"Component Token\npersist flag"}
  Token -- "persist: true\n(Widgets, Slots, NodeMode,\nGroups, custom saved data)" --> Allowed1["LoadCtx.set() & EditCtx.set()\nAllowed: saved in workflow JSON"]
  Token -- "persist: true" --> Blocked["PresentCtx.set() & ExecCtx.set()\n1. Compile-time TS error\n2. Runtime assertEphemeralToken() throw"]
  Token -- "persist: false\n(ExecState, NodeBadge, Selection,\nAppChrome, custom ephemeral data)" --> Allowed2["All 4 Phases\n(load / edit / present / exec)\nNEVER dirties workflow JSON"]
  Blocked -. "Rare deliberate exception" .-> Escape["PresentCtx.requestEdit(reason, cmd => ...)\nLogged to auditedEdits & flushed\nwith final settle pass (no loops)"]
```

Look closely at the signatures in `src/platform/extApiEcs/types.ts`:

- `LoadCtx.set` and `EditCtx.set` accept `ComponentToken<T, boolean, Target>` (both persisted and ephemeral).
- `PresentCtx.set` and `ExecCtx.set` accept **only** `ComponentToken<T, false, Target>`. Passing `NodeMode`, `Widgets`, `Groups`, or any custom `persist: true` token fails TypeScript compilation on the spot.
- **Zero bypass for plain JS packs:** If an untyped JavaScript pack ignores TypeScript and calls `ctx.set(nodeId, NodeMode, 'mute')` inside a `present` or `exec` system, `assertEphemeralToken()` throws an explicit runtime error (`PresentCtx.set() forbids persisted component "comfy:nodeMode". Use ctx.requestEdit() instead.`) before touching the component store.

### Priya's Profiler in Practice (Zero Dirty Flags)

Priya attaches an `exec` observer and a `present` system to display per-node timing badges and a live top-bar summary:

```ts
const profilerPack = defineExtension({
  id: 'priya:exec-profiler',
  components: [ProfileTiming],
  observers: [
    observe('execution:nodeExecuted', (ev, ctx) => {
      const exec = ctx.get(ev.nodeId, ExecState)
      const ms = exec?.durationMs ?? 0
      const prev = ctx.get(ev.nodeId, ProfileTiming)

      ctx.set(ev.nodeId, ProfileTiming, {
        lastMs: ms,
        runs: (prev?.runs ?? 0) + 1
      })
      ctx.setBadge(ev.nodeId, 'timing', {
        text: `${ms}ms`,
        tone: ms > 2000 ? 'warn' : 'ok',
        slot: 'header',
        priority: 20
      })
    })
  ],
  systems: {
    present: [
      (ctx) => {
        const status = ctx.resource(QueueStatus)
        ctx.setAppChrome({
          topBarBadges: [
            {
              id: 'queue-state',
              text: status.isExecuting ? `Running (${status.running})` : 'Idle',
              tone: status.isExecuting ? 'info' : 'neutral'
            }
          ]
        })
      }
    ]
  }
})
```

Every write in Priya's pack targets `persist: false` state (`ProfileTiming`, `NodeBadge`, `AppChrome`). The workflow remains completely clean.

### The Audited Escape Hatch: `present.requestEdit()`

Occasionally a presentation check detects a genuine persisted repair that cannot wait for a user click (for example, reconciling a stale backend-reported state flag). Instead of weakening `PresentCtx`, the host exposes `ctx.requestEdit(reason, (cmd) => { ... })`:

1. Every invocation is recorded in `runtime.getDiagnostics().auditedEdits` with `{ packId, reason, tick, timestamp }`.
2. Queued requests flush through `validateCommandBuffer` and `applyCommandBufferToGraph` with `{ label: 'ECS Audited Present Edit', recordUndo: true }`.
3. The host then runs a final settle `present` pass with `requestEdit` **disabled** so a presentation system can never enter an infinite edit loop.

---

## Chapter 6: When 25 Packs Share One Canvas (The 5 Host Overlap Rules)

Real ComfyUI workspaces load Maya's video pack, Devon's LoRA tools, Taro's canvas widgets, Priya's profiler, and twenty community packs at once. Rather than letting "last pack to load wins" decide the UI, the ECS host owns **five deterministic overlap rules**:

```mermaid
flowchart TD
  subgraph R1["1. Monotone Visibility Lattice"]
    V["visible (0)"] --> D["disabled (1)"] --> H["hidden (2)"]
  end
  subgraph R2["2. Pack-Keyed Multi-Badge Tray"]
    B1["(priya:profiler, 'timing') -> 142ms"]
    B2["(devon:lora, 'lora-count') -> 3 LoRAs"]
  end
  subgraph R3["3. Async Staged Prompt Pipeline"]
    S1["1. prepare"] --> S2["2. expand"] --> S3["3. template"]
  end
  subgraph R4["4. Local-Only 4-Pass Mutators"]
    M1["EditCtx.source === 'local'"] --> M2["MAX_LOCAL_EDIT_PASSES = 4"]
  end
  subgraph R5["5. Completions & Keymap"]
    C1["Completions: Fan-out + label dedup + priority rank"]
    K1["Keymap: Single winner per scope + KeybindingConflict log"]
  end
```

1. **Monotone Visibility Lattice (`hidden > disabled > visible`):**
   When Maya's pack calls `ctx.setWidgetUI(id, 'crf', { state: 'hidden', reason: 'GIF format' })` and another pack sets `'visible'` or `'disabled'`, **`hidden` always wins** regardless of load or write order (and `disabled` always dominates `visible`). Widget `normalize` functions chain deterministically in ascending `packId` order. Node-level presentation (`ctx.setNodeUI`) reduces cleanly too: `fitHeight` (OR), `hideOutputImages` (OR), `resizable` (AND), `minSize` (component-wise max), and `slotDecorations` (union).

2. **Pack-Keyed Multi-Badge Tray:**
   Calling `ctx.setBadge(nodeId, 'status', spec)` from `PresentCtx` or `ExecCtx` writes to the composite key `${packId}:${badgeId}`. Priya's timing badge and Devon's LoRA badge sit side by side—even if both name their badge `'status'`—sorted deterministically by `(slot, priority, packId, badgeId)`. Unregistering one pack clears only its own badges.

3. **Async Staged Prompt Pipeline (`prepare` → `expand` → `template`):**
   Devon's `<lora:` prompt expander registers in `stage: 'expand'`, while an async media uploader registers in `stage: 'prepare'` and a filename template resolver runs in `stage: 'template'`. The host executes all matching `promptTransforms` in strict `(stage, order ?? 0, packId, id)` order. Returning `abortPrompt(reason)` (or calling `ctx.abortPrompt(reason)`) cleanly cancels queueing as a value without throwing uncaught exceptions; unexpected pack errors and non-JSON return values are caught and isolated so peer transforms keep running.

4. **Local-Only 4-Pass Bounded Slot Mutators:**
   Maya's `SmartSwitch` edit system appends a spare input slot whenever all existing inputs are connected, and trims extra trailing empty slots when disconnected. By guarding on `if (ctx.source !== 'local') return`, Maya ensures her mutator **never** fires on `'load'` or `'remote'` CRDT syncs (eliminating cross-peer echo loops). If two packs ever disagree and ping-pong a graph edit on local commits, the host halts re-entry after **`MAX_LOCAL_EDIT_PASSES` (4 passes)** and logs a diagnostic warning.

5. **Fan-Out Completions + Single-Winner Keymap:**
   - **Completions (`completions`):** When Devon's LoRA pack and a second wildcard pack both register `triggers: ['<lora:']`, the host fans out to all matching providers in parallel, ranks results by provider priority, and deduplicates by `label` (keeping the higher-priority item).
   - **Keybindings (`keybindings`):** Shortcuts are normalized into canonical modifier order (`Control+Up` and `Ctrl+ArrowUp` both normalize to `ctrl+arrowup`). For any overlapping scope (`'global'`, `'canvas'`, `'editor'`), the host elects **one highest-priority winner**, executes only that handler, and records every shadowed pack in `registries.getKeybindingConflicts()` (plus a console warning). If the winner unloads, the next claimant promotes automatically.

---

## Where to Go Next

- **[1-Page Mental Model & Cheat Sheet](./mental-model-cheat-sheet.md)** — 12-row V1 → Bevy ECS translation table, phase capability matrix, and the 4 common ECS gotchas to watch out for.
- **[Custom Node Recipes Cookbook](./recipes.md)** — Copy-paste TypeScript recipes for Maya, Devon, Taro, and Priya's real extension patterns.
- **Source & Verification Suite:** Inspect the contract in [`src/platform/extApiEcs/types.ts`](../../../src/platform/extApiEcs/types.ts), canonical tokens in [`src/platform/extApiEcs/tokens.ts`](../../../src/platform/extApiEcs/tokens.ts), and unit tests in [`src/platform/extApiEcs/__tests__/`](../../../src/platform/extApiEcs/__tests__/).
