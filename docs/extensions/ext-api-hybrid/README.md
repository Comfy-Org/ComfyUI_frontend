# Extending ComfyUI: The Hybrid Extension API Guide

> **Preview Status:** `STABLE = false` (`comfy.getApiVersion()` gives `[4, 0, 0]`). This guide documents the Proposal H hybrid extension API prototype in `src/platform/extApi/`.
>
> Looking for copy-paste solutions? Jump straight to the **[Custom Node Recipes Cookbook](./recipes.md)** or the **[1-Page Decision Cheat Sheet](./mental-model-cheat-sheet.md)**.

---

## Meet the Four Builders

Most ComfyUI frontend docs read like an appliance manual: a flat list of hooks with no clue which one will break Ctrl+Z six months from now. Instead, we are going to walk through the hybrid API alongside four developers building real things on the same ComfyUI canvas:

| Persona   | Background                                                      | What They Are Building                                                                                            | What Keeps Them Up at Night                                                                              |
| :-------- | :-------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------- |
| **Maya**  | Weekend video tinkerer, Python-first, dislikes JS build tooling | `VideoExport` codec controls & a `ResolutionPad` width snapper                                                    | _"I just want to hide one slider without learning ECS or breaking Ctrl+Z."_                              |
| **Devon** | Power-pack maintainer (40 nodes, 100k+ installs)                | `SmartSwitch` dynamic input slots, an SVG spline widget, bypass menus & V1 workflow migration                     | _"Users install 25 packs next to mine. One monkey-patch war or undo loop breaks everyone."_              |
| **Taro**  | Prompt & UI craftsperson                                        | `<lora:` autocomplete popovers, asset preview cards, `Ctrl+ArrowUp` attention shortcuts & live node timing badges | _"Hot reloads leak my listeners, and two packs fighting over one badge slot always clobber each other."_ |
| **Priya** | Core & Cloud platform engineer                                  | Built-in extensions (`dynamicPrompts`, `saveImageExtraOutput`, `webcamCapture`, `imageCompositor`, `previewAny`)  | _"If a workflow needs browser JS to run, Cloud breaks. And string typos shouldn't ship to production."_  |

By the end of this guide, all four of their packs will be installed in the **same** ComfyUI session, editing the **same** workflow, without stepping on each other once.

---

## The Big Picture: Three Lanes, Zero Host Internals

In legacy ComfyUI extensions, everything lived in one crowded lane: you grabbed `window.app`, mutated `LGraphNode` properties directly, monkey-patched `nodeType.prototype.onNodeCreated`, and hoped no other pack wrapped the same prototype method after you.

The hybrid API splits extension work into **three distinct lanes**, each with explicit boundaries enforced by the host:

```mermaid
flowchart LR
  subgraph Pack["Extension Pack: comfy.registerPack(import.meta)"]
    A["Mutations & Edits"]
    B["Presentation & Overlays"]
    C["Prompt Pipeline"]
  end

  subgraph Host["ComfyUI Host Runtime"]
    L1["Lane 1: Graph Edits\ndoc.edit(tx) -> Preflight -> 1 Undo Step"]
    L2["Lane 2: Read-Only Presentation\nctx.present + Ephemeral Tray\n(Never dirties workflow)"]
    L3["Lane 3: Staged Prompt Pipeline\nprepare -> expand -> template"]
  end

  subgraph Safety["Host Guarantees"]
    S1["Generation-Scoped NodeIds\n& Savable JSON Boundary"]
    S2["5 Multi-Pack Overlap Rules\n& Q9 Deterministic Ordering"]
    S3["AbortSignal Teardown\n& Pack-Scoped Namespacing"]
  end

  A --> L1
  B --> L2
  C --> L3
  L1 --> S1
  L2 --> S2
  L3 --> S3
```

**Why three lanes instead of one object?**

1. **Edits belong in history.** Moving a node, wiring a slot, or storing a preset should be atomic, preflight-validated, and undoable with one `Ctrl+Z`.
2. **Presentation does not belong in history.** Hiding `crf` when Maya picks `gif`, or stamping `"142ms"` onto a header when Taro's timer finishes, is derived UI—not a user edit. Keeping it out of the document eliminates accidental dirty flags and CRDT churn.
3. **Prompt transforms must run in a known order.** Priya's `webcamCapture` must upload a frame _before_ `dynamicPrompts` expands `{cat|dog}` _before_ `saveImageExtraOutput` resolves `%res.width%`—regardless of which pack loaded first.

Notice what is **not** in that diagram: `LGraphNode`, LiteGraph prototypes, Pinia stores, or ECS worlds. ComfyUI can evolve its internal graph engine and renderers underneath without breaking Maya, Devon, Taro, or Priya.

---

## Chapter 1: One Entry Point, Zero Leaked Listeners

Every module of an extension imports `comfy` from `/comfy/api/v4.js` and calls `comfy.registerPack(import.meta)` at its top level. Every module served from one pack folder gets the same pack-bound `ComfyExtensionContext` (`ctx`), carrying:

- **`ctx.pack.id`** — Your pack's identity: the backend's record for the pack folder, or `folder:<segment>` when the backend lists none. Saved components, storage paths and overlays are automatically namespaced to your pack.
- **`ctx.signal`** — An `AbortSignal` scoped to your pack's lifetime. Every listener, menu, widget, setting, and presentation rule you register through `ctx` automatically unsubscribes when the pack unloads or hot-reloads.

```ts
import { comfy } from '/comfy/api/v4.js'

const ctx = comfy.registerPack(import.meta)
// Automatically cleaned up when ctx.signal aborts on deactivatePack
ctx.ui.notify({
  severity: 'info',
  summary: `Loaded ${ctx.pack.id}`
})
```

**Taro's relief:** When Taro iterates on his LoRA autocomplete provider and hot-reloads his pack ten times in a row, `ctx.signal` tears down all previous completion providers, topbar badges, and DOM listeners cleanly. Zero ghost popovers.

---

## Chapter 2: Why Node IDs Beat Live Objects (And Don't Lie After Undo)

Devon learned the hard way in V1 that holding onto an `LGraphNode` object is a trap: undo, redo, and workflow reloads rebuild graph objects from saved JSON, leaving stored references pointing at dead ghosts.

Even worse, raw LiteGraph integer IDs (`41`) are **not unique identities**:

- Two subgraphs (or two open tabs) can both have a node `41`.
- Undo and redo can delete node `41` and hand ID `41` to a brand-new node—meaning a pack holding `"41"` silently mutates the wrong node.

The hybrid API solves this without heavy OOP wrapper handles by minting **generation-stamped, graph-scoped opaque `NodeId` values** (`${graphId}/${generation}/${localId}`):

```mermaid
sequenceDiagram
  participant Devon as Devon's Pack
  participant Host as Host (nodeIdentity.ts)
  participant Graph as Live LGraph

  Graph->>Host: Add node #41 in root graph
  Host-->>Devon: NodeId = "root/1/41"
  Note over Graph: User deletes #41, then undo/re-add reuses local ID #41
  Graph->>Host: node:before-removed (#41) -> retire "root/1/41"
  Graph->>Host: Add new node #41
  Host-->>Devon: New NodeId = "root/2/41"
  Devon->>Host: doc.edit(tx => tx.node("root/1/41").title("Oops"))
  Host-->>Devon: { ok: false, reason: "entity_not_found" }
  Note over Host: Silent corruption is impossible!
```

**Why opaque branded IDs instead of live handles?**

- **Zero memory bloat:** No 60-closure wrapper objects allocated per node on 10,000-node graphs.
- **No `isDeleted` ceremony:** Every read returns `undefined` and every edit fails cleanly at preflight if a node was retired across delete, undo, reload, or tab switch.
- **Subgraph-safe by default:** `root/1/41` and `subgraph-a/2/41` can never collide.

> **Rule of thumb:** Treat `NodeId` as a live-session pointer. Never persist a `NodeId` inside workflow JSON or pack storage; persist pack-owned metadata via `defineComponent()` instead.

---

## Chapter 3: Fluent, Atomic Edits — And Why `onLocalCommit` Ignores Undo

### Write-Only Transactions (`doc.edit`)

When Devon writes a "Bypass Downstream" menu action or spawns a Loader + KSampler pair, he wants two things: concise code and **one** `Ctrl+Z` step.

In the hybrid API, mutations flow through `doc.edit((tx) => { ... })`:

```ts
import { comfy } from '/comfy/api/v4.js'

const ctx = comfy.registerPack(import.meta)
const doc = ctx.documents.active()

const result = doc?.edit((tx) => {
  const loader = tx.addNode('LoraLoader', { position: { x: 100, y: 100 } })
  const sampler = tx.addNode('KSampler', { position: { x: 380, y: 100 } })

  tx.connect(
    { nodeId: loader.id, slot: { slot: 'MODEL' } },
    { nodeId: sampler.id, slot: { slot: 'model' } }
  )
})
```

Look closely at what happens inside `doc.edit`:

1. **Write-only draft:** The callback records a serializable list of `GraphOp`s without mutating the live graph mid-callback. You cannot accidentally read half-applied state.
2. **Pending references (`PendingNodeId`):** `loader.id` and `sampler.id` can be wired together _in the same transaction_ before either node exists in the graph.
3. **Preflight validation & 1 undo step:** The host validates every node, slot name, type compatibility, connection veto rule, and component schema _before_ applying anything. If op #4 fails, ops #1–#3 never touch the graph. When it succeeds, the whole batch is **one** ChangeTracker undo step.
4. **Smooth drags (`{ coalesceKey }`):** When Maya drags her `ResolutionPad` slider, passing `{ coalesceKey: 'res-drag' }` merges rapid consecutive edits into a single undo entry.

### The Redo-Stack Trap (Solved Structurally)

Devon's `SmartSwitch` node automatically appends a trailing `input_N` slot whenever all existing inputs are connected, and trims extra empty slots when disconnected.

In V1, reactive slot mutators listened to generic graph-change events. Whenever a user hit **Ctrl+Z**, the pack reacted to the restored graph, fired a follow-up mutation, and **silently wiped the user's redo stack**. In collaborative CRDT documents, two peers both reacting to each other's synced edits triggered infinite ping-pong loops.

The hybrid API fixes both problems at the root with `ctx.documents.onLocalCommit`:

```mermaid
flowchart TD
  E["Graph Commit Event"] --> S{"event.source?"}
  S -- "'undo' or 'redo'" --> SKIP1["Ignored by onLocalCommit\n(Redo stack stays intact!)"]
  S -- "'remote' or 'load'" --> SKIP2["Ignored by onLocalCommit\n(Zero CRDT echo loops!)"]
  S -- "'local'" --> CAP{"Re-entry pass <= 4?"}
  CAP -- "Yes" --> RUN["Run pack listener\n(e.g. SmartSwitch adds spare slot)"]
  CAP -- "No (> 4)" --> STOP["Host halts loop &\nreports telemetry failure"]
```

No fragile `setTimeout` settling hacks. No manual `isRestoring` flags. `onLocalCommit` only ever fires for genuine local edits, and the host caps chained follow-up edits at **4 passes**.

---

## Chapter 4: Keep UI Out of the Workflow (`ctx.present` & Ephemeral Execution)

Maya's first frontend task is classic ComfyUI: her `VideoExport` node has `format` (`'mp4' | 'gif' | 'webp'`), `crf`, and `loop_count`. GIF doesn't use `crf`, and MP4 doesn't loop.

If Maya mutates `widget.hidden = true` or removes widgets at runtime:

- Saving the workflow can scramble positional `widgets_values` on reload.
- Two packs trying to hide/disable the same widget fight over who ran last.

Instead, Maya declares a **pure, read-only presentation rule** via `ctx.present.forNode`:

```ts
import { comfy } from '/comfy/api/v4.js'

const { t, defineNodeSpec } = comfy
const VideoExportSpec = defineNodeSpec('VideoExport', {
  widgets: {
    format: t.enum(['mp4', 'gif', 'webp'], { default: 'mp4' }),
    crf: t.number({ min: 0, max: 51, default: 19 }),
    loop_count: t.number({ min: 0, max: 100, default: 0 })
  }
})

const ctx = comfy.registerPack(import.meta)
ctx.present.forNode(VideoExportSpec, (node) => {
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
```

**Why this is a game-changer:**

- **Compile-time read-only:** There is no `doc.edit` handle inside `ctx.present.forNode`. Derived UI cannot dirty a workflow or create an undo step.
- **Auto-runs on mount and change:** No forgetting to run the same logic in both `onNodeCreated` and `onConfigure`.
- **Same discipline during execution:** When Taro listens to `ctx.queue.onNodeExecuting` and `ctx.queue.onNodeExecuted`, the second argument is an `EphemeralPresentWriter` (`present`). Taro can call `present.setStatus(...)`, `present.setProgress(...)`, `present.setPreview(...)`, or write a `persist: false` ephemeral component—all guaranteed never to dirty the workflow.
- **Audited escape hatch for the rare exception:** Priya's `ImageCompositor` occasionally receives `output.compositor_state_stale === true` from Python and genuinely _must_ reset a persisted widget. Rather than opening a backdoor, `present.requestEdit(docUid, 'compositor:reset-stale-state', (tx) => ...)` logs the pack ID and reason to the host audit trail and schedules the edit asynchronously outside the execution callback.

---

## Chapter 5: Progressive Type Safety — Plain JS Day One, Ironclad TS When You Want It

Maya does not want to run a TypeScript compiler just to hide a widget on Saturday afternoon. Priya refuses to merge core extensions where a typo (`'cfr'` instead of `'crf'`) only blows up at runtime.

The hybrid API serves both via **progressive strictness**:

1. **Level 1 — Zero-Build Plain JS:** Pass string node types (`ctx.present.forNode('VideoExport', ...)`) and use the built-in zero-dependency `t.*` schema helper for settings and components.
2. **Level 2 — Typed Tokens (Single Source of Truth):** `defineComponent()`, `defineSetting()`, `defineCommand()`, and `defineStorage()` tie your runtime schema and TypeScript type into one immutable token. You never write a manual `parse(raw)` function or repeat a setting ID string twice.
3. **Level 3 — Generated `NodeSpec` (Python V3 `io.Schema` → TS):** `defineNodeSpec('VideoExport', { widgets: { format: t.enum(['mp4', 'gif', 'webp']), ... } })` infers exact widget union types inside `ctx.present.forNode` and turns widget-name typos into immediate compile errors.

### Strict Savable-JSON Boundary

Every value crossing the host/pack boundary—components, widget writes, ephemeral node data, typed storage—is validated by `isSavableJsonValue()` and deep-frozen on read (`toFrozenSavable()`). Passing `NaN`, `Infinity`, functions, `Date` instances, or cyclic objects is rejected immediately instead of silently disappearing the next time the user saves or hits Ctrl+Z.

---

## Chapter 6: When 25 Packs Share One Canvas (The 5 Host Overlap Rules)

Real ComfyUI users never install just one pack. They install Maya's video node, Devon's power pack, Taro's prompt tools, Priya's core extensions, and twenty more—all at once.

Instead of "last pack to load wins," the host enforces **five deterministic composition rules**:

```mermaid
flowchart TB
  subgraph R1["1. Monotone Visibility Lattice"]
    V["visible"] --> D["disabled"] --> H["hidden"]
  end
  subgraph R2["2. Pack-Owned Node Status"]
    B1["(pack-a, node 41) -> 142ms"]
    B2["(pack-b, node 41) -> cache hit"]
  end
  subgraph R3["3. Staged Prompt Pipeline"]
    P1["1. prepare (async upload)"] --> P2["2. expand (wildcards)"] --> P3["3. template (%Node.w%)"]
  end
  subgraph R4["4. Local-Only Bounded Mutators"]
    M1["onLocalCommit: local only"] --> M2["4-pass re-entry cap"]
  end
  subgraph R5["5. Single-Winner Host Keymap"]
    K1["First claimant owns shortcut"] --> K2["Shadowed packs get KeymapConflict warning"]
  end
```

1. **Monotone Visibility Lattice (`hidden > disabled > visible`):** If Maya's `VideoExport` marks `loop_count` as `disabled` and a preset manager pack returns `visible`, `disabled` wins regardless of load order. If another pack hides `crf`, `hidden` wins. Reasons concatenate cleanly.
   - **Deterministic Rule Order (Q9):** When merging presentation rules for a node, the host always runs **owning pack's type rule → other packs' type-targeted rules → wildcard `forAllNodes` rules**.
2. **Pack-Owned Node Status:** `present.setStatus(nodeId, { level, text })` writes the status of Taro's pack for that node. Another pack's status for the same node is its own, so neither overwrites the other, and each is cleared when its pack unloads.
3. **Staged Prompt Pipeline (`prepare` → `expand` → `template`):** Even if `saveImageTemplates` registers before `dynamicPrompts`, `expand` always runs before `template`, and async `prepare` runs before both.
4. **Local-Only Bounded Mutators:** `onLocalCommit` ignores `undo`, `redo`, `remote`, and `load`, and caps re-entrant chains at 4 passes.
5. **Single-Winner Host Keymap:** When Taro's pack and a competing pack both claim `Ctrl+ArrowUp` via `editors.registerTextCommand()`, the host keeps one deterministic winner and records a `KeymapConflict` diagnostic instead of running both handlers on top of each other.

**Same ownership discipline for custom slot colors:** `ctx.defs.setTypeColor('VHS_VIDEO_STREAM', '#38bdf8')` gives Maya exclusive ownership of her custom type's color while refusing any pack that tries to repaint core ComfyUI types (`IMAGE`, `MODEL`, `LATENT`, etc.) or hijack another pack's custom type.

---

## Chapter 7: Prompt Transforms, Cloud Workflows & Moving Off Virtual Nodes

When Priya runs a workflow on ComfyUI Cloud—or an API client submits a saved workflow JSON directly—there is **no browser** running custom-node JavaScript. That creates an important split in prompt-time hooks:

| Category                            | API                                                                                 | Purpose                                                                                                                          | Cloud / Long-Term Status                                                                                                                             |
| :---------------------------------- | :---------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Permanent UI & Pre-Queue Stages** | `ctx.queue.registerPromptTransform({ stage: 'prepare' \| 'expand' \| 'template' })` | Async browser media capture/upload (`webcamCapture`), prompt string expansion (`dynamicPrompts`), `%Node.widget%` save templates | **Supported permanent API.** Uses value-based `abortPrompt(reason)` to cancel queueing cleanly without uncaught exceptions.                          |
| **Legacy Virtual-Graph Bridge**     | `ctx.queue.registerLegacyVirtualResolver(...)`                                      | Synchronous bridge for top legacy packs (`SetNode`/`GetNode`, virtual routing)                                                   | **`@deprecated` compatibility bridge.** Emits deprecation telemetry; migrate graph rewrites to Python V3 graph expansion so workflows stay portable. |

---

## Versioning & Host Seam (Why v2 Won't Break v1)

Under the hood, host call sites talk to one version-neutral dispatcher (`useNodeApiHost()` in `src/platform/nodeApi/nodeApiHost.ts`). It records what the host tells it, joins the one runtime when a pack first imports a served module such as `/comfy/api/v4.js`, and forwards each call to that runtime from then on. Every served version is a small object built over that one runtime, so when a later version ships, packs written for `v4` keep running without editing `v4` code or scattering version checks through the editor.

---

## Where to Go Next

- **[Custom Node Recipes Cookbook](./recipes.md)** — 12 copy-paste recipes solving the most common custom-node frontend tasks, annotated with Maya, Devon, Taro, and Priya's real use cases.
- **[1-Page Mental Model & V1 → Hybrid Cheat Sheet](./mental-model-cheat-sheet.md)** — Fast lookup table and visual decision tree.
- **Runnable Reference Implementations:** See `src/platform/extApi/simulacra/hybrid/` and `src/platform/extApi/hybrid.test.ts` for live tested versions of every pattern in this guide.
