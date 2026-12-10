# ADR-QUEUE-EXTENSIONS-0081: graphToPrompt names the virtual node that failed

Date: 2026-12-09

## Status

Proposed

## Context

While a prompt is built, `graphToPrompt` calls `applyToGraph` on every virtual
node. Core primitives and pack nodes such as Custom-Scripts' Preset Text run
code there, and some of them throw to stop the queue. Preset Text throws
"Preset text '…' not found. Please fix this and queue again." The error reaches
the queue as a prompt-build failure, but nothing marks the node that threw.
The user gets a toast that names no node. On classic the pack also draws a red
mark on its own widget.

Queue submission calls `app.graphToPrompt`, not the function in
`src/utils/executionUtil.ts`. Packs wrap `app.graphToPrompt` to add metadata,
rewrite links or finish seed controls: Custom-Scripts, rgthree, Impact Pack,
KJNodes, Easy-Use, Use Everywhere, VideoHelperSuite and Lora Manager do so in
the acceptance pack set. Calling the util directly would skip all of them.

The public interface is `ComfyApp` in `src/types/comfy.ts`. Adding a parameter
to `graphToPrompt` there changes the extension API.

## Decision

`graphToPrompt(graph?, options?)` takes an optional
`onVirtualNodeFailure(node)` callback. When a virtual node's `applyToGraph`
does not complete, the callback receives that node's id and type. The error
propagates unchanged, so export, share and wrapper code see exactly what they
saw before.

Queue submission passes the callback through `app.graphToPrompt`, so every
wrapper stays in the path. It records the node through
`executionErrorStore.surfaceNodeErrors` with the catalog id
`virtual_node_failed`, which opens the errors overlay only when the failed
workflow is still on screen:

- When the build rejects, the record carries the error's message, if it has
  one, and the errors panel shows it next to the node.
- When a wrapper swallows the error and the build resolves without a prompt,
  the record has no message, and the queue stops instead of failing on the
  missing prompt. Use Everywhere does this while queueing. Following
  `ERROR-CATALOG-0078`, the panel then names the node and says it failed,
  without guessing a cause.

The node error ring, the errors overlay and the errors panel then work on
both renderers, as they do for backend validation errors. Callers that pass no
options keep the old behaviour.

The failure is reported once. When the errors overlay shows it, queue
submission resolves `false` instead of rejecting, as it does for backend
validation errors, so the Run command does not add a toast. When the overlay
does not open (the errors tab is off, or the user has switched workflows), the
rejection reaches the Run command's toast as before. `app.queuePrompt` keeps
its overloads: resolving `false` for a run that was not queued is what it
already does when backend validation fails. When the graph was reloaded in
place after the node failed, the node may no longer exist, so nothing is
marked and the queue reports the workflow change instead. `queuePrompt` then
resolves as any batch stopped by a workflow change does: `true`, unless an
earlier batch of the run recorded node errors.

A wrapper that forwards its arguments (`apply(this, arguments)`, `...args`)
keeps the marking. Every wrapper in the acceptance pack set forwards them.
A wrapper that calls the original without arguments loses only the marking:
the queue fails with the same error and toast as before.

## Consequences

- `graphToPrompt` has a second optional parameter. Extensions that replace it
  rather than wrap it should accept and forward it.
- `virtual_node_failed` is a frontend-produced catalog id with its own copy.
- Setting a node's error flag marks its canvas dirty, so the classic error ring
  appears without waiting for an unrelated redraw. This applies to every node
  error, not only this one.
- A build that resolves without a prompt now stops the queue, which returns
  `false`. Before, the submission rejected with a `TypeError`. Unless the
  errors overlay shows a marked node, a "Failed to queue" toast says so, even
  when no virtual node reported a failure. After an in-place reload of the
  graph, the queue reports the workflow change instead, as before.
- `executionErrorStore.surfaceNodeErrors` returns whether the overlay shows
  the errors it recorded.
- A wrapper that swallows the error but still returns a prompt is trusted:
  the prompt is queued and nothing is marked.

## Alternatives considered

**Wrap the error in a typed error that names the node.** Rejected. It needs a
new throw, which `comfy/no-new-error-throw` forbids. It also changes the
rejection that export, share and pack wrappers already handle.

**Return a result object instead of rejecting.** Rejected. Packs wrap
`graphToPrompt` and read `output` and `workflow` from its result. A new return
shape breaks them.

**Record the failure in module state that queue submission reads.** Rejected.
It is hidden mutable state, and concurrent builds such as export during a
queue would overwrite each other.

**Call the `executionUtil` function directly from queue submission.**
Rejected. It skips every pack wrapper of `app.graphToPrompt`.
