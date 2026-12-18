# Reviewing the V4-next frontend preview

Use the [events branch](https://github.com/Comfy-Org/ComfyUI_frontend/pull/25703) to run the complete stack. Review [integration](https://github.com/Comfy-Org/ComfyUI_frontend/pull/25700), [reads](https://github.com/Comfy-Org/ComfyUI_frontend/pull/25701), [edits](https://github.com/Comfy-Org/ComfyUI_frontend/pull/25702) and [events](https://github.com/Comfy-Org/ComfyUI_frontend/pull/25703) in that order. The preview reports version `[4, 0, 0]` and `STABLE === false`. The [public types](../../src/platform/extApi/types.ts) describe the module. Some earlier examples in this repository use internal handles or development tools.

## Moving away from monkey patches

**`v4_migration` is deprecated and outside the official ComfyUI API. Future API versions will omit it.** Write new nodes with the V4 APIs below. If an existing node depends on a monkey patch, the separate helper module can be a temporary step while you remove the patch.

**Registry eligibility is undecided.** The registry may decline packs that depend on `v4_migration`. Plan to remove the dependency before submission.

Rewrite just the parts of your node that need the helper. Use the [agent skill for porting custom nodes](../../.agents/skills/port-comfy-node-hooks/SKILL.md) and choose a replacement based on what the patch does.

| Existing behavior                                  | Where it belongs                                                                                            |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Add an item to a node or link menu                 | Register a [menu action](#link-menu-actions) with `ctx.menus.addAction`.                                    |
| React to local graph changes                       | Use `ctx.documents.onLocalCommit` and filter the changed IDs. See [handling an edit](#handling-an-edit).    |
| Change a widget value only in the submitted prompt | Use `ctx.queue.registerPromptTransform`. Return the value to send and leave the saved widget alone.         |
| Change the graph that executes                     | Move the routing or expansion logic to the Python node. Check the submitted prompt and the executed result. |

The temporary module at `/comfy/api/v4_migration.js` exports only `v4_migration`. Existing ports can replace a prompt patch with `v4_migration.registerLegacyVirtualResolver(ctx, definition)`. Pass the live context from `comfy.registerPack(import.meta)` and retain the returned unsubscribe function. The resolver can omit a top-level prompt entry or override unconnected widget inputs. Connected inputs take precedence. It cannot reroute links, process nested entries, or recover nodes the prompt builder already skips as virtual. Reading an older workflow through a component's `migrateLegacy` option needs no helper import.

## Starting a pack

```js
import { comfy } from '/comfy/api/v4.js'

const ctx = comfy.registerPack(import.meta)
if (!ctx.signal.aborted) {
  const doc = ctx.documents.active()
  const node = doc?.queryNodes({ type: 'KSampler' })[0]
  if (node) console.log(node.title, comfy.nodes.get(node.id)?.mode)
}
```

Modules served from one pack folder share a context. A refused registration returns an aborted signal. Use the context for registrations and document access. Read the active document when the action runs, since a user can switch tabs. Use the ID functions for snapshots and edits. In this preview `comfy.documents` is empty and `comfy.defs.extend` is absent.

A node ID survives undo and redo within its open document. Loading a workflow or closing the document retires it. A widget ID identifies a name on that node. If a legacy extension replaces the widget under that name, read the new record before acting on it. `ctx.nodes.createState()` holds temporary pack data. It is never serialized.

## Handling an edit

```js
function rename(nodeId, title) {
  const result = comfy.nodes.setTitle(nodeId, title)
  if (!result.ok) {
    console.warn(result.stage, result.failedIndex, result.reason)
  }
  return result
}
```

- `doc.dispatch(ops)` validates the operation list first. A failure at `check` changes nothing. At `apply`, a legacy veto can leave earlier operations in place. Check `createdNodes` and read current state before retrying.
- `comfy.batch(fn)` groups synchronous edits into one undo step. Each edit gets its own result. Stop on the first refusal. A later failure does not roll back earlier edits. One undo restores the step.
- `ctx.documents.onLocalCommit` listens to local edits. `doc.onCommit` also reports load, undo, redo and remote changes. For example, use `comfy.nodes.forEach(event.changedNodeIds, 'KSampler', fn)` to select one type. Synchronous responses can join the original step. Delivery stops after four passes.
- During undo and redo, refresh the view only. During a remote reaction, the host permits a direct layout-only dispatch for that document at the current checkpoint. A mixed dispatch is refused as a whole. `comfy.batch` would open a local step, so it returns `undefined` without calling its function. Avoid saved writes after awaiting work started by a remote update. The host cannot infer the origin of a later callback.

## Link menu actions

Register a link action with `ctx.menus.addAction` using `target: 'link'`. The callback receives a document and a link ID. Resolve the ID in the active graph, since other graphs can reuse it. The host checks that the original link is still present when the action starts. If the callback awaits other work, check again before writing.

This gives the KJNodes port a way to offer Convert to Set/Get through the host menu. Its Set and Get classes still use legacy node hooks.

## How this relates to Proposal H

The [hybrid guide](./ext-api-hybrid/README.md) describes a prototype with an `activate(ctx)` entry point. V4-next keeps its context services, schemas, tokens, document queries, fluent edits, presentation rules and abort-based cleanup. The published module adds folder registration and ID-based functions so automated ports can keep ordinary call sites. This combined experiment leaves the long-term packaging decision open.

The original H simulation panel runs in a Vite development build. Run `pnpm exec playwright test --project=ext-api-lab` against that build. The Chromium project tests the public module in `browser_tests/tests/nodeApi/registerPack.spec.ts`. The public module exposes `isInteracting()` for link drags, node resizes and widget drags. The host stores `present.appChrome` rules without applying them and supplies an empty `widgetMeta` to prompt transforms.

The KJNodes and rgthree browser ports still use legacy hooks for parts of their behavior. Tests use stored definitions and simulated server responses. Passing them leaves real pack servers, generation, the shared-document follower across clients and broader migration compatibility to verify.
