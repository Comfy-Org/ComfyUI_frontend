# ADR-QUEUE-EXTENSIONS-0081: graphToPrompt names the virtual node that failed

Date: 2026-12-09

## Status

Proposed

## Context

While a prompt is built, `graphToPrompt` calls `applyToGraph` on every virtual
node before it serializes the graph, so those nodes can update widgets on the
nodes they feed. Pack nodes such as Custom-Scripts' Preset Text throw there to
stop the queue, and a core primitive throws when a widget callback it triggers
throws. The error reaches the Run command's toast, but nothing
marks the node that threw.

Queue submission calls `app.graphToPrompt`, which many packs wrap, so the
failure has to cross those wrappers. Some wrappers retry after repairing a
node, and some catch the error and throw their own.

## Decision

`executionUtil.graphToPrompt` wraps the `applyToGraph` call in `try/catch`.
When the thrown value is an object, it records the node's `{ id, type }` in a
module `WeakMap` keyed by that object, then returns `Promise.reject(error)`.
`takeVirtualNodeFailure(error)` is the only reader, and it removes the entry
it returns.

Queue submission's existing `.catch` takes the entry for the rejection. It
records one `virtual_node_failed` node error under the queued root graph ID
only when the lookup finds an entry, the queueing graph still has that ID, and
it has not been reloaded in place since the queue started. These are the
guards the queue's other node-error writes use. The rejection then propagates as before, so the
Run command's toast is unchanged.

Keying by the error object marks the node only when the error that reaches the
queue is the one its `applyToGraph` threw:

- A wrapper that repairs the node and retries gets a new rejection. If a widget
  serializer then fails, its error has no entry, so nothing is marked.
- A wrapper that catches the failure and throws its own error marks nothing.
- A later build that rejects with an error object an earlier build already
  reported marks nothing, because the queue took that entry.

The catch sits at the call because `docs/guidance/error-handling.md` §2 says to
convert at the untrusted call, and `applyToGraph` is extension code.
`graphToPrompt` is extension-facing and already rejects when `applyToGraph`
throws, so returning `Promise.reject(error)` passes on the rejection that the
contract already promises. It is a rethrow kept for that contract, not a new
failure; §6 forbids adding a throw across such an API. Observing the rejection
with a `.catch` on a wrapping promise instead would need an `await` before
`graph.serialize`, a microtask yield on every queue. `projectSwitchStore`'s
`recordAbort` follows the same record-then-reject pattern.

## Consequences

- No public API changes. `app.graphToPrompt` keeps its signature.
- `virtual_node_failed` is a frontend-produced catalog id
  (`ERROR-CATALOG-0078`). A thrown value without a message gets the
  cause-unknown copy.
- A thrown primitive, such as a string, cannot key a `WeakMap`. It is not
  attributed, and the queue fails with today's toast.
- A wrapper that repairs the node, retries, and then rethrows the first error
  still marks the repaired node, because that error is the one its
  `applyToGraph` threw.
- An entry recorded by a build the queue did not run, such as Export API,
  stays until its error object is collected. A later queue rejection with that
  same object marks the recorded node.
- Setting a node's error flag marks its canvas dirty, so the classic error ring
  appears at once for every node error.
