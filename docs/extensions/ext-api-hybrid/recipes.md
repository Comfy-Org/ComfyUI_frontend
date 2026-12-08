# Custom Node Recipes Cookbook (Hybrid Extension API)

Every recipe below solves a recurring frontend task from real ComfyUI custom-node packs. Each one follows **Maya** _(hobbyist)_, **Devon** _(power-pack maintainer)_, **Taro** _(prompt & UI specialist)_, or **Priya** _(core & cloud engineer)_ and uses the exact live signatures from `src/platform/extApi/`.

> New to the mental model? Start with **[The Hybrid Extension API Guide](./README.md)** or grab the **[1-Page Cheat Sheet](./mental-model-cheat-sheet.md)**.

## Quick Index

|  #  | Recipe                                                                                                                                        | Persona      | Primary APIs                                                                                                       |
| :-: | :-------------------------------------------------------------------------------------------------------------------------------------------- | :----------- | :----------------------------------------------------------------------------------------------------------------- |
|  1  | [Hide or Disable Widgets Conditionally](#recipe-1-hide-or-disable-widgets-conditionally)                                                      | Maya         | `defineNodeSpec`, `ctx.present.forNode`                                                                            |
|  2  | [Snap or Clamp Widget Values in One Undo Step](#recipe-2-snap-or-clamp-widget-values-in-one-undo-step)                                        | Maya         | `ctx.rules.registerWidgetNormalizer`                                                                               |
|  3  | [Grow & Prune Dynamic Input Slots Safely](#recipe-3-grow--prune-dynamic-input-slots-safely)                                                   | Devon        | `ctx.documents.onLocalCommit`, `tx.node().addInput` / `removeInput`                                                |
|  4  | [Build a Custom Interactive DOM / SVG Widget](#recipe-4-build-a-custom-interactive-dom--svg-widget)                                           | Devon        | `ctx.widgets.defineType`, `doc.edit(..., { coalesceKey })`                                                         |
|  5  | [Add Context Menu Actions & Atomic Multi-Node Spawns](#recipe-5-add-context-menu-actions--atomic-multi-node-spawns)                           | Devon        | `defineCommand`, `ctx.menus.addAction`, `tx.addNode`, `doc.measureNodesBounds`                                     |
|  6  | [Persist Pack-Owned Metadata & Migrate Legacy V1 Fields](#recipe-6-persist-pack-owned-metadata--migrate-legacy-v1-fields)                     | Devon        | `defineComponent`, `t.*`, `migrateLegacy`                                                                          |
|  7  | [Show Live Execution Badges & Progress Without Dirtying](#recipe-7-show-live-execution-badges--progress-without-dirtying)                     | Taro         | `ctx.queue.onNodeExecuting` / `onNodeExecuted`, `present.setBadge`                                                 |
|  8  | [Add Prompt Autocomplete, Asset Cards & Safe Keybindings](#recipe-8-add-prompt-autocomplete-asset-cards--safe-keybindings)                    | Taro         | `ctx.editors.registerCompletionProvider`, `ctx.assets`, `registerTextCommand`                                      |
|  9  | [Attach a Non-Serialized Companion Preview Widget](#recipe-9-attach-a-non-serialized-companion-preview-widget)                                | Priya        | `ctx.widgets.attachToNodeTypes`, `persist: false` component                                                        |
| 10  | [Transform Prompts Across `prepare` → `expand` → `template`](#recipe-10-transform-prompts-across-prepare--expand--template)                   | Priya        | `ctx.queue.registerPromptTransform`, `abortPrompt`, `assets.upload`                                                |
| 11  | [Reset Stale Persisted State Safely From an Execution Hook](#recipe-11-reset-stale-persisted-state-safely-from-an-execution-hook)             | Priya        | `present.requestEdit(docUid, reason, build)`                                                                       |
| 12  | [Double-Click, File Drops, Connection Vetoes, Slot Colors & Chrome](#recipe-12-double-click-file-drops-connection-vetoes-slot-colors--chrome) | Devon & Maya | `onNodeDoubleClick`, `registerNodeDropHandler`, `registerConnectionRule`, `defs.setTypeColor`, `present.appChrome` |

---

## Recipe 1: Hide or Disable Widgets Conditionally

**Persona:** Maya · **When to use this:** A widget only makes sense for certain modes or formats (e.g., hiding `crf` on GIF exports or disabling `loop_count` on MP4).

```ts
import { t } from '@/platform/extApi/schema'
import { defineNodeSpec, defineSetting } from '@/platform/extApi/tokens'
import type { ExtensionActivate } from '@/platform/extApi/types'

// Optional: generate this from Python V3 io.Schema for compile-time typo checks.
// In plain JS, you can skip defineNodeSpec and pass 'VideoExport' directly.
const VideoExportSpec = defineNodeSpec('VideoExport', {
  widgets: {
    format: t.enum(['mp4', 'gif', 'webp'], { default: 'mp4' }),
    crf: t.number({ min: 0, max: 51, default: 19 }),
    loop_count: t.number({ min: 0, max: 100, default: 0 })
  }
})

const SmartControls = defineSetting(
  'mayaVideo:smartControls',
  t.boolean({
    name: 'Hide incompatible codec widgets',
    category: ['MayaVideo', 'UI'],
    default: true
  })
)

export const activate: ExtensionActivate = (ctx) => {
  ctx.settings.register(SmartControls)

  ctx.present.forNode(VideoExportSpec, (node) => {
    if (!ctx.settings.get(SmartControls)) return undefined
    const { format } = node.widgets // inferred 'mp4' | 'gif' | 'webp'

    return {
      node: { minSize: [320, 220], resizable: true, fitHeight: true },
      widgets: {
        crf: format === 'gif' ? { state: 'hidden' } : { state: 'visible' },
        loop_count:
          format === 'mp4'
            ? { state: 'disabled', reason: 'MP4 does not support looping' }
            : { state: 'visible' }
      }
    }
  })
}
```

**Why it's shaped this way:**

- Never mutates `widgets_values`, so positional workflow restore stays safe across reload and undo.
- Automatically runs on initial load _and_ on every subsequent widget change.
- If another installed pack also targets `VideoExport`, the host merges directives through the **monotone visibility lattice (`hidden > disabled > visible`)** in deterministic Q9 order (`owning pack → type rules → wildcard rules`).

---

## Recipe 2: Snap or Clamp Widget Values in One Undo Step

**Persona:** Maya · **When to use this:** A user enters `530` into a `width` field and your model requires multiples of `64` (`512`)—without leaving two separate entries on the undo stack.

```ts
import type { ExtensionActivate } from '@/platform/extApi/types'

export const activate: ExtensionActivate = (ctx) => {
  ctx.rules.registerWidgetNormalizer(({ nodeType, widgetName, value }) => {
    if (nodeType !== 'ResolutionPad' || widgetName !== 'width') return undefined
    if (typeof value !== 'number') return undefined
    return Math.max(64, Math.min(2048, Math.round(value / 64) * 64))
  })
}
```

**Why it's shaped this way:**

- In V1, fixing a widget value inside a post-change callback created a _second_ undo step—hitting Ctrl+Z bounced back to `530`, which immediately re-snapped to `512` (an undo trap!).
- `registerWidgetNormalizer` runs **pre-commit** inside the same `doc.edit()` transaction, so `530 → 512` is one clean undo step.

---

## Recipe 3: Grow & Prune Dynamic Input Slots Safely

**Persona:** Devon · **When to use this:** A router, switch, or batch-merge node keeps one spare unconnected `input_N` slot at the bottom and prunes redundant empty trailing slots.

```ts
import type { ExtensionActivate } from '@/platform/extApi/types'

export const activate: ExtensionActivate = (ctx) => {
  // Strictly ignores 'undo', 'redo', 'remote', and 'load' commits.
  // Host caps re-entrant follow-up commits at 4 passes.
  ctx.documents.onLocalCommit(({ doc }) => {
    doc.edit((tx) => {
      for (const node of doc.queryNodes({
        scope: 'all',
        type: 'SmartSwitch'
      })) {
        const dyn = node.inputs.filter((slot) => /^input_\d+$/.test(slot.name))

        if (dyn.every((slot) => slot.isConnected)) {
          tx.node(node.id).addInput({
            name: `input_${dyn.length + 1}`,
            type: '*'
          })
          continue
        }

        let tail = dyn.length - 1
        while (
          tail > 0 &&
          !dyn[tail].isConnected &&
          !dyn[tail - 1].isConnected
        ) {
          tx.node(node.id).removeInput(dyn[tail].name)
          tail -= 1
        }
      }
    })
  })
}
```

**Why it's shaped this way:**

- `onLocalCommit` solves two historic ComfyUI bugs at once: it never fires during `Ctrl+Z`/`Ctrl+Y` (no wiped redo stack) and never echoes remote CRDT updates back onto the wire.
- `addInput` and `removeInput` are preflight-validated ops—if a slot name doesn't exist, the batch rolls back cleanly instead of half-mutating the node.

---

## Recipe 4: Build a Custom Interactive DOM / SVG Widget

**Persona:** Devon · **When to use this:** Your node needs a visual control—a spline curve, audio waveform trimmer, point picker, or XY pad—that must not pan or zoom the canvas while the user drags inside it.

```ts
import type {
  ExtensionActivate,
  JsonValue,
  Point
} from '@/platform/extApi/types'

const DEFAULT_POINTS: readonly Point[] = [
  { x: 16, y: 80 },
  { x: 184, y: 72 }
]

export const activate: ExtensionActivate = (ctx) => {
  ctx.widgets.defineType('SPLINE_COORDS', {
    sizing: { minHeight: 118, grow: true },
    // Declarative pointer/wheel isolation — no monkey-patching canvas events!
    interaction: { captureDrag: true, captureWheel: true },
    defaultValue: DEFAULT_POINTS.map((p) => ({ x: p.x, y: p.y })),

    render(container, binding, signal) {
      const box = document.createElement('div')
      box.style.height = '110px'
      box.style.border = `1px solid ${binding.theme.border}`
      box.style.background = binding.theme.surface
      box.style.cursor = 'crosshair'

      const redraw = (val: JsonValue | undefined) => {
        const count = Array.isArray(val) ? val.length : 0
        box.textContent = `${count} spline point(s)`
      }

      box.addEventListener(
        'pointermove',
        (event) => {
          if (event.buttons !== 1) return
          const rect = box.getBoundingClientRect()
          const x = Math.round(((event.clientX - rect.left) / rect.width) * 200)
          const y = Math.round(((event.clientY - rect.top) / rect.height) * 100)
          const doc = ctx.documents.get(binding.documentUid)
          // Coalesce rapid pointermove writes into a single Ctrl+Z entry
          doc?.edit(
            (tx) =>
              tx.node(binding.nodeId).widgets({
                [binding.name]: [{ x, y }]
              }),
            { coalesceKey: `spline:${binding.nodeId}` }
          )
        },
        { signal }
      )

      const stopChange = binding.onChange(redraw)
      const stopTheme = binding.onThemeChange((theme) => {
        box.style.border = `1px solid ${theme.border}`
        box.style.background = theme.surface
      })

      signal.addEventListener(
        'abort',
        () => {
          stopChange()
          stopTheme()
          box.remove()
        },
        { once: true }
      )

      redraw(binding.getValue())
      container.append(box)
    }
  })
}
```

**Why it's shaped this way:**

- Works identically inside both LiteGraph Canvas and Vue Nodes 2.0 renderers.
- `sizing` and `interaction` are declarative, so the host handles scroll-wheel trapping, drag isolation, and layout budgeting without DOM hacks.
- Passing `signal` to DOM listeners guarantees zero memory leaks when the node unmounts or the pack reloads.

---

## Recipe 5: Add Context Menu Actions & Atomic Multi-Node Spawns

**Persona:** Devon · **When to use this:** Adding right-click actions to nodes, groups, selections, or the canvas—especially actions that mutate multiple nodes or spawn and wire a subgraph template in **one** undo step.

```ts
import { defineCommand } from '@/platform/extApi/tokens'
import type { ExtensionActivate } from '@/platform/extApi/types'

const BypassGroupCmd = defineCommand('devon:bypassGroup', {
  label: 'Bypass All Nodes in Group'
})
const SpawnPairCmd = defineCommand('devon:spawnLoaderSampler', {
  label: 'Quick-Spawn LoRA + KSampler'
})

export const activate: ExtensionActivate = (ctx) => {
  // 1. Group menu action: bypasses N nodes in 1 atomic undo step
  ctx.menus.addAction({
    command: BypassGroupCmd,
    target: 'group',
    group: 'Devon Tools',
    order: 10,
    when: ({ groupId }) => groupId !== undefined,
    run({ doc, groupId }) {
      if (!groupId) return
      const members = doc.getGroupNodeIds(groupId)
      if (members.length === 0) return

      doc.edit((tx) => {
        for (const id of members) tx.node(id).mode('bypass')
      })
    }
  })

  // 2. Canvas menu action: spawns two nodes and wires them via PendingNodeId
  ctx.menus.addAction({
    command: SpawnPairCmd,
    target: 'canvas',
    group: 'Devon Tools',
    order: 20,
    run({ doc }) {
      const res = doc.edit((tx) => {
        const loader = tx.addNode('LoraLoader', {
          position: { x: 100, y: 120 }
        })
        const sampler = tx.addNode('KSampler', {
          position: { x: 400, y: 120 }
        })
        tx.connect(
          { nodeId: loader.id, slot: { slot: 'MODEL' } },
          { nodeId: sampler.id, slot: { slot: 'model' } }
        )
      })

      ctx.ui.notify({
        severity: res.ok ? 'info' : 'warn',
        summary: res.ok ? 'Spawned LoRA + KSampler' : res.message
      })
    }
  })
}
```

**Why it's shaped this way:**

- `defineCommand()` ensures the menu ID and label live in one place and can also be registered as a keyboard shortcut via `ctx.commands.register(cmd, run)`.
- `doc.getGroupNodeIds(groupId)` and `doc.measureNodesBounds(nodeIds, { padding: 30 })` give you group membership and tight bounding boxes without touching LiteGraph geometry internals.

---

## Recipe 6: Persist Pack-Owned Metadata & Migrate Legacy V1 Fields

**Persona:** Devon · **When to use this:** Storing extra per-node or per-document data (like a preset ID, bookmark note, or broadcast rule) inside saved workflows—and seamlessly reading workflows saved by an older V1 pack.

```ts
import { t } from '@/platform/extApi/schema'
import { defineCommand, defineComponent } from '@/platform/extApi/tokens'
import type { ExtensionActivate } from '@/platform/extApi/types'

const PresetMeta = defineComponent('devon:presetMeta', {
  target: 'node',
  persist: true,
  schema: t.object({
    presetId: t.string(),
    pinned: t.boolean()
  }),
  // Read-only lazy migration from legacy V1 node.properties / top-level fields.
  // Never dirties the workflow on load!
  migrateLegacy: (legacy) =>
    typeof legacy.devon_preset === 'string'
      ? { presetId: legacy.devon_preset, pinned: false }
      : undefined
})

const TogglePinCmd = defineCommand('devon:togglePin', {
  label: 'Toggle Preset Pin'
})

export const activate: ExtensionActivate = (ctx) => {
  ctx.components.register(PresetMeta)

  ctx.menus.addAction({
    command: TogglePinCmd,
    target: 'node',
    when: ({ nodeId }) => nodeId !== undefined,
    run({ doc, nodeId }) {
      if (!nodeId) return
      const cur = doc.getComponent(PresetMeta, nodeId) ?? {
        presetId: 'default',
        pinned: false
      }
      doc.edit((tx) =>
        tx.node(nodeId).set(PresetMeta, { ...cur, pinned: !cur.pinned })
      )
    }
  })
}
```

**Why it's shaped this way:**

- Pack data is stored in a host-managed namespace so two packs that both store `"state"` can never collide or overwrite core fields like `isVirtualNode` or `comfyClass`.
- One `t.object(...)` schema drives both TypeScript inference and strict savable-JSON runtime validation.

---

## Recipe 7: Show Live Execution Badges & Progress Without Dirtying

**Persona:** Taro · **When to use this:** Displaying per-node execution duration (`"142ms"`), cache hits, or frame progress while a prompt runs.

```ts
import type { ExtensionActivate, NodeId } from '@/platform/extApi/types'

export const activate: ExtensionActivate = (ctx) => {
  const startedAt = new Map<NodeId, number>()

  ctx.queue.onNodeExecuting(({ nodeId, at }, present) => {
    startedAt.set(nodeId, at)
    // Writes to (ctx.pack.id, 'timing') in the host multi-badge tray
    present.setBadge(nodeId, 'timing', {
      text: '…',
      tone: 'active',
      slot: 'header'
    })
  })

  ctx.queue.onNodeExecuted(({ nodeId, at, output }, present) => {
    const start = startedAt.get(nodeId)
    startedAt.delete(nodeId)
    const ms =
      typeof output.duration_ms === 'number'
        ? Math.round(output.duration_ms)
        : start !== undefined && at !== undefined
          ? Math.round(at - start)
          : 0

    present.setBadge(nodeId, 'timing', {
      text: `${ms}ms`,
      tone: 'ok',
      slot: 'header'
    })
  })
}
```

**Why it's shaped this way:**

- Execution callbacks receive an ephemeral-only `present` writer—you cannot accidentally dirty a user's workflow when a run completes.
- Badges live in a **pack-keyed multi-badge tray** (`(packId, badgeKey)`), so Taro's timing badge and another pack's cache badge render side by side without clobbering.

---

## Recipe 8: Add Prompt Autocomplete, Asset Cards & Safe Keybindings

**Persona:** Taro · **When to use this:** Powering `<lora:` / `__wildcard__` autocomplete in multiline prompt boxes, showing hover metadata for model dropdowns, or adding keyboard text transforms (`Ctrl+ArrowUp` weight adjustment).

```ts
import { t } from '@/platform/extApi/schema'
import { defineSetting } from '@/platform/extApi/tokens'
import type { ExtensionActivate } from '@/platform/extApi/types'

const AttentionDelta = defineSetting(
  'taro:attentionDelta',
  t.number({
    name: 'Ctrl+Up/Down weight delta',
    min: 0.01,
    max: 0.5,
    step: 0.01,
    default: 0.05
  })
)

export const activate: ExtensionActivate = (ctx) => {
  ctx.settings.register(AttentionDelta)

  // 1. Async prompt autocomplete (host merges & ranks across competing packs)
  ctx.editors.registerCompletionProvider({
    id: 'taro-lora-tags',
    triggers: ['<lora:'],
    inputTypes: ['STRING'],
    async provideCompletions({ text, cursor, trigger }, signal) {
      const start = text.slice(0, cursor).lastIndexOf(trigger)
      if (start < 0 || signal.aborted) return []
      const needle = text.slice(start + trigger.length, cursor).toLowerCase()
      const loras = (await ctx.models.list('loras')) ?? []
      return loras
        .filter((file) => !needle || file.toLowerCase().includes(needle))
        .map((file) => {
          const alias = file.replace(/\.[^.]+$/, '')
          return {
            label: alias,
            insertText: `<lora:${alias}:1.0>`,
            detail: 'LoRA',
            replaceRange: [start, cursor] as const
          }
        })
    }
  })

  // 2. Asset metadata cards for model dropdowns
  ctx.assets.registerMetadataProvider({
    id: 'taro-lora-meta',
    folders: ['loras'],
    async getMetadata(_folder, filename) {
      return {
        description: `Metadata for ${filename}`,
        badges: ['SDXL']
      }
    }
  })

  // 3. Single-winner host text command (no document.execCommand hacks!)
  ctx.editors.registerTextCommand({
    id: 'taro:attentionUp',
    keybinding: 'Ctrl+ArrowUp',
    inputTypes: ['STRING'],
    apply({ text, selectionStart, selectionEnd }) {
      if (selectionEnd <= selectionStart) return undefined
      const delta = ctx.settings.get(AttentionDelta)
      const selected = text.slice(selectionStart, selectionEnd)
      const wrapped = `(${selected}:${Number((1 + delta).toFixed(2))})`
      return {
        text:
          text.slice(0, selectionStart) + wrapped + text.slice(selectionEnd),
        selectionStart,
        selectionEnd: selectionStart + wrapped.length
      }
    }
  })
}
```

**Why it's shaped this way:**

- Text commands go through a **single-winner host keymap** (Overlap Rule 5): if two packs bind `Ctrl+ArrowUp`, the host keeps one deterministic winner and surfaces a `KeymapConflict` warning rather than mangling the user's prompt twice.

---

## Recipe 9: Attach a Non-Serialized Companion Preview Widget

**Persona:** Priya · **When to use this:** Mounting a live preview area (like `PreviewAny` markdown output or audio waveform telemetry) onto existing node types without adding a Python input or shifting serialized widget indices.

```ts
import { t } from '@/platform/extApi/schema'
import { defineComponent } from '@/platform/extApi/tokens'
import type { ExtensionActivate } from '@/platform/extApi/types'

const PreviewText = defineComponent('comfy:previewText', {
  target: 'node',
  persist: false, // Ephemeral: allowed inside execution hooks, never serialized
  schema: t.object({
    text: t.string(),
    mode: t.enum(['markdown', 'plain'])
  })
})

export const activate: ExtensionActivate = (ctx) => {
  ctx.components.register(PreviewText)

  ctx.queue.onNodeExecuted(({ nodeId, nodeType, output }, present) => {
    if (nodeType !== 'PreviewAny' && nodeType !== 'SaveText') return
    const text = Array.isArray(output.text)
      ? output.text.map(String).join('\n')
      : String(output.text ?? '')
    present.setComponent(nodeId, PreviewText, { text, mode: 'markdown' })
  })

  // Always forced to `serialize: false` so positional widgets_values stay intact
  ctx.widgets.attachToNodeTypes(['PreviewAny', 'SaveText'], {
    id: 'preview_text',
    sizing: { minHeight: 96 },
    render(el, binding, signal) {
      const renderText = () => {
        const doc = ctx.documents.get(binding.documentUid)
        const data = doc?.getComponent(PreviewText, binding.nodeId)
        el.textContent = data?.text ?? ''
      }
      const stop = binding.onChange(renderText)
      signal.addEventListener(
        'abort',
        () => {
          stop()
          el.replaceChildren()
        },
        { once: true }
      )
      renderText()
    }
  })
}
```

**Why it's shaped this way:**

- `persist: false` components are enforced at **both compile time and runtime** inside `present.setComponent(...)`—passing a persisted component is a TypeScript error and is refused at runtime.
- `attachToNodeTypes` enforces `serialize: false`, eliminating positional `widgets_values` drift across undo and reload.

---

## Recipe 10: Transform Prompts Across `prepare` → `expand` → `template`

**Persona:** Priya · **When to use this:** Performing async pre-queue media uploads (`webcamCapture`), expanding `{a|b}` dynamic prompts, or substituting `%Node.widget%` save-path templates in deterministic order.

```ts
import { abortPrompt } from '@/platform/extApi/promptPipeline'
import type { ExtensionActivate } from '@/platform/extApi/types'

export const activate: ExtensionActivate = (ctx) => {
  // Stage 1 ('prepare'): async pre-queue capture & upload; abortPrompt cancels queue cleanly
  ctx.queue.registerPromptTransform({
    id: 'comfy:webcamCapture',
    stage: 'prepare',
    async transform({ node, widget, value }, { assets, present, signal }) {
      if (node.type !== 'WebcamCapture' || widget.name !== 'image') return value
      const blob = await captureWebcamFrame(signal)
      if (!blob) {
        ctx.ui.notify({ severity: 'warn', summary: 'Webcam not ready' })
        return abortPrompt('Webcam frame unavailable')
      }
      const uploaded = await assets.upload(blob, {
        type: 'temp',
        filename: 'webcam.png'
      })
      if (!uploaded) return abortPrompt('Asset upload unavailable')
      present.setPreview(node.id, [{ url: uploaded.url, kind: 'image' }])
      return uploaded.name
    }
  })

  // Stage 2 ('expand'): runs AFTER all 'prepare' transforms
  ctx.queue.registerPromptTransform({
    id: 'comfy:dynamicPrompts',
    stage: 'expand',
    transform({ widgetMeta, value }) {
      if (!widgetMeta.dynamicPrompts || typeof value !== 'string') return value
      return value.replace(/\{([^{}]+)\}/g, (_, choices: string) => {
        return choices.split('|')[0] ?? ''
      })
    }
  })

  // Stage 3 ('template'): runs AFTER all 'expand' transforms
  ctx.queue.registerPromptTransform({
    id: 'comfy:saveTemplates',
    stage: 'template',
    transform({ doc, node, widget, value }) {
      if (!node.type.startsWith('Save') || widget.name !== 'filename_prefix') {
        return value
      }
      if (typeof value !== 'string') return value
      return value.replace(/%([^.%]+)\.([^%]+)%/g, (full, title, field) => {
        const target = doc
          .queryNodes({ scope: 'all' })
          .find((n) => n.title === title)
        const v = target ? doc.getWidgetValue(target.id, field) : undefined
        return v === undefined ? full : String(v)
      })
    }
  })
}

async function captureWebcamFrame(
  _signal: AbortSignal
): Promise<Blob | undefined> {
  return new Blob(['png-bytes'], { type: 'image/png' })
}
```

**Why it's shaped this way:**

- Returning `abortPrompt(reason)` reports a structured cancellation value instead of throwing uncaught exceptions across the queue pipeline.
- Need temporary support for legacy virtual nodes (`SetNode`/`GetNode`) while migrating graph rewrites to Python V3? Use `ctx.queue.registerLegacyVirtualResolver(...)`—it is explicitly marked `@deprecated` and emits telemetry so packs can track migration progress.

---

## Recipe 11: Reset Stale Persisted State Safely From an Execution Hook

**Persona:** Priya · **When to use this:** The rare edge case where Python execution output informs the frontend that a persisted widget value is stale and _must_ be cleared (e.g., `ImageCompositor`).

```ts
import { t } from '@/platform/extApi/schema'
import { defineNodeSpec } from '@/platform/extApi/tokens'
import type { ExtensionActivate } from '@/platform/extApi/types'

const ImageCompositorSpec = defineNodeSpec('ImageCompositor', {
  widgets: { compositor_state: t.string({ default: '' }) }
})

export const activate: ExtensionActivate = (ctx) => {
  ctx.present.forNode(ImageCompositorSpec, () => ({
    node: { minSize: [420, 460], hideOutputImages: true },
    widgets: { compositor_state: { state: 'hidden' } }
  }))

  ctx.queue.onNodeExecuted(({ docUid, nodeId, nodeType, output }, present) => {
    if (nodeType !== 'ImageCompositor') return
    if (Array.isArray(output.layers)) {
      present.setNodeData(nodeId, 'compositor:layers', output.layers)
    }

    // Explicit audited escape hatch: logs (packId, reason) & schedules edit out-of-band
    if (output.compositor_state_stale === true) {
      present.requestEdit(docUid, 'compositor:reset-stale-state', (tx) => {
        tx.node(nodeId).widgets({ compositor_state: '' })
      })
    }
  })
}
```

**Why it's shaped this way:**

- Keeps 99% of execution hooks strictly ephemeral while giving legitimate state-reset flows a clean, auditable, non-reentrant door instead of forcing hacks.

---

## Recipe 12: Double-Click, File Drops, Connection Vetoes, Slot Colors & Chrome

**Persona:** Devon & Maya · **When to use this:** Everyday polish that real packs rely on—toggling on double-click, accepting dropped preset files, preventing self-loops, tinting custom wire types, and showing cloud/desktop chrome buttons.

```ts
import { t } from '@/platform/extApi/schema'
import { defineCommand, defineStorage } from '@/platform/extApi/tokens'
import type { ExtensionActivate } from '@/platform/extApi/types'

const SavedPresets = defineStorage(
  'presets.json',
  t.array(t.object({ name: t.string(), seed: t.number() })),
  { default: [] }
)

const FeedbackCmd = defineCommand('mypack:feedback', {
  label: 'Send Feedback'
})

export const activate: ExtensionActivate = (ctx) => {
  // 1. Custom slot type color (single-owner; refuses overriding core types like IMAGE/MODEL)
  ctx.defs.setTypeColor('MYPACK_BUS', '#f59e0b')

  // 2. Node double-click handler
  ctx.rules.onNodeDoubleClick(({ doc, nodeId }) => {
    const node = doc.getNode(nodeId)
    if (!node || node.type !== 'ResolutionPad') return
    doc.edit((tx) => tx.node(nodeId).collapsed(!node.collapsed))
  })

  // 3. Connection veto rule with full peer node & slot metadata
  ctx.rules.registerConnectionRule(
    (candidate) => candidate.source.nodeId !== candidate.target.nodeId
  )

  // 4. Node file drop handler
  ctx.rules.registerNodeDropHandler({
    nodeTypes: ['ResolutionPad'],
    canDrop: (file) => Boolean(file.name?.toLowerCase().endsWith('.json')),
    async onDrop(doc, nodeId, file) {
      const list = await ctx.storage.get(SavedPresets)
      await ctx.storage.set(SavedPresets, [
        ...list,
        { name: file.name, seed: list.length + 1 }
      ])
      return doc.edit((tx) => tx.node(nodeId).title(file.name)).ok
    }
  })

  // 5. Reactive top-bar / action-bar chrome driven by host environment
  ctx.present.appChrome((env) => ({
    topBarBadges: env.isCloud
      ? [{ id: 'cloud-beta', text: 'Cloud Beta', tone: 'info' }]
      : [],
    actionBarButtons: env.isCloud
      ? [
          {
            id: 'feedback',
            commandId: FeedbackCmd.id,
            icon: 'pi-comment',
            label: 'Feedback'
          }
        ]
      : []
  }))

  ctx.commands.register(FeedbackCmd, () => {
    ctx.ui.notify({ severity: 'info', summary: 'Thanks for the feedback!' })
  })
}
```

**Why it's shaped this way:**

- Every registration auto-disposes on `ctx.signal`, every storage write is pack-scoped and schema-validated, and `setTypeColor` protects core ComfyUI wire colors from accidental pack collisions.
