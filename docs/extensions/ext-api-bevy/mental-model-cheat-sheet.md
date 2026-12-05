# 1-Page Mental Model & V1 → Bevy ECS Cheat Sheet

Use this quick reference when translating legacy V1 LiteGraph extension code into Proposal D (`@comfyorg/ext-ecs`) or choosing which ECS phase owns a piece of logic.

For the full architectural walkthrough, read the **[Bevy-Inspired ECS Extension API Guide](./README.md)** or grab copy-paste examples in the **[Custom Node Recipes Cookbook](./recipes.md)**.

---

## 12-Row V1 LiteGraph → Proposal D Bevy ECS Translation Table

| #   | Legacy V1 LiteGraph Pattern                             | What Broke in V1                                                        | Proposal D Bevy ECS Replacement                                                                                   |
| :-- | :------------------------------------------------------ | :---------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------- |
| 1   | `nodeType.prototype.onNodeCreated = ...`                | Prototype-wrapping chains broke whenever 2+ packs patched the same hook | Declarative `defineExtension({ systems: { load, edit, present, exec } })`                                         |
| 2   | Storing `LGraphNode` refs or raw numeric IDs (`41`)     | Stale dead objects after `Ctrl+Z`; ID reuse & subgraph collisions       | Plain phantom-typed value IDs: `NodeId<S>`, `PendingNodeId<S>`, `GroupId`, `WORKSPACE`                            |
| 3   | Casting `node.widgets.find(w => w.name === 'crf')`      | Fragile string lookups, `any` casts, silent typos at runtime            | `defineNodeSpec('VideoExport', { ... })` + `ctx.query({ spec })` + `ctx.get(id, Spec.widgets)`                    |
| 4   | Mutating `widget.hidden = true` / splicing widgets      | Scrambled positional `widgets_values` on save; last-pack-wins fights    | `PresentCtx.setWidgetUI(id, name, { state: 'hidden' \| 'disabled' \| 'visible' })` (monotone lattice)             |
| 5   | `node.properties.myFlag = ...`                          | Cross-pack key collisions; non-JSON values silently dropped on save     | `defineComponent('pack:key', { target: 'node', persist: true, schema: t.*, migrateLegacy })`                      |
| 6   | Migrating old properties inside `onConfigure`           | Dirtied workflows on open and created bogus undo entries                | `systems.load` (`LoadCtx`) reading `LegacyProperties` + `ctx.cmd.deleteLegacyProperty(...)` (`recordUndo: false`) |
| 7   | Spawning & wiring nodes imperatively in a loop          | Created N undo entries; partial graph left behind if op #4 threw        | `ctx.cmd.spawnNode(...)` → `PendingNodeId` + `ctx.cmd.connect(...)` (atomic preflight + 1 undo step)              |
| 8   | Reactive dynamic slots on generic graph change events   | Fired on load/undo/remote sync, wiping redo stacks & looping CRDTs      | `systems.edit` guarded by `if (ctx.source !== 'local') return` (4-pass bounded `MAX_LOCAL_EDIT_PASSES`)           |
| 9   | Overwriting `node.badges = [...]` or `onDrawForeground` | Clobbered peer packs' badges and risked dirtying saved node state       | `ExecCtx.setBadge(id, key, spec)` / `PresentCtx.setBadge(...)` (pack-keyed multi-badge tray, `persist: false`)    |
| 10  | Raw `<textarea>` listeners & `document.execCommand`     | Broke across browsers; duplicate popovers & colliding key handlers      | `completions` (fan-out + label dedup/rank) & `keybindings` (normalized single-winner keymap + conflict log)       |
| 11  | Mutating `LGraph` during `graphToPrompt`                | Uncaught throws corrupted live workflows; load-order race conditions    | `promptTransforms` (`stage: 'prepare' \| 'expand' \| 'template'`) + value-based `abortPrompt(reason)`             |
| 12  | `window.addEventListener(...)` without cleanup          | Leaked listeners, ghost menus, and stale DOM on hot-reload              | `registerEcsExtension(def)` auto-binds `AbortSignal` teardown across all systems, widgets, menus, and chrome      |

---

## Phase Capability Matrix (`load` vs `edit` vs `present` vs `exec`)

Every system receives a compile-time phase-locked context extending `WorldReader` (`query`, `queryGroups`, `get`, `has`, `added`, `changed`, `removed`, `resource`, `setting`, `settingChanged`, `links`, `linksFrom`, `linksTo`):

| Capability                                        | `load` (`LoadCtx`)                                                                                 | `edit` (`EditCtx`)                                                                                                                               | `present` (`PresentCtx`)                                                            | `exec` (`ExecCtx`)                                     |
| :------------------------------------------------ | :------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------- | :----------------------------------------------------- |
| **When It Runs**                                  | Workflow attach/load & pack registration on loaded doc                                             | Graph sync (`source: 'local' \| 'remote' \| 'load'`)                                                                                             | After load/edit/command/action flush to derive UI                                   | Queue & execution observers (`execution:*` events)     |
| **Read World (`WorldReader`)**                    | Full read (`query`, `get`, `added`/`changed`/`removed`, `resource`)                                | Full read + `ctx.source` (`'local' \| 'remote' \| 'load'`)                                                                                       | Full read (`query`, `get`, change sets, `resource`)                                 | Full read (`query`, `get`, `ExecState`, `QueueStatus`) |
| **Write Persisted Components (`persist: true`)**  | Allowed via `ctx.set(...)` (no undo step recorded)                                                 | Allowed via `ctx.set(...)` (saved in workflow)                                                                                                   | **Blocked** (TS compile error + runtime throw)                                      | **Blocked** (TS compile error + runtime throw)         |
| **Write Ephemeral Components (`persist: false`)** | Allowed via `ctx.set(...)`                                                                         | Allowed via `ctx.set(...)`                                                                                                                       | Allowed via `ctx.set(...)` (never dirties workflow)                                 | Allowed via `ctx.set(...)` (never dirties workflow)    |
| **Deferred Graph Commands (`ctx.cmd`)**           | Restricted subset: `deleteLegacyProperty`, `setWidgets`, `addInput`, `removeInput`, `setComponent` | Full `DeferredCommandBuffer` (`spawnNode`, `removeNode`, `connect`, `setWidgets`, `setMode`, groups, `notify`, `openDialog`, `queuePrompt`, ...) | **None directly** — audited `ctx.requestEdit(reason, cmd => ...)` escape hatch only | **None** (`ctx.notify(msg)` only)                      |
| **Presentation / Live Helpers**                   | None (defer UI derivation to `present`)                                                            | None (defer UI derivation to `present`)                                                                                                          | `setBadge`, `setWidgetUI`, `setNodeUI`, `setSlotDecoration`, `setAppChrome`         | `setBadge`, `setPreview`, `notify`                     |
| **Records Undo Entry?**                           | No (`recordUndo: false`)                                                                           | Yes when `source === 'local'` (atomic 1 undo step)                                                                                               | No (unless `requestEdit` is explicitly invoked)                                     | Never                                                  |

---

## 4 Common ECS Gotchas & How to Avoid Them

### 1. The Cold-Load Union Gotcha (`added` + `changed`)

- **The Trap:** Writing `for (const id of ctx.changed(Widgets))` or `for (const id of ctx.added(Widgets))` alone. Checking only `added` misses every subsequent user edit; checking only `changed` without accounting for initial component hydration (or multi-component dependencies like `Widgets` + `Links`) can miss newly loaded or newly spawned entities.
- **The Fix:** Always union `added` and `changed` into a `Set` when reconciling state across both cold loads and live edits:
  ```ts
  const dirty = new Set([
    ...ctx.added(VideoExportSpec.widgets),
    ...ctx.changed(VideoExportSpec.widgets)
  ])
  ```

### 2. Deferred `ctx.cmd.*` Stale Reads Inside the Same System

- **The Trap:** Calling `ctx.cmd.setWidgets(id, { crf: 22 })` and immediately calling `ctx.get(id, VideoExportSpec.widgets)` expecting `22`. Because `ctx.cmd` buffers operations for post-system preflight validation and atomic commit, `ctx.get(...)` still returns the **pre-commit snapshot** (`18`) until the buffer flushes.
- **The Fix:** Compute derived values from your local variables (`const nextCrf = 22`) within the same system, and let the subsequent `present` pass read the newly committed world state.

### 3. Missing the `ctx.source === 'local'` Guard (CRDT Echo & Load Loops)

- **The Trap:** Running a reactive `systems.edit` mutator (like `SmartSwitch` auto-adding/removing input slots) unconditionally on every edit tick. When a workflow loads (`source === 'load'`) or syncs from a remote collaborator (`source === 'remote'`), your pack fires redundant edits that cause CRDT ping-pong loops or dirty freshly opened files.
- **The Fix:** Start every reactive structural mutator in `systems.edit` with:
  ```ts
  if (ctx.source !== 'local') return
  ```
  The host also caps local re-entry at `MAX_LOCAL_EDIT_PASSES` (4 passes) as a safety net against oscillating packs.

### 4. Forgetting `persist: false` on Ephemeral UI or Execution Components

- **The Trap:** Calling `defineComponent('priya:timing', { target: 'node' })` without setting `persist: false`. Because `persist` defaults to `true`, trying to write that component inside `systems.present` or `observe('execution:nodeExecuted', ...)` immediately fails TypeScript compilation (and throws `assertEphemeralToken` at runtime in untyped JS).
- **The Fix:** Explicitly pass `persist: false` (and the `false` type argument if providing explicit generics) for every transient UI, preview, or profiling component:
  ```ts
  const Timing = defineComponent<{ readonly ms: number }, false>(
    'priya:timing',
    {
      target: 'node',
      persist: false
    }
  )
  ```
