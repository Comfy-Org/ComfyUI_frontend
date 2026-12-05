# Custom Node Recipes Cookbook (Bevy-Inspired ECS Extension API)

Every recipe below solves a recurring frontend task from real ComfyUI custom-node packs. Each one follows **Maya** _(hobbyist)_, **Devon** _(power-pack maintainer)_, **Taro** _(prompt & UI specialist)_, or **Priya** _(core & cloud engineer)_ and uses the exact live `@comfyorg/ext-ecs` signatures from `src/platform/extApiEcs/`.

> New to the mental model? Start with **[The Bevy-Inspired ECS Extension API Guide](./README.md)** or grab the **[1-Page Cheat Sheet](./mental-model-cheat-sheet.md)**.

## Quick Index

|  #  | Recipe                                                                                                                                                                  | Persona      | Primary APIs                                                                                                          |
| :-: | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------- | :-------------------------------------------------------------------------------------------------------------------- |
|  1  | [Hide or Disable Widgets Conditionally](#recipe-1-hide-or-disable-widgets-conditionally)                                                                                | Maya         | `defineNodeSpec`, `systems.present`, `Links`, `ctx.setWidgetUI`, `ctx.setNodeUI`                                      |
|  2  | [Snap or Clamp Widget Values](#recipe-2-snap-or-clamp-widget-values)                                                                                                    | Maya         | `setWidgetUI({ normalize })`, `systems.edit`, `ctx.added` / `ctx.changed`, `ctx.cmd.setWidgets`                       |
|  3  | [Grow & Prune Dynamic Trailing Input Slots](#recipe-3-grow--prune-dynamic-trailing-input-slots)                                                                         | Maya         | `systems.edit` (`source === 'local'`), `Slots`, `Links`, `ctx.cmd.addInput` / `removeInput`, `systems.load`           |
|  4  | [Build a Custom Interactive 2D Widget Renderer](#recipe-4-build-a-custom-interactive-2d-widget-renderer)                                                                | Taro         | `widgetRenderers`, `defineAction(..., { coalesce: true })`, `binding.getSiblingValue`, `ctx.setNodeUI`                |
|  5  | [Add Context Menu Actions & Atomic Multi-Node Edits](#recipe-5-add-context-menu-actions--atomic-multi-node-edits)                                                       | Devon        | `defineCommand`, `menus`, `Links`, `ctx.cmd.setMode`, `ctx.cmd.notify`, `Selection`, `WORKSPACE`                      |
|  6  | [Persist Pack-Owned Metadata & Migrate Legacy Workflows](#recipe-6-persist-pack-owned-metadata--migrate-legacy-workflows)                                               | Maya         | `defineComponent({ persist: true, migrateLegacy })`, `LegacyProperties`, `ctx.cmd.deleteLegacyProperty`, `setBadge`   |
|  7  | [Show Live Execution Timing Badges Without Dirtying Workflows](#recipe-7-show-live-execution-timing-badges-without-dirtying-workflows)                                  | Priya        | `defineSetting`, `observe('execution:*')`, `ExecState`, `ExecCtx`, `ctx.setBadge`                                     |
|  8  | [Add Prompt Autocomplete, Token-Weight Keybindings & Settings](#recipe-8-add-prompt-autocomplete-token-weight-keybindings--settings)                                    | Devon        | `defineSetting`, `completions`, `Models`, `keybindings` (`applyText`), `ctx.settingChanged`                           |
|  9  | [Attach a Non-Serialized Companion Preview Widget](#recipe-9-attach-a-non-serialized-companion-preview-widget)                                                          | Taro         | `defineComponent({ persist: false })`, `attachedWidgets`, `binding.getComponent`, `observe('execution:nodeExecuted')` |
| 10  | [Transform Prompts Across Async Stages & Abort Safely](#recipe-10-transform-prompts-across-async-stages--abort-safely)                                                  | Devon        | `promptTransforms` (`prepare` / `expand` / `template`), `ctx.assets.upload`, `abortPrompt`                            |
| 11  | [Reset Stale Persisted State & Audit Present-Phase Edits](#recipe-11-reset-stale-persisted-state--audit-present-phase-edits)                                            | Priya        | `systems.load`, `ctx.requestEdit`, `ExecState`, `ctx.setAppChrome` / `AppChrome`, `RemoteConfig`, `QueueStatus`       |
| 12  | [Double-Click, File Drop, Workflow Import, Connection Veto & Custom Type Colors](#recipe-12-double-click-file-drop-workflow-import-connection-veto--custom-type-colors) | Taro & Devon | `doubleClickHandlers`, `dropHandlers`, `importHandlers`, `connectionValidators`, `Storage`, `ctx.setSlotDecoration`   |

---

## Recipe 1: Hide or Disable Widgets Conditionally

**Persona:** Maya · **When to use this:** A widget only applies to certain modes or formats (e.g., hiding `crf` on GIF exports, disabling `loop_count` on MP4, or disabling a widget while an incoming wire overrides it).

```ts
import { registerEcsExtension } from '@/platform/extApiEcs'
import { t } from '@/platform/extApiEcs/schema'
import {
  Links,
  defineExtension,
  defineNodeSpec,
  defineSetting
} from '@/platform/extApiEcs/tokens'

// Phantom-typed NodeSpec: querying `{ spec: VideoExport }` narrows widget reads & writes.
const VideoExport = defineNodeSpec('VideoExport', {
  format: t.enum(['mp4', 'gif', 'webp'], { default: 'mp4' }),
  crf: t.number({ min: 0, max: 51, default: 19 }),
  loop_count: t.number({ min: 0, max: 100, default: 0 })
})

const SmartControls = defineSetting('mayaVideo:smartControls', {
  name: 'Hide incompatible codec widgets',
  category: ['MayaVideo', 'UI'],
  schema: t.boolean(),
  defaultValue: true
})

registerEcsExtension(
  defineExtension({
    id: 'maya:video-export',
    settings: [SmartControls],
    systems: {
      present: [
        (ctx) => {
          if (!ctx.setting(SmartControls)) return

          for (const id of ctx.query({ spec: VideoExport })) {
            const widgets = ctx.get(id, VideoExport.widgets)
            if (!widgets) continue

            // Guard: if `crf` is driven by a connected input wire, disable the inline control.
            const incoming = ctx.get(id, Links)?.incoming ?? []
            const crfLinked = incoming.some((link) => link.targetSlot === 'crf')

            ctx.setWidgetUI(
              id,
              'crf',
              widgets.format === 'gif'
                ? { state: 'hidden', reason: 'GIF does not use CRF' }
                : crfLinked
                  ? { state: 'disabled', reason: 'Driven by incoming wire' }
                  : { state: 'visible' }
            )

            ctx.setWidgetUI(
              id,
              'loop_count',
              widgets.format === 'mp4'
                ? { state: 'disabled', reason: 'MP4 does not support looping' }
                : { state: 'visible' }
            )

            ctx.setNodeUI(id, {
              minSize: [320, 220],
              resizable: true,
              fitHeight: true
            })
          }
        }
      ]
    }
  })
)
```

**Why it's shaped this way:**

- `present` runs automatically on load and after every edit, and it is compile-time locked to ephemeral UI state—`widgets_values` is never mutated, so positional workflow restore stays safe across reload and undo.
- Multiple packs targeting the same widget merge through the **monotone visibility lattice (`hidden > disabled > visible`)**, regardless of registration or write order.
- Node presentation patches also merge deterministically across packs (`fitHeight` via OR, `resizable` via AND, `minSize` via component-wise `max`).

---

## Recipe 2: Snap or Clamp Widget Values

**Persona:** Maya · **When to use this:** A user enters `530` into a `width` field and your model requires multiples of `64` (`512`)—and you also want pasted or cross-widget edits (`lock_aspect`) reconciled cleanly without creating undo traps.

```ts
import { registerEcsExtension } from '@/platform/extApiEcs'
import { t } from '@/platform/extApiEcs/schema'
import {
  Widgets,
  defineExtension,
  defineNodeSpec
} from '@/platform/extApiEcs/tokens'

const ResolutionPad = defineNodeSpec('ResolutionPad', {
  width: t.number({ min: 64, max: 2048, default: 512 }),
  height: t.number({ min: 64, max: 2048, default: 512 }),
  lock_aspect: t.boolean({ default: false })
})

const snap64 = (raw: unknown): number | undefined => {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined
  return Math.max(64, Math.min(2048, Math.round(raw / 64) * 64))
}

registerEcsExtension(
  defineExtension({
    id: 'maya:resolution-snap',
    systems: {
      // 1. Input-time normalizer: runs pre-commit so 530 -> 512 is ONE undo step.
      present: [
        (ctx) => {
          for (const id of ctx.query({ spec: ResolutionPad })) {
            ctx.setWidgetUI(id, 'width', {
              normalize: (raw) => snap64(raw) ?? raw
            })
            ctx.setWidgetUI(id, 'height', {
              normalize: (raw) => snap64(raw) ?? raw
            })
          }
        }
      ],

      // 2. Edit-phase reconciliation: catches newly added/pasted nodes & cross-widget locks.
      edit: [
        (ctx) => {
          if (ctx.source !== 'local') return
          const touched = new Set([
            ...ctx.added(Widgets),
            ...ctx.changed(Widgets)
          ])

          for (const id of ctx.query({ spec: ResolutionPad })) {
            if (!touched.has(id)) continue
            const w = ctx.get(id, ResolutionPad.widgets)
            if (!w) continue

            const nextWidth = snap64(w.width) ?? 512
            const nextHeight = w.lock_aspect
              ? nextWidth
              : (snap64(w.height) ?? 512)

            if (nextWidth !== w.width || nextHeight !== w.height) {
              ctx.cmd.setWidgets(id, {
                width: nextWidth,
                height: nextHeight
              })
            }
          }
        }
      ]
    }
  })
)
```

**Why it's shaped this way:**

- `setWidgetUI(..., { normalize })` runs before commit via `normalizeEcsWidgetValue`, so interactive typing (`530 → 512`) lands in a single undo entry and chains across packs in deterministic ascending `packId` order.
- Guarding `systems.edit` with `ctx.source === 'local'` and filtering by `ctx.added(Widgets)` / `ctx.changed(Widgets)` enforces cross-widget invariants on local/pasted edits without fighting `'remote'` sync or workflow `'load'`.
- Because `id` comes from `ctx.query({ spec: ResolutionPad })`, `ctx.cmd.setWidgets(id, { ... })` type-checks widget names and value types at compile time.

---

## Recipe 3: Grow & Prune Dynamic Trailing Input Slots

**Persona:** Maya · **When to use this:** A switch, router, or batch-merge node keeps exactly one spare unconnected `input_N` slot at the bottom and prunes redundant empty trailing slots.

```ts
import { registerEcsExtension } from '@/platform/extApiEcs'
import { Links, Slots, defineExtension } from '@/platform/extApiEcs/tokens'
import type {
  DeferredCommandBuffer,
  NodeId,
  WorldReader
} from '@/platform/extApiEcs/types'

function reconcileTrailingInputs(
  world: WorldReader,
  cmd: Pick<DeferredCommandBuffer, 'addInput' | 'removeInput'>,
  id: NodeId
): void {
  const inputs = world.get(id, Slots)?.inputs ?? []
  const dyn = inputs.filter((slot) => /^input_\d+$/.test(slot.name))

  if (dyn.length === 0 || dyn.every((slot) => slot.isConnected)) {
    cmd.addInput(id, {
      name: `input_${dyn.length + 1}`,
      type: '*'
    })
    return
  }

  let tail = dyn.length - 1
  while (tail > 0 && !dyn[tail].isConnected && !dyn[tail - 1].isConnected) {
    cmd.removeInput(id, dyn[tail].name)
    tail -= 1
  }
}

registerEcsExtension(
  defineExtension({
    id: 'maya:dynamic-switch',
    systems: {
      // Reconcile once on workflow load without recording an undo entry.
      load: [
        (ctx) => {
          for (const id of ctx.query({ type: 'SmartSwitch' })) {
            reconcileTrailingInputs(ctx, ctx.cmd, id)
          }
        }
      ],

      // React only to local link/slot edits; ignores 'remote' and 'load'.
      edit: [
        (ctx) => {
          if (ctx.source !== 'local') return
          const touched = new Set([...ctx.added(Slots), ...ctx.changed(Links)])

          for (const id of ctx.query({ type: 'SmartSwitch' })) {
            if (touched.has(id)) {
              reconcileTrailingInputs(ctx, ctx.cmd, id)
            }
          }
        }
      ]
    }
  })
)
```

**Why it's shaped this way:**

- Separating `systems.load` (flushed with `recordUndo: false`) from `systems.edit` (`ctx.source === 'local'`) ensures opening an older workflow heals missing spare slots silently while live wiring records clean undo steps and never echoes `'remote'` edits.
- Local follow-up edit passes are bounded by the host's **4-pass re-entry cap** (`MAX_LOCAL_EDIT_PASSES = 4`): if two competing extensions oscillate by adding and removing the same slot, the runtime halts the loop cleanly and logs a warning instead of freezing the UI.

---

## Recipe 4: Build a Custom Interactive 2D Widget Renderer

**Persona:** Taro · **When to use this:** Your node needs an interactive 2D control—an XY pad, spline editor, or point picker—that reads sibling widgets, reacts to theme changes, coalesces drag undo entries, and prevents the canvas from panning while dragging.

```ts
import { registerEcsExtension } from '@/platform/extApiEcs'
import { t } from '@/platform/extApiEcs/schema'
import {
  defineAction,
  defineExtension,
  observe
} from '@/platform/extApiEcs/tokens'
import type {
  NodeId,
  ThemeTokens,
  WidgetValue
} from '@/platform/extApiEcs/types'

const NodeIdSchema = t.custom<NodeId>(
  (raw): raw is NodeId => typeof raw === 'string' && raw.length > 0
)

const SetXYPoint = defineAction('taro:setXYPoint', {
  coalesce: true,
  schema: t.object({
    nodeId: NodeIdSchema,
    x: t.number({ min: 0, max: 1 }),
    y: t.number({ min: 0, max: 1 })
  })
})

function readPoint(raw: WidgetValue): { x: number; y: number } {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const rec = raw as Record<string, unknown>
    if (typeof rec.x === 'number' && typeof rec.y === 'number') {
      return { x: rec.x, y: rec.y }
    }
  }
  return { x: 0.5, y: 0.5 }
}

registerEcsExtension(
  defineExtension({
    id: 'taro:xy-pad',
    actions: [SetXYPoint],
    observers: [
      observe('action', SetXYPoint, ({ cmd, payload }) => {
        // Coalesces rapid pointermove drags into one Ctrl+Z entry per node.
        cmd.setWidgets(
          payload.nodeId,
          { coords: { x: payload.x, y: payload.y } },
          { coalesceKey: `xy:${payload.nodeId}` }
        )
      })
    ],
    systems: {
      present: [
        (ctx) => {
          for (const id of ctx.query({ type: 'XYMotionTarget' })) {
            ctx.setNodeUI(id, {
              minSize: [260, 220],
              hideOutputImages: true
            })
          }
        }
      ]
    },
    widgetRenderers: [
      {
        widgetType: 'XY_PAD',
        sizing: { minHeight: 140, grow: true },
        // Declarative drag & wheel isolation — no canvas monkey-patching.
        interaction: { captureDrag: true, captureWheel: true },
        defaultValue: { x: 0.5, y: 0.5 },
        render(container, binding, signal) {
          const pad = document.createElement('div')
          pad.style.height = '132px'
          pad.style.position = 'relative'
          pad.style.cursor = 'crosshair'
          pad.style.borderRadius = '6px'

          const dot = document.createElement('div')
          dot.style.width = '10px'
          dot.style.height = '10px'
          dot.style.borderRadius = '50%'
          dot.style.position = 'absolute'
          dot.style.transform = 'translate(-50%, -50%)'
          pad.append(dot)

          const applyTheme = (theme: ThemeTokens) => {
            pad.style.background = theme.surface
            pad.style.border = `1px solid ${theme.border}`
            dot.style.background = theme.accent
          }

          const redraw = (val: WidgetValue) => {
            const pt = readPoint(val)
            const snap = Boolean(binding.getSiblingValue('snap_grid'))
            dot.style.left = `${(pt.x * 100).toFixed(1)}%`
            dot.style.top = `${(pt.y * 100).toFixed(1)}%`
            pad.title = `${pt.x.toFixed(2)}, ${pt.y.toFixed(2)}${snap ? ' (grid)' : ''}`
          }

          pad.addEventListener(
            'pointermove',
            (event) => {
              if (event.buttons !== 1) return
              const rect = pad.getBoundingClientRect()
              const rawX = Math.min(
                1,
                Math.max(0, (event.clientX - rect.left) / rect.width)
              )
              const rawY = Math.min(
                1,
                Math.max(0, (event.clientY - rect.top) / rect.height)
              )
              const snap = Boolean(binding.getSiblingValue('snap_grid'))
              const x = snap
                ? Math.round(rawX * 10) / 10
                : Number(rawX.toFixed(3))
              const y = snap
                ? Math.round(rawY * 10) / 10
                : Number(rawY.toFixed(3))
              binding.dispatch(SetXYPoint, { nodeId: binding.nodeId, x, y })
            },
            { signal }
          )

          const stopChange = binding.onChange(redraw)
          const stopTheme = binding.onThemeChange(applyTheme)
          signal.addEventListener(
            'abort',
            () => {
              stopChange()
              stopTheme()
              pad.remove()
            },
            { once: true }
          )

          applyTheme(binding.theme)
          redraw(binding.getValue())
          container.append(pad)
        }
      }
    ]
  })
)
```

**Why it's shaped this way:**

- `defineAction(..., { coalesce: true })` validates payloads against `schema` and pairs with `coalesceKey` so hundreds of `pointermove` frames collapse into a single undo entry (host widget handles from `createEcsWidgetBinding` also expose `binding.dispatchAction(action, payload, { coalesceKey })` and `binding.setValue(value, { coalesceKey })`).
- `binding.getSiblingValue('snap_grid')` reads sibling widget state without coupling to graph internals, and `binding.onThemeChange` keeps custom DOM/SVG controls synced with light/dark themes.
- Every DOM listener and subscription cleans up automatically when `signal` aborts on node unmount or pack hot-reload.

---

## Recipe 5: Add Context Menu Actions & Atomic Multi-Node Edits

**Persona:** Devon · **When to use this:** Adding right-click menu items and reusable commands that traverse the graph (e.g., bypassing an entire downstream chain) and commit all mutations in one atomic, rollback-safe undo step.

```ts
import { registerEcsExtension } from '@/platform/extApiEcs'
import {
  Links,
  NodeMode,
  Selection,
  WORKSPACE,
  defineCommand,
  defineExtension
} from '@/platform/extApiEcs/tokens'
import type {
  DeferredCommandBuffer,
  NodeId,
  WorldReader
} from '@/platform/extApiEcs/types'

const BypassDownstreamCmd = defineCommand('devon:bypassDownstream', {
  label: 'Toggle Bypass on Downstream Chain',
  icon: 'pi-ban'
})

function collectDownstream(
  world: WorldReader,
  seeds: readonly NodeId[]
): NodeId[] {
  const visited = new Set<NodeId>(seeds)
  const queue = [...seeds]

  while (queue.length > 0) {
    const current = queue.shift()!
    const outgoing = world.get(current, Links)?.outgoing ?? []
    for (const link of outgoing) {
      if (!visited.has(link.targetId)) {
        visited.add(link.targetId)
        queue.push(link.targetId)
      }
    }
  }

  return [...visited]
}

function toggleBypassChain(
  world: WorldReader,
  cmd: DeferredCommandBuffer,
  seeds: readonly NodeId[]
): void {
  const targets = collectDownstream(world, seeds)
  if (targets.length === 0) return

  const allBypassed = targets.every(
    (id) => world.get(id, NodeMode) === 'bypass'
  )
  const nextMode = allBypassed ? 'always' : 'bypass'

  for (const id of targets) {
    cmd.setMode(id, nextMode)
  }
  cmd.notify({
    severity: 'info',
    summary: `${nextMode === 'bypass' ? 'Bypassed' : 'Restored'} ${targets.length} node(s)`
  })
}

registerEcsExtension(
  defineExtension({
    id: 'devon:graph-ops',
    commands: [
      {
        token: BypassDownstreamCmd,
        run({ world, cmd }) {
          const selected = world.get(WORKSPACE, Selection)?.nodeIds ?? []
          toggleBypassChain(world, cmd, selected)
        }
      }
    ],
    menus: [
      {
        target: 'node',
        items: [
          {
            id: 'bypass-downstream',
            label: BypassDownstreamCmd.label,
            icon: BypassDownstreamCmd.icon,
            group: 'Devon Tools',
            order: 10,
            when: ({ nodeId }) => nodeId !== undefined,
            run({ world, cmd, nodeId }) {
              if (!nodeId) return
              toggleBypassChain(world, cmd, [nodeId])
            }
          }
        ]
      }
    ]
  })
)
```

**Why it's shaped this way:**

- All commands queued onto `cmd` during a menu or command callback are **preflight-validated** before touching the graph: if any op references a deleted node or invalid slot, the entire buffer rolls back atomically instead of leaving half the chain bypassed.
- Valid batches flush inside a single `runUndoTransaction`, so bypassing 15 downstream nodes reverts in **one** `Ctrl+Z`.
- Menu actions from competing packs sort deterministically by `(group, packId, order, id)`.

---

## Recipe 6: Persist Pack-Owned Metadata & Migrate Legacy Workflows

**Persona:** Maya · **When to use this:** Saving pack-owned per-node metadata (like a preset ID or pin flag) inside workflow JSON, lazily migrating older V1 `node.properties` fields, cleaning up legacy keys on load, and surfacing the metadata as a badge.

```ts
import { registerEcsExtension } from '@/platform/extApiEcs'
import { t } from '@/platform/extApiEcs/schema'
import {
  LegacyProperties,
  defineExtension,
  defineComponent
} from '@/platform/extApiEcs/tokens'

const PresetMeta = defineComponent('maya:presetMeta', {
  target: 'node',
  persist: true,
  schema: t.object({
    presetId: t.string(),
    pinned: t.boolean()
  }),
  // Runs lazily during graph sync only when `__extEcs['maya:presetMeta']` is absent.
  migrateLegacy: (legacy) =>
    typeof legacy.maya_preset === 'string'
      ? { presetId: legacy.maya_preset, pinned: false }
      : undefined
})

registerEcsExtension(
  defineExtension({
    id: 'maya:presets',
    components: [PresetMeta],
    systems: {
      // Remove legacy V1 property keys once migrated so re-saved workflows stay clean.
      load: [
        (ctx) => {
          for (const id of ctx.query({ with: [PresetMeta] })) {
            const legacy = ctx.get(id, LegacyProperties)
            if (legacy && 'maya_preset' in legacy) {
              ctx.cmd.deleteLegacyProperty(id, 'maya_preset')
            }
          }
        }
      ],

      // Project persisted metadata into an ephemeral header badge.
      present: [
        (ctx) => {
          for (const id of ctx.query({ with: [PresetMeta] })) {
            const meta = ctx.get(id, PresetMeta)
            if (!meta) continue
            ctx.setBadge(id, 'preset', {
              text: meta.pinned ? `📌 ${meta.presetId}` : meta.presetId,
              tone: meta.pinned ? 'active' : 'neutral',
              slot: 'header',
              priority: 5
            })
          }
        }
      ]
    }
  })
)
```

**Why it's shaped this way:**

- Persisted components live in a host-managed namespace (`node.properties.__extEcs[componentId]`), preventing collisions with other packs or core LiteGraph properties.
- `migrateLegacy` runs once when the new component is absent and validates its output against `t.object(...)` before storing; `systems.load` then deletes obsolete `LegacyProperties` keys with `recordUndo: false`.

---

## Recipe 7: Show Live Execution Timing Badges Without Dirtying Workflows

**Persona:** Priya · **When to use this:** Displaying live per-node execution status (`…`) and duration (`142ms`) during a prompt run—with a user setting toggle and guaranteed zero workflow dirtiness.

```ts
import { registerEcsExtension } from '@/platform/extApiEcs'
import { t } from '@/platform/extApiEcs/schema'
import {
  ExecState,
  defineExtension,
  defineSetting,
  observe
} from '@/platform/extApiEcs/tokens'

const ShowTimingBadges = defineSetting('priya:showTimingBadges', {
  name: 'Show per-node execution timing badges',
  category: ['Performance', 'Profiler'],
  schema: t.boolean(),
  defaultValue: true
})

registerEcsExtension(
  defineExtension({
    id: 'priya:exec-profiler',
    settings: [ShowTimingBadges],
    observers: [
      observe('execution:start', (_payload, ctx) => {
        for (const id of ctx.query()) {
          ctx.setBadge(id, 'timing', null)
        }
      }),

      observe('execution:nodeExecuting', ({ nodeId }, ctx) => {
        if (!ctx.setting(ShowTimingBadges)) return
        ctx.setBadge(nodeId, 'timing', {
          text: '…',
          tone: 'active',
          slot: 'header',
          priority: 10
        })
      }),

      observe('execution:nodeExecuted', ({ nodeId, output }, ctx) => {
        if (!ctx.setting(ShowTimingBadges)) return
        const execState = ctx.get(nodeId, ExecState)
        const durationMs =
          typeof output.duration_ms === 'number'
            ? Math.round(output.duration_ms)
            : Math.round(execState?.durationMs ?? 0)

        ctx.setBadge(nodeId, 'timing', {
          text: `${durationMs}ms`,
          tone: durationMs > 1000 ? 'warn' : 'ok',
          slot: 'header',
          priority: 10
        })
      })
    ]
  })
)
```

**Why it's shaped this way:**

- Execution observers receive **`ExecCtx`**, which is compile-time locked to ephemeral (`persist: false`) components and badge/preview helpers—passing a persisted token like `NodeMode` to `ctx.set(...)` is a TypeScript error and is also rejected at runtime, so runs never dirty the user's workflow or touch the undo stack.
- Badges are stored in a **pack-keyed multi-badge tray** (`(packId, badgeId)`) sorted by `(slot, priority, packId, badgeId)`, so timing, VRAM, and cache badges from separate packs render side by side without clobbering one another.

---

## Recipe 8: Add Prompt Autocomplete, Token-Weight Keybindings & Settings

**Persona:** Devon · **When to use this:** Providing `<lora:` autocomplete in multiline prompt widgets alongside a configurable `Ctrl+ArrowUp` token-weight shortcut that coexists safely with other prompt packs.

```ts
import { registerEcsExtension } from '@/platform/extApiEcs'
import { t } from '@/platform/extApiEcs/schema'
import {
  Models,
  defineExtension,
  defineSetting
} from '@/platform/extApiEcs/tokens'

const WeightDelta = defineSetting('devon:weightDelta', {
  name: 'Ctrl+Up token weight increment',
  category: ['Devon', 'Prompt'],
  schema: t.number({ min: 0.01, max: 0.5, step: 0.01 }),
  defaultValue: 0.05
})

let currentWeightDelta = WeightDelta.defaultValue

registerEcsExtension(
  defineExtension({
    id: 'devon:prompt-assist',
    settings: [WeightDelta],
    systems: {
      // Keep local setting snapshot synced without touching global state.
      present: [
        (ctx) => {
          if (ctx.settingChanged(WeightDelta)) {
            currentWeightDelta = ctx.setting(WeightDelta)
          }
        }
      ]
    },
    completions: [
      {
        id: 'lora-tags',
        triggers: ['<lora:'],
        inputTypes: ['STRING'],
        async provide(request, world, signal) {
          const start = request.text
            .slice(0, request.cursor)
            .lastIndexOf(request.trigger)
          if (start < 0 || signal.aborted) return []

          const needle = request.text
            .slice(start + request.trigger.length, request.cursor)
            .toLowerCase()
          const loras = await world.resource(Models).list('loras')
          if (signal.aborted) return []

          return loras
            .filter((file) => !needle || file.toLowerCase().includes(needle))
            .map((file) => {
              const alias = file.replace(/\.[^.]+$/, '')
              return {
                label: alias,
                insertText: `<lora:${alias}:1.0>`,
                detail: 'LoRA',
                replaceRange: [start, request.cursor] as const
              }
            })
        }
      }
    ],
    keybindings: [
      {
        id: 'token-weight-up',
        shortcut: 'Ctrl+ArrowUp',
        scope: 'editor',
        inputTypes: ['STRING'],
        applyText({ text, selectionStart, selectionEnd }) {
          if (selectionEnd <= selectionStart) return undefined
          const selected = text.slice(selectionStart, selectionEnd)
          const weight = Number((1 + currentWeightDelta).toFixed(2))
          const wrapped = `(${selected}:${weight})`
          return {
            text:
              text.slice(0, selectionStart) +
              wrapped +
              text.slice(selectionEnd),
            selectionStart,
            selectionEnd: selectionStart + wrapped.length
          }
        }
      }
    ]
  })
)
```

**Why it's shaped this way:**

- **Fan-out merge for completions:** when multiple packs register `<lora:` providers, the host queries them in parallel, ranks items by `(priority desc, packId, label)`, and deduplicates by `label`.
- **Single-winner keymap for `keybindings`:** shortcut aliases (`Ctrl+Up`, `Control+ArrowUp`) normalize to `ctrl+arrowup`; if two packs claim the same editor combo, one deterministic winner runs and the conflict is surfaced in diagnostics rather than double-wrapping the user's prompt.

---

## Recipe 9: Attach a Non-Serialized Companion Preview Widget

**Persona:** Taro · **When to use this:** Mounting a live preview box (like rendered text or diagnostics output) onto existing node types without adding a Python input or shifting serialized `widgets_values` indices.

```ts
import { registerEcsExtension } from '@/platform/extApiEcs'
import { t } from '@/platform/extApiEcs/schema'
import {
  defineComponent,
  defineExtension,
  observe
} from '@/platform/extApiEcs/tokens'

const LivePreview = defineComponent('taro:livePreview', {
  target: 'node',
  persist: false, // Ephemeral: writable in ExecCtx, never saved to workflow JSON.
  schema: t.object({
    text: t.string(),
    updatedAt: t.number()
  })
})

registerEcsExtension(
  defineExtension({
    id: 'taro:companion-preview',
    components: [LivePreview],
    observers: [
      observe(
        'execution:nodeExecuted',
        ({ nodeId, nodeType, at, output }, ctx) => {
          if (nodeType !== 'PreviewAny' && nodeType !== 'SaveText') return
          const text = Array.isArray(output.text)
            ? output.text.map(String).join('\n')
            : String(output.text ?? '')

          ctx.set(nodeId, LivePreview, {
            text,
            updatedAt: at ?? Date.now()
          })
        }
      )
    ],
    attachedWidgets: [
      {
        id: 'live-text-preview',
        nodeTypes: ['PreviewAny', 'SaveText'],
        sizing: { minHeight: 96, maxHeight: 240 },
        serialize: false,
        render(container, binding, signal) {
          const pre = document.createElement('pre')
          pre.style.margin = '0'
          pre.style.padding = '8px'
          pre.style.whiteSpace = 'pre-wrap'
          pre.style.overflow = 'auto'
          pre.style.borderRadius = '6px'

          const applyTheme = () => {
            pre.style.background = binding.theme.surface
            pre.style.color = binding.theme.text
            pre.style.border = `1px solid ${binding.theme.border}`
          }

          const redraw = () => {
            const data = binding.getComponent(LivePreview)
            pre.textContent = data?.text ?? '(waiting for output)'
          }

          const stopWorld = binding.onWorldChange(redraw)
          const stopTheme = binding.onThemeChange(applyTheme)
          signal.addEventListener(
            'abort',
            () => {
              stopWorld()
              stopTheme()
              pre.remove()
            },
            { once: true }
          )

          applyTheme()
          redraw()
          container.append(pre)
        }
      }
    ]
  })
)
```

**Why it's shaped this way:**

- `defineComponent(..., { persist: false })` guarantees `LivePreview` is accepted by `ExecCtx.set(...)` at compile time and never leaks into saved workflow JSON.
- `attachedWidgets` is enforced as `serialize: false` by the registry, so companion UI never shifts positional `widgets_values` indices across reload or undo.

---

## Recipe 10: Transform Prompts Across Async Stages & Abort Safely

**Persona:** Devon · **When to use this:** Uploading async pre-queue media (`prepare`), expanding `{a|b}` dynamic prompts (`expand`), and resolving `%Node.widget%` templates (`template`) in deterministic order—with clean value-based cancellation.

```ts
import { registerEcsExtension } from '@/platform/extApiEcs'
import { abortPrompt } from '@/platform/extApiEcs/promptPipeline'
import { NodeMeta, Widgets, defineExtension } from '@/platform/extApiEcs/tokens'

async function captureWebcamFrame(
  _signal: AbortSignal
): Promise<Blob | undefined> {
  return new Blob(['png-bytes'], { type: 'image/png' })
}

registerEcsExtension(
  defineExtension({
    id: 'devon:prompt-pipeline',
    promptTransforms: [
      // Stage 1 ('prepare'): async pre-queue capture & asset upload.
      {
        id: 'webcam-capture',
        stage: 'prepare',
        nodeTypes: ['WebcamCapture'],
        widgetNames: ['image'],
        async transform({ nodeId }, ctx) {
          const blob = await captureWebcamFrame(ctx.signal)
          if (!blob) {
            ctx.exec.notify({ severity: 'warn', summary: 'Webcam not ready' })
            return abortPrompt('Webcam frame unavailable')
          }

          const uploaded = await ctx.assets.upload(blob, {
            type: 'temp',
            filename: 'webcam.png'
          })
          if (!uploaded) {
            return abortPrompt('Asset upload failed')
          }

          ctx.exec.setPreview(nodeId, { images: [uploaded.url] })
          return uploaded.name
        }
      },

      // Stage 2 ('expand'): runs AFTER all 'prepare' transforms.
      {
        id: 'dynamic-prompts',
        stage: 'expand',
        transform({ widgetMeta, value }) {
          if (!widgetMeta?.dynamicPrompts || typeof value !== 'string') {
            return value
          }
          return value.replace(/\{([^{}]+)\}/g, (_, choices: string) => {
            return choices.split('|')[0] ?? ''
          })
        }
      },

      // Stage 3 ('template'): runs AFTER all 'expand' transforms.
      {
        id: 'save-filename-templates',
        stage: 'template',
        widgetNames: ['filename_prefix'],
        transform({ world, nodeType, value }) {
          if (!nodeType.startsWith('Save') || typeof value !== 'string') {
            return value
          }
          return value.replace(/%([^.%]+)\.([^%]+)%/g, (full, title, field) => {
            const target = world
              .query()
              .find((id) => world.get(id, NodeMeta)?.title === title)
            const resolved = target
              ? world.get(target, Widgets)?.[field]
              : undefined
            return resolved === undefined ? full : String(resolved)
          })
        }
      }
    ]
  })
)
```

**Why it's shaped this way:**

- The prompt pipeline runs stages strictly in **`prepare` → `expand` → `template`** order (and by `(order, packId, id)` within each stage), so media uploads always settle before prompt expansion and save-path templating.
- Returning `abortPrompt(reason)` (or calling `ctx.abortPrompt(reason)` on `EcsPromptTransformRuntimeContext`) aborts submission cleanly as a structured value without throwing uncaught exceptions; any unexpected exception from a buggy peer pack is isolated so other transforms still run.

---

## Recipe 11: Reset Stale Persisted State & Audit Present-Phase Edits

**Persona:** Priya · **When to use this:** Normalizing stale persisted widget values on workflow load, handling the rare case where execution output requires resetting a persisted widget from `present`, and surfacing workspace top-bar/action-bar controls via `AppChrome`.

```ts
import { registerEcsExtension } from '@/platform/extApiEcs'
import { t } from '@/platform/extApiEcs/schema'
import {
  ExecState,
  QueueStatus,
  RemoteConfig,
  defineCommand,
  defineExtension,
  defineNodeSpec
} from '@/platform/extApiEcs/tokens'

const ImageCompositor = defineNodeSpec('ImageCompositor', {
  compositor_state: t.string({ default: '' }),
  schema_version: t.number({ default: 2 })
})

const OpenDiagnosticsCmd = defineCommand('priya:openDiagnostics', {
  label: 'Compositor Diagnostics',
  icon: 'pi-wrench'
})

registerEcsExtension(
  defineExtension({
    id: 'priya:compositor-guard',
    commands: [
      {
        token: OpenDiagnosticsCmd,
        run({ cmd }) {
          cmd.notify({
            severity: 'info',
            summary: 'Compositor state is up to date'
          })
        }
      }
    ],
    systems: {
      // 1. Heal outdated persisted state on workflow load (recordUndo: false).
      load: [
        (ctx) => {
          for (const id of ctx.query({ spec: ImageCompositor })) {
            const w = ctx.get(id, ImageCompositor.widgets)
            if (w && w.schema_version < 2) {
              ctx.cmd.setWidgets(id, {
                compositor_state: '',
                schema_version: 2
              })
            }
          }
        }
      ],

      // 2. Audited present-phase escape hatch + reactive workspace AppChrome.
      present: [
        (ctx) => {
          const env = ctx.resource(RemoteConfig)
          const queue = ctx.resource(QueueStatus)

          ctx.setAppChrome({
            topBarBadges: env.isCloud
              ? [
                  {
                    id: 'cloud-env',
                    text: queue.isExecuting ? 'Cloud · Running' : 'Cloud Ready',
                    tone: queue.isExecuting ? 'ok' : 'info'
                  }
                ]
              : [],
            actionBarButtons: [
              {
                id: 'compositor-diag',
                label: 'Compositor',
                icon: 'pi-wrench',
                command: OpenDiagnosticsCmd,
                disabled: queue.isExecuting
              }
            ]
          })

          for (const id of ctx.query({ spec: ImageCompositor })) {
            ctx.setNodeUI(id, {
              minSize: [420, 460],
              hideOutputImages: true
            })
            ctx.setWidgetUI(id, 'compositor_state', { state: 'hidden' })

            const exec = ctx.get(id, ExecState)
            const w = ctx.get(id, ImageCompositor.widgets)
            if (
              exec?.output?.compositor_state_stale === true &&
              w &&
              w.compositor_state !== ''
            ) {
              // Logged in runtime.getDiagnostics().auditedEdits as (packId, reason, tick).
              ctx.requestEdit('compositor:reset-stale-state', (cmd) => {
                cmd.setWidgets(id, { compositor_state: '' })
              })
            }
          }
        }
      ]
    }
  })
)
```

**Why it's shaped this way:**

- `ctx.requestEdit(reason, fn)` keeps `present` strictly ephemeral by default while offering a single audited escape hatch: every call is recorded in `runtime.getDiagnostics().auditedEdits`, flushed out-of-band as one undoable edit, and settled by a final `present` pass with `requestEdit` disabled to prevent loops.
- `ctx.setAppChrome(...)` mirrors into the workspace `AppChrome` component (`WORKSPACE`) per pack, so top-bar badges and action-bar buttons merge across packs and vanish cleanly on `unregisterExtension`.

---

## Recipe 12: Double-Click, File Drop, Workflow Import, Connection Veto & Custom Type Colors

**Persona:** Taro & Devon · **When to use this:** Everyday polish that real packs rely on—cycling presets on double-click, dropping JSON presets onto a node with pack-scoped `Storage`, importing custom workflow files, vetoing self-loops, and styling custom bus slots.

```ts
import { registerEcsExtension } from '@/platform/extApiEcs'
import { t } from '@/platform/extApiEcs/schema'
import {
  NodeMeta,
  Slots,
  Storage,
  defineExtension,
  defineStorage
} from '@/platform/extApiEcs/tokens'

const SavedPresets = defineStorage('presets.json', {
  schema: t.array(t.object({ name: t.string(), importedAt: t.number() })),
  defaultValue: []
})

registerEcsExtension(
  defineExtension({
    id: 'taro-devon:workflow-polish',
    storage: [SavedPresets],

    // 1. Node double-click handler: toggle a title marker or open a quick editor.
    doubleClickHandlers: [
      {
        id: 'toggle-quick-title',
        nodeTypes: ['BusRouter'],
        onDoubleClick({ world, cmd, nodeId }) {
          const meta = world.get(nodeId, NodeMeta)
          if (!meta) return false
          const next = meta.title.endsWith(' ★')
            ? meta.title.slice(0, -2)
            : `${meta.title} ★`
          cmd.setNodeTitle(nodeId, next)
          return true
        }
      }
    ],

    // 2. Node file drop handler backed by schema-validated pack Storage.
    dropHandlers: [
      {
        id: 'drop-preset-json',
        nodeTypes: ['BusRouter'],
        accept: (file) => Boolean(file.name?.toLowerCase().endsWith('.json')),
        async onDrop({ world, cmd, nodeId, file }) {
          const storage = world.resource(Storage)
          const prev = await storage.get(SavedPresets)
          await storage.set(SavedPresets, [
            ...prev,
            { name: file.name, importedAt: Date.now() }
          ])
          cmd.setNodeTitle(nodeId, file.name.replace(/\.json$/i, ''))
          cmd.notify({
            severity: 'success',
            summary: `Loaded preset ${file.name}`
          })
          return true
        }
      }
    ],

    // 3. Workflow import handler for custom file extensions with a hard size cap.
    importHandlers: [
      {
        id: 'cpack-importer',
        extensions: ['.cpack'],
        mimeTypes: ['application/x-comfy-pack'],
        maxBytes: 2 * 1024 * 1024,
        async parse({ bytes }) {
          const decoded = new TextDecoder().decode(bytes)
          const parsed = JSON.parse(decoded) as Record<string, unknown>
          if (typeof parsed.workflow === 'string') {
            return { workflow: parsed.workflow }
          }
          return undefined
        }
      }
    ],

    // 4. Connection validator: first veto wins across all installed packs.
    connectionValidators: [
      {
        id: 'no-self-loop',
        validate({ origin, target }) {
          if (origin.nodeId === target.nodeId) {
            return { allow: false, reason: 'Self-loops are not allowed' }
          }
          return true
        }
      }
    ],

    // 5. Custom bus slot color & badge decoration via present.
    systems: {
      present: [
        (ctx) => {
          for (const id of ctx.query({ type: 'BusRouter' })) {
            const slots = ctx.get(id, Slots)
            if (!slots) continue
            for (const out of slots.outputs) {
              if (out.type === 'MYPACK_BUS') {
                ctx.setSlotDecoration(id, {
                  direction: 'output',
                  name: out.name,
                  color: '#f59e0b',
                  badge: 'BUS',
                  tooltip: 'Custom pack bus stream'
                })
              }
            }
          }
        }
      ]
    }
  })
)
```

**Why it's shaped this way:**

- `doubleClickHandlers`, `dropHandlers`, `importHandlers`, and `connectionValidators` all execute in deterministic `(packId, id)` order with per-pack error isolation, and every registration disposes automatically via the pack's `AbortSignal` on `unregisterExtension`.
- `importHandlers` enforces `maxBytes` before invoking `parse`, protecting the main thread from accidental multi-gigabyte drops, while `Storage` validates reads and writes against your `t.*` schema.
- `ctx.setSlotDecoration` unions per-slot colors, badges, and tooltips cleanly across packs without mutating core `LGraphCanvas` type-color tables (and the runtime also exposes `getEcsTypeColor` for host-level custom slot-type color lookup).
