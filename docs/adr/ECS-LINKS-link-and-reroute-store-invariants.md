# ADR-ECS-LINKS-link-and-reroute-store-invariants: Link and Reroute Store Invariants

Date: 2026-12-05

## Status

Accepted

## Context

Links and reroutes keep their state in Pinia stores and are edited by the
`LinkConnector` drag machinery. The invariants below lived in code comments in
`LLink.ts`, `Reroute.ts`, `slotLinks.ts`, `LGraph.ts` and `canvas/*`. They were
moved here when the repository adopted a no-comments policy.

## Decision

### Store as source of truth (`registerLinkTopology`, `registerRerouteChain`, `slotLinks.ts`)

`LLink._state` and `Reroute._chain` are the stores' reactive proxies once
registered, so field writes are tracked and the store and object always agree.
Every site that adds a link or reroute to a graph map must register it;
`LGraph._addReroute` is the only way to populate `reroutes`. A link that loses
a first-wins id collision stays detached (`_graphScope` unset), and
unregistering it is a no-op, so it cannot corrupt the winner. Slot link reads
go through the store and replace the `input.link`/`output.links` mirrors;
floating links are never included.

### Reroutes (`Reroute`)

A reroute stores only ids and a `WeakRef` to its network and needs no
disposal. `linkIds` is derived from the links' `parentId` chains, never stored.
`floating` exists only on the last reroute of a floating chain (nearest the
input).

### Floating links (`LLink.disconnect`, `LGraph.removeReroute`, `slotFloatingLinks`)

A floating link has exactly one endpoint, so its attachment is encoded in its
own origin/target fields and nothing is stored on the slot. Floating from an
output keeps one floating link per final reroute; floating from an input lets
the final reroute hold many. A floating link is a unique branch: it is removed
when it has no parent reroute or the parent has other links. A chain cannot
float from both sides; such a reroute is removed.

### Drag operations (`LinkConnector`, `RenderLink` implementations)

`LinkConnector.state` is a plain object that is the source of truth for a drag
and may be replaced or proxied; it is dereferenced at the start of each
operation and never held across functions. `RenderLink` capability checks
return `false` instead of throwing. Floating-terminus checks run before a new
link is created, because creating it clears the floating marker. A floating
link is disconnected before re-targeting, or the target slot's cleanup would
remove it. Output drops on a reroute resolve once, before connecting, because
connecting re-anchors the chain and changes membership; results are filtered
before any connection is re-created.

## Consequences

- New code that creates links or reroutes must call the register functions.
- The legacy slot mirrors can be deleted once extensions stop reading them.
