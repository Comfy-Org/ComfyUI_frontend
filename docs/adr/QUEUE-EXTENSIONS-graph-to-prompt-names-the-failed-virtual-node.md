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

`core/graph/promptBuildState` keeps, per graph in a module `WeakMap`, a count
of builds begun and the failure of the latest one. `graphToPrompt(graph)` calls
`beginPromptBuild(graph)`, which counts the build and clears the failure, and
wraps the `applyToGraph` call in `try/catch`. It passes what was thrown to
`recordVirtualNodeFailure`, which keeps an object with the node's `{ id, type }`
unless a later build of the graph has begun, and then returns
`Promise.reject(error)`.

Queue submission reads `getPromptBuildCount(queueingGraph)` just before it
calls `app.graphToPrompt(queueingGraph)`. Its existing `.catch` passes that
count and the rejection to `virtualNodeFailureSince`, which returns the node
only when exactly one build of the graph began since and that build's recorded
object is the rejection. Any other count means the queue cannot tell which
build threw, so nothing is marked. The queue then records one
`virtual_node_failed` node error under the queued root graph ID only when
the lookup finds an entry, the queueing graph still has that ID, and
it has not been reloaded in place since the queue started. These are the
guards the queue's other node-error writes use. The rejection then propagates
as before, so the Run command's toast is unchanged.

So the node is marked only when the error that reaches the queue is the one its
`applyToGraph` threw in the only build of the graph during the attempt:

- A wrapper that repairs the node and retries makes a second build, so nothing
  is marked, whether the retry fails in a widget serializer or the wrapper
  rethrows the first error.
- A wrapper that catches the failure and throws its own error marks nothing.
- A build that finished before the attempt, such as Export API, is outside the
  attempt's count, and the queue's own build clears its failure.
- A build of the same graph during the attempt, such as Export API while a
  wrapper delays the rejection, makes the count two, so nothing is marked, even
  when it throws the same object from another node.
- A build of another graph is counted under that graph, so the queued node keeps
  its mark.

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
- A build of the same graph during the attempt leaves the attempt's own
  failure unmarked, because the queue cannot tell which build threw.
- A wrapper that calls the original build more than once, such as a retry
  without a repair, marks nothing, even when every build threw from one node.
- A wrapper that drops its arguments builds `app.rootGraph`. When that is not
  the queued graph, nothing is marked.
- Setting a node's error flag marks its canvas dirty, so the classic error ring
  appears at once for every node error.
