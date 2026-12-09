# 1-Page Mental Model & V1 → Hybrid Cheat Sheet

Use this page when you know _what_ you want your custom node to do and want the right Hybrid API primitive in ten seconds.

## Visual Decision Tree: Which Lane Do I Reach For?

```mermaid
flowchart TD
  Start["What does your extension need to do?"] --> Q1{"Should Ctrl+Z undo it\nand save it in workflow JSON?"}

  Q1 -- "Yes (Graph / Persisted State)" --> Q1A{"Triggered by another edit?"}
  Q1A -- "Yes (e.g. dynamic slots)" --> LC["ctx.documents.onLocalCommit\n-> doc.edit(tx => ...)"]
  Q1A -- "No (menu / button / drag)" --> EDIT["doc.edit(tx => ...,\n{ coalesceKey? })"]
  Q1A -- "Clamp/snap widget value" --> NORM["ctx.rules.registerWidgetNormalizer\n(pre-commit, 1 undo step)"]

  Q1 -- "No (Derived UI / Live Status)" --> Q2{"Driven by graph state\nor live queue events?"}
  Q2 -- "Graph state (hide/disable/size/slots)" --> PRES["ctx.present.forNode(Spec, ...)\n(Monotone lattice, read-only)"]
  Q2 -- "Live run (status/progress/previews)" --> EXEC["ctx.queue.onNodeExecuting / Executed\n-> present.setStatus / setProgress"]
  Q2 -- "Non-serialized preview widget" --> ATT["ctx.widgets.attachToNodeTypes\n+ persist: false component"]

  Q1 -- "At Queue / Prompt Time" --> Q3{"Upload media, expand text,\nor rewrite legacy virtual nodes?"}
  Q3 -- "Upload media / expand / template" --> PIPE["ctx.queue.registerPromptTransform\n('prepare' -> 'expand' -> 'template')"]
  Q3 -- "Legacy virtual node (sunset)" --> LEG["@deprecated registerLegacyVirtualResolver\n(migrate to Python V3)"]
```

---

## V1 Anti-Pattern → Hybrid Safe Replacement

| Legacy V1 Pattern                                   | What Went Wrong in V1                                                  | Hybrid API Replacement                                                                                |
| :-------------------------------------------------- | :--------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------- |
| `nodeType.prototype.onNodeCreated = ...`            | Prototype chains broke when 2+ packs wrapped the same hook             | `ctx.present.forNode(...)`, `ctx.documents.onLocalCommit(...)`, `ctx.rules.*`                         |
| Holding `LGraphNode` refs or raw numeric IDs (`41`) | Stale dead objects after Ctrl+Z; silent ID reuse & subgraph collisions | Generation-scoped opaque `NodeId` (`${graphId}/${gen}/${localId}`)                                    |
| `widget.hidden = true` or splicing `node.widgets`   | Corrupted positional `widgets_values` on save/undo; load-order fights  | `ctx.present.forNode(...)` with monotone lattice (`hidden > disabled > visible`)                      |
| Fixing a widget value inside `widget.callback`      | Created a 2nd undo step (Ctrl+Z bounce trap)                           | `ctx.rules.registerWidgetNormalizer(...)` (runs pre-commit inside 1 undo step)                        |
| Listening to graph changes for dynamic slots        | Fired on `Ctrl+Z` (wiped redo stack!) and echoed CRDT syncs            | `ctx.documents.onLocalCommit(...)` + `tx.node(id).addInput` / `removeInput`                           |
| `for (const n of nodes) n.mode = 4`                 | Created N separate undo steps; half-applied on error                   | Single atomic `doc.edit(tx => { for (const id of ids) tx.node(id).mode('bypass') })`                  |
| Writing arbitrary keys onto `node.properties`       | Namespace collisions between packs; non-JSON values lost silently      | `defineComponent(key, { schema: t.* , migrateLegacy })` (strict savable JSON)                         |
| `document.execCommand('insertText')` on textareas   | Broke across browsers and conflicted when 2 packs bound the same key   | `ctx.editors.registerTextCommand(...)` (single-winner host keymap + conflict log)                     |
| Overwriting `node.badges = [...]`                   | Clobbered badges added by every other installed pack                   | `present.setStatus(nodeId, { level, text })` (one status per pack and node)                           |
| Mutating `LGraph` during `graphToPrompt`            | Half-thrown exceptions corrupted the user's live workflow              | `ctx.queue.registerPromptTransform({ stage: 'prepare' \| 'expand' \| 'template' })` + `abortPrompt()` |
| `window.addEventListener(...)` without teardown     | Memory leaks & duplicate handlers on hot-reload                        | Pass `ctx.signal` (all `ctx.*` registrations auto-dispose on abort)                                   |
| `LiteGraph.registered_slot_in_types['IMAGE'] = ...` | Packs hijacked core wire colors and fought each other                  | `ctx.defs.setTypeColor('MY_CUSTOM_TYPE', '#...')` (single-owner, core types protected)                |
