# ADR-QUEUE-EXTENSIONS-graph-to-prompt-names-the-failed-virtual-node: graphToPrompt names the virtual node that failed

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

`executionUtil.graphToPrompt(graph)` clears `graph`'s entry in a module
`WeakMap` keyed by graph when it starts, and wraps the `applyToGraph` call in
`try/catch`. When the thrown value is an object, it records that object with
the node's `{ id, type }` as `graph`'s entry, then returns
`Promise.reject(error)`. `takeVirtualNodeFailure(graph, error)` is the only
reader. It removes `graph`'s entry and returns the node only when the entry's
object is `error`.

Queue submission's existing `.catch` takes the entry for the rejection. It
records one `virtual_node_failed` node error under the queued root graph ID
only when the lookup finds an entry, the queueing graph still has that ID, and
it has not been reloaded in place since the queue started. These are the
guards the queue's other node-error writes use. The rejection then propagates
as before, so the Run command's toast is unchanged.

Matching the latest build of the queued graph against the rejection marks the
node only when the error that reaches the queue is the one its `applyToGraph`
threw in that graph's latest build:

- A wrapper that repairs the node and retries starts a new build, which clears
  the entry. If the retry fails in a widget serializer, or the wrapper rethrows
  the first error, nothing is marked.
- A wrapper that catches the failure and throws its own error marks nothing.
- A build the queue did not run, such as Export API, leaves no entry the queue
  reads once the queue's own build of that graph starts, because that start
  clears it.
- A build of another graph records under that graph, so it cannot replace the
  queued graph's entry.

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
  (`ERROR-CATALOG-one-catalog-id-for-every-run-error-surface`). A thrown
  value without a message gets the cause-unknown copy.
- A wrapper that swallows the rejection and resolves undefined gets today's
  behavior: nothing is marked.
- A thrown primitive, such as a string, is not recorded, because two throws of
  one string are indistinguishable. The queue fails with today's toast.
- A build of the same graph that starts while a wrapper delays the queue's
  rejection clears or replaces the queue's entry, so nothing is marked. If that
  build throws the same error object from another node, that node is marked.
- A wrapper that drops its arguments builds `app.rootGraph`. When that is not
  the queued graph, nothing is marked.
- Setting a node's error flag marks its canvas dirty, so the classic error ring
  appears at once for every node error.
