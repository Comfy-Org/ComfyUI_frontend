# ADR-GRAPH-COMMANDS-graph-mutations-are-announced-as-intents-not-inferred-from-store-deltas: Graph mutations are announced as intents, not inferred from store deltas

Date: 2026-12-05

## Status

Accepted

## Decision

The agent's document minter must turn live canvas edits into document ops and
must not echo edits that came from a workflow load or from the agent itself.
Store deltas show what changed but not who caused it or why.

The graph API funnel (`LGraph.add`, `remove`, `_addLink`, `_removeLink`,
`clear`, and widget value writes) announces each mutation as a command with the
caller's provenance (`graphIntents.ts`), and the minter listens there.
Provenance is a synchronous, innermost-wins scope: `configure`, the clear of a
released workflow graph (`clearReleasedGraph`) and the other load paths that
open a `withGraphIntentSource('load', …)` scope are `load`, the CRDT applier is
`agent-remote`, and everything else is `local`. A field write on
a node its graph does not hold yet announces nothing; the following `add_node`
carries the field.

## Considered Options

- Diff store state and infer intent: cannot distinguish load, remote apply and
  local edits, and cannot tell an add from a remint.

## Consequences

Every new mutation path must raise an intent, or the agent document silently
misses it. Litegraph learns which root graph is bound to the document through a
pulled probe rather than an app import (see the graph-commands notes).
