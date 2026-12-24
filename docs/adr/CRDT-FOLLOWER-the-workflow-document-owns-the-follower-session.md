# ADR-CRDT-FOLLOWER-the-workflow-document-owns-the-follower-session: The Workflow Document Owns the Follower Session

Date: 2026-11-04

## Status

Proposed

## Context

Drafted against [FRONT-3582](https://linear.app/comfyorg/issue/FRONT-3582).
It is a draft: it records the ownership decision and the migration order, and
it is not in force until frontend maintainers ratify it. Ratification is owed
by the owners of the follower seam — `DrJKL`, who owns the FE-2504 rewrite
this builds on, with `dante01yoon` for the panel and session surface — and the
product direction in Decision 4 was already approved by Christian Byrne (see
Notes).

The follower is the inbound half of the in-app agent: the host applies ops to
a shared Yjs document and broadcasts the result, and the frontend replays that
document onto the live `LGraph`
([CRDT-FOLLOWER-in-app-agent-crdt-follower-and-distribution-resolved-boundaries](CRDT-FOLLOWER-in-app-agent-crdt-follower-and-distribution-resolved-boundaries.md)).
This record is about **who owns that replica's lifetime**, not about how a
frame is applied.

### What owns it today

Read from `main` at `13368a2439`:

- `DockedAgentPanel.vue:37` renders `AgentPanelRoot` under `v-if="docked"`,
  where `docked` is `agentPanelStore.isVisible`
  (`agentPanelStore.ts:251`, `enabled && isOpen`). `isOpen` is flipped by the
  topbar button through `toggle()` (`agentPanelStore.ts:331`). Closing the
  panel is therefore an ordinary one-click action that **unmounts** the panel
  root.
- `AgentPanelRoot.vue:1210` is the only production call site of
  `useAgentCrdtFollower`. The follower runs in an `effectScope` created inside
  that component (`useAgentCrdtFollower.ts:347`).
- `startAgentCrdtFollower` constructs the whole seam in that scope:
  `DocFrameClient`, `LayoutFollowerBridge` — which owns the semantic replica,
  `private followerDoc = new FollowerDoc()` (`layoutFollowerBridge.ts:69`) —
  `AgentCrdtDocLifecycle`, `AgentCrdtProjection` and the op sender
  (`useAgentCrdtFollower.ts:434-458`).
- `onScopeDispose` tears all of it down, including `projection.destroy()`,
  `bridge.destroy()` — which calls `followerDoc.destroy()`
  (`layoutFollowerBridge.ts:314`) — and `sender.detach()`
  (`useAgentCrdtFollower.ts:1263-1291`). The same teardown reports every
  collected-but-unapplied document frame as `discarded`
  (`useAgentCrdtFollower.ts:1282-1285`).
- `AgentPanelRoot.vue:1737-1796` detaches `docOpMinter` and stops the session
  in `onBeforeUnmount`; several of its drop reasons are literally
  `'panel_closed'`.
- The only thing that survives the unmount is a single `sessionStorage` slot,
  `Comfy.Agent.CrdtDocId` (`agentCrdtDocLifecycle.ts:32`): one document id, no
  document key, a page-session nonce and a five-minute TTL. Its own comment
  (`agentCrdtDocLifecycle.ts:10-31`) records that this is bounded rather than
  closed for a same-tab workflow switch.
- `CRDT-FOLLOWER-in-app-agent-crdt-follower-and-distribution-resolved-boundaries`'s glossary states the lifetime as implemented: _"Follower
  lifetime: resources between product enablement and disablement or unmount."_

So the replica's lifetime is the panel component's lifetime. Three disturbances
are already handled correctly and show what the intended contract is:

| Disturbance                    | Replica                                                                                                                                                            | Pending human ops                                                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Editor tab goes inactive       | kept; resubscribe is a state-vector delta (`useAgentCrdtFollower.ts:1184-1201`)                                                                                    | parked ([CRDT-WRITE-hold-pending-human-ops-across-tab-suspension](CRDT-WRITE-hold-pending-human-ops-across-tab-suspension.md))             |
| Socket drops / retries exhaust | kept; `reconnect()` resubscribes (`layoutFollowerBridge.ts:247`)                                                                                                   | retained ([CRDT-REPLAY-retain-exhausted-operations-for-same-page-replay](CRDT-REPLAY-retain-exhausted-operations-for-same-page-replay.md)) |
| Sequence gap                   | kept; delta replay, never a wipe ([CRDT-RECOVERY-lineage-gated-replay-for-sequence-gap-recovery](CRDT-RECOVERY-lineage-gated-replay-for-sequence-gap-recovery.md)) | unaffected                                                                                                                                 |
| **Panel closed**               | **destroyed**                                                                                                                                                      | **drained as `detached`** (`opSender.ts:827-843`)                                                                                          |

Panel visibility is the one disturbance that still destroys the replica and
discards the write queue, and it does so only because the owner is a component
that panel visibility unmounts.

### What that costs, concretely

**A. An agent edit made while the panel is closed can be dropped from the
canvas, and the next message makes the drop authoritative.** Closing the panel
does not stop the turn: `useAgentSession.stop()` unsubscribes the local stream
and aborts client-side turn tracking (`useAgentSession.ts:1145-1168`); it calls
no server stop. The host keeps applying ops. On reopen the replica is new and
its state vector is empty, so the host answers with the whole current document
(`CRDT-RECOVERY-lineage-gated-replay-for-sequence-gap-recovery`: _"When the known value is absent or stale, the host
ignores the follower's state vector and returns the whole current document"_).
That frame arrives as an ordinary `doc_update` on an unchanged lineage, so no
`doc_reset` is synthesized (`layoutFollowerBridge.ts:488-507`), so
`AgentCrdtProjection` applies it in `merge` mode —
`replaceOnNextFrame` has exactly one caller, `onDocReset`
(`useAgentCrdtFollower.ts:980`), and `removeAbsent` runs only under
`mode === 'replace'` (`liveGraphApplier.ts:852`). An empty replica receiving a
whole document produces adds and no removes, and `merge` cannot express _"the
document no longer holds X"_. A node, link or widget the agent deleted while
the panel was closed therefore stays on the canvas. Then
[CRDT-AUTHORITY-human-canvas-authority-and-draft-reconciliation](CRDT-AUTHORITY-human-canvas-authority-and-draft-reconciliation.md)
clause 1 makes the posted canvas authoritative for the next human turn, so the
next message writes the stale node back into the document. The agent's edit is
reverted and nobody is told.

**B. Human edits around a panel close are lost in both directions.** With the
panel closed `docOpMinter` is detached, so a canvas edit mints nothing at all;
and the sender's `detach()` drains whatever was in flight or queued as
`detached` without delivering it. `CRDT-REPLAY-retain-exhausted-operations-for-same-page-replay` already decided this is
wrong and names the fix: _"Closing or remounting the agent panel does not end
the page session and must not discard a retained operation… An implementation
may instead make the sender itself page-session-owned so panel teardown does
not detach it."_ Its Status records the gap: _"Panel teardown still drains held
batches, so the page-session lifetime below is not met yet."_ The production
evidence is on FRONT-3582: an `unconfirmed` and an `undeliverable` settlement
3 ms apart on frontend `1.59.5`, both `code=detached`, from one
`opSender.detach()` → `drainOutstanding()` teardown.

**C. A latent mis-bind the current wiring hides.** The persisted rebind path
(`restorePersistedTarget`, `useAgentCrdtFollower.ts:1203-1216`) would subscribe
to whichever document last confirmed a subscribe and project it onto whatever
root graph is on screen. It is unreachable from `AgentPanelRoot` today, because
`isFollowerActive` is false whenever `boundWorkflowId` is null
(`AgentPanelRoot.vue:1174-1195`), so the `(null, active)` state the branch needs
never occurs outside tests. A per-document owner must not resurrect it: a
session keyed by its own document never has to guess which document it holds.

The replica cannot provide the recovery the invariants promise unless it
outlives the disturbance. State-vector delta replay (`CRDT-RECOVERY-lineage-gated-replay-for-sequence-gap-recovery`
rules 1-3) is a property of a replica that survives; a replica that dies takes
its resume token with it and every recovery becomes a cold seed.

## Decision

1. **The workflow document owns the follower session, for as long as that
   document is open in this page session.** The owner is a registry keyed by
   workflow document id, not `AgentPanelRoot.vue`. A session is created when a
   document binds to a doc host. Panel visibility, panel mount, thread switch
   and editor-tab activity change what a session _does_; they never change
   whether it exists.

   **Disposal is by holder count, not by any single close.** Because Decision 3
   lets two editor tabs resolve to one document id, "the document closed" is
   not an event any one tab can report. The registry therefore hands out a
   lease: a holder acquires a session for a document id, and the session is
   disposed when the last lease is released — never when the first is. A panel
   is not a holder, since by Decision 2 it only consumes. Holders are the open
   editor tabs bound to that document id, so a session outlives any one tab and
   dies with the last one.

   This is the idiom the agent event source already uses rather than a new
   mechanism: `agentEventSource.ts:167-174` keeps the socket alive while any
   subscriber holds a listener and calls `disconnect()` only when
   `listeners.size === 0`. A lease that is acquired twice and released once must
   leave the session running, and a double release of one lease must not
   decrement twice.

2. **The Agent panel consumes a session; it does not construct one.**
   `useAgentCrdtFollower` resolves the session for the document the panel is
   bound to. Nothing under `src/workbench/extensions/agent/crdt/` reads panel
   state, tab bindings or the active tab: a session is given its document id,
   its graph accessor and its transport.

   **So the transport cannot stay panel-owned either.** Today
   `AgentPanelRoot.vue:263-269` constructs both the agent event source
   (`events`) and the doc-frame transport over it (`docTransport`), and
   destroys the transport in `onBeforeUnmount`. A registry that retained only
   the replica and the sender would leave a session whose transport the panel
   had just destroyed — unable to receive an update or to resubscribe, which is
   worse than today's honest cold seed. Both are therefore **page-session
   resources**, created and owned outside the panel for the lifetime of the
   page, and the panel receives them exactly as it receives a session.

   The event source needs no new lifetime machinery for this, only a surviving
   subscriber: its socket is already reference-counted by listener count, so it
   closes today because panel teardown drops the doc-frame tap
   (`agentDocFrameTransport.ts:49-52`) and the session stream at the same time,
   taking `listeners.size` to zero. A session that holds its own tap keeps the
   socket open by that existing rule.

3. **At most one replica per document id.** The registry returns the existing
   session for an id and never mints a second `FollowerDoc` for it. Two editor
   tabs that resolve to one workflow id — reachable, because an imported JSON
   file can be opened twice with one id
   ([AGENT-BINDING-document-identity-gates-persisted-workflow-tab-bindings](AGENT-BINDING-document-identity-gates-persisted-workflow-tab-bindings.md))
   — share one replica and one lineage. This is the KEEP-ALIVE rule that
   bootstrap forks from one seeded snapshot and never independently re-seeds
   the same base; a per-document refactor is exactly where it would break.
   Sharing is what makes disposal a lease rather than a close, which is why
   Decision 1 counts holders.

4. **The minter and the sender share the session's lifetime.** Panel teardown
   no longer detaches `docOpMinter` or the op sender, which discharges
   `CRDT-REPLAY-retain-exhausted-operations-for-same-page-replay`'s open clause by the second implementation it permits.
   Ops minted while the panel is closed are held and replayed after the next
   acknowledged resubscribe, with their original `op_id` — identity is still
   minted once and never regenerated.

5. **The replica is replaced only on a lineage break, and every projector is
   told first.** Unchanged from `CRDT-FOLLOWER-in-app-agent-crdt-follower-and-distribution-resolved-boundaries` and `CRDT-RECOVERY-lineage-gated-replay-for-sequence-gap-recovery`:
   an explicit `doc_reset`, a `lineage_seq` change adopted on
   `doc_subscribed`, or the reset synthesized after a re-minting or conflicting
   `doc_reseed_result`. Session disposal destroys its replica rather than
   replacing it. **Panel teardown stops being a replacement path**, so a panel
   close joins tab inactivity, a reconnect and a sequence gap as a
   state-vector resubscribe on the surviving replica.

6. **Layout is untouched.** `layoutStore` keeps one page-lifetime layout
   `Y.Doc`, reset per root graph
   ([CRDT-LAYOUT-layout-store-owns-its-ydoc-for-the-page-lifetime](CRDT-LAYOUT-layout-store-owns-its-ydoc-for-the-page-lifetime.md)
   clauses 1-2). A follower session does not acquire, hold, swap or dispose a
   layout document, and there is no per-document layout doc: that ADR rejected
   that, and merging the two lineages would wipe local layout for every graph.
   Remote geometry still reaches layout only as `LayoutOperation`s inside
   `layoutStore.withActor`
   ([CRDT-LAYOUT-crdt-layout-intent-and-local-measurement](CRDT-LAYOUT-crdt-layout-intent-and-local-measurement.md)).
   One semantic replica per document, one layout document per page, composed
   and never merged.

7. **A cold seed is declared, never silently merged.** A frame answering a
   subscribe whose state vector was empty is a whole-document frame, not a
   delta, and the applier is told which kind it has. The canvas stays
   authoritative on a cold seed — `CRDT-AUTHORITY-human-canvas-authority-and-draft-reconciliation` clause 1 makes the
   posted draft the reset request — so a session does not delete live entities
   to match the document. It marks the target `canvasMayBeStale` and reports
   the divergence, so the person is told rather than left to discover that an
   agent edit was reverted by their next message. Choosing `replace` on a cold
   seed instead would change `ADR-CRDT-AUTHORITY-human-canvas-authority-and-draft-reconciliation`'s authority rule and is out of scope here.

8. **Session count is not a licence to exchange state between sessions.** Two
   sessions for two documents never trade updates, state vectors or ops. Each
   follows its own host lineage one-way, and a follower still never writes the
   shared doc.

## Alternatives considered

- **Keep the panel as owner and transfer state across remounts.**
  `CRDT-REPLAY-retain-exhausted-operations-for-same-page-replay` permits this for the sender: teardown hands every
  retained op to a page-session owner that the next instance resumes from.
  Rejected as the general answer, because it fixes one of the four things the
  panel owns. The replica, its lineage, its state vector and the minter would
  each need their own transfer, and a transfer is a second copy of the
  lifetime with its own failure mode — an incomplete handoff is
  indistinguishable from a cold start, which is the defect being removed.
  Moving the owner once removes the need for any handoff.

- **Make the follower a module singleton, like `layoutStore`.** Rejected: it
  gets the lifetime right and the identity wrong. One singleton can hold one
  document, so every workflow switch would re-mint it, which is the current
  behaviour with a longer-lived container. `layoutStore` can be a singleton
  because one layout document legitimately holds every root graph under scoped
  keys (`ADR-CRDT-LAYOUT-layout-store-owns-its-ydoc-for-the-page-lifetime` clause 1); a semantic replica is per document by construction,
  since its lineage and state vector belong to one host document.

- **Key the registry on the editor tab path instead of the document id.**
  Rejected: paths collide. Every anonymous draft shares one default path,
  which is the collision `AGENT-BINDING-document-identity-gates-persisted-workflow-tab-bindings` exists to gate, and two tabs can
  hold one document. Tab path is a presentation fact; lineage belongs to the
  document.

- **One session per open document, created eagerly for every tab.** Rejected
  for now: a document with no doc host has nothing to follow, and subscribing
  for every open tab multiplies catch-up traffic on page load for no
  user-visible gain. Creation stays on the bind-to-doc-host edge.

- **Fix only the sender (hold ops across panel close) and leave the replica
  panel-owned.** Rejected: it closes cost B and leaves cost A, and it leaves
  the worse shape in place — human edits held for a document whose replica no
  longer exists, so a replay has no state vector to replay against.

- **Treat the panel-close re-seed as a `doc_reset`.** Rejected: it is not a
  lineage break. Synthesizing one would make the client announce a reset the
  host never sent, discard legitimate pending state (`onDocReset` aborts the
  sender and clears pending frames), and move a `replace`-mode whole-document
  apply onto a path where `CRDT-AUTHORITY-human-canvas-authority-and-draft-reconciliation` says the canvas wins.

- **Keep the `sessionStorage` doc-id slot as the continuity mechanism.**
  Rejected: it is one unkeyed slot with a five-minute TTL, it preserves an id
  rather than a replica, so continuity still costs a cold seed, and its own
  comment records the same-tab switch case as unclosed.

## Migration stages and enforcement

Each stage names the invariants it is at risk of breaking and the guard that
fails loudly if it does. The house rule is an ADR _and_ at least one
machine-enforced guard whose message names the broken invariant and links this
record, using the centralized `assert(cond, msg)` from `packages/shared-frontend-utils/src/assert.ts`
(DEV throws, production reports). Stages 1-3 are landable on the current
shared root graph. **Stage 4 is not**, and must wait for
[#21571](https://github.com/Comfy-Org/ComfyUI_frontend/pull/21571).

**Stage 0 — pin the behaviour before moving it.** Two black-box cases, red on
current `main`, under `browser_tests/tests/agent/`: (a) with one widget edit in
flight and one queued, closing and reopening the panel still delivers both to
the document; (b) a node the agent deletes while the panel is closed is not
still on the canvas after reopening, or the person is told the canvas is
stale. Harness-first QA is mandatory here: unit coverage of the holders does
not substitute, and FRONT-3582's own acceptance note says not to close this
evidence on unit coverage alone. Guard: the specs themselves.

**Stage 1 — move the owner.** Two steps, in this order, because the second is
useless without the first.

_Stage 1a — the transport becomes page-session owned._ Move `events`,
`docTransport` **and the identity resolver that feeds the follower's user id**
out of `AgentPanelRoot.vue`'s setup into a page-session owner, and remove the
`onBeforeUnmount(() => docTransport.destroy())` and
`onBeforeUnmount(() => agentIdentity.stop())` calls that make panel teardown
drop the tap and the identity. That resolver (`resolveAgentIdentity`,
`AgentPanelRoot.vue:271-282`) and the `agentSocketIdentity` watcher that calls
`events.reconnect()` / `agentIdentity.reset()` on an account or workspace
change (`:284-314`) must move together: `agentUserId`
(`AgentPanelRoot.vue:1188-1190`), the value `useAgentCrdtFollower` is given as
`userId`, reads `agentIdentity.state.value` directly, so moving only the
transport would leave the follower's identity input, and its reconnect-on-
account-change behaviour, torn down by the same panel close Stage 1a exists to
stop affecting. The panel receives all three instead of constructing them.
Nothing else moves yet, so the follower seam still disposes with the panel and
the user-visible behaviour is unchanged except that the agent socket and
identity are no longer closed by a panel close.

**The page-session owner is created lazily, on first use, not at page load**
(`useAgentPageSession`, `agentPageSession.ts`) — the same edge-triggered rule
Decision 1 applies to document sessions, and for the same reason the
alternatives reject eager per-tab creation. This is worth stating rather than
leaving implied, because the resolver being moved starts its initial
`rest.getIdentity()` lookup during construction: tying that request to the
page-session owner means it is made on first agent use and does not become a
new request on the cold page-load path. A page with no agent use opens no
socket and asks for no identity.

**Everything page-lifetime is constructed _inside_ the owner's detached
`effectScope`, not merely referenced from it.** This is the implementation rule
that is easiest to get subtly wrong, so it belongs here rather than in a code
comment. A module-level singleton does not change the active Vue scope, and the
first resolution of the page session runs synchronously inside
`AgentPanelRoot.setup()`. So an event source constructed outside the detached
scope registers `createAgentEventSource`'s `useTimeoutFn` reconnect timer
against the panel via `tryOnScopeDispose`: closing the panel during a pending
backoff would cancel the retry while the transport and its doc tap survive,
leaving a connection that can never come back — strictly worse than the cold
seed this record removes. One scope owns the event source, the doc-frame
transport and the identity watcher, and only an explicit page teardown stops
it. The same reasoning is why a panel close must never call that teardown.

**The identity source is passed into the owner, not imported by it.** Also an
implementation constraint with a non-obvious reason: the owner module is
reached from `AgentPanelRoot.vue`'s import graph, so importing the auth,
API-key and workspace stores there puts them on a path they were not on
before, which hung an unrelated suite's app bootstrap. The caller already
imports those stores, so handing over a getter keeps the import graph
unchanged while the watcher still lives, and still survives, in the page's own
scope — which is the property that matters. Prefer a getter parameter over a
direct import at this seam.

**As landed, Stage 1a moved `events`, `docTransport` and the
`agentSocketIdentity` watcher, and left `resolveAgentIdentity` itself
panel-owned.** The split is deliberate, not an omission. The watcher is the
half that governs the socket's credentials, so it had to move with the socket —
leaving it behind would let a sign-out or workspace switch made while the panel
is closed leave a live socket authenticated for the previous context. The
resolver only feeds the follower's `userId`, and the follower seam is still
panel-owned until Stage 1b, so moving the resolver alone would split one
lifetime across two owners without closing anything. It moves in Stage 1b
beside the seam it serves. The credential risk is already discharged in the
meantime, because the socket re-authenticates on the identity change itself.

_Stage 1b — the session registry._ Add the document-keyed registry with the
lease semantics of Decision 1; `AgentPanelRoot.vue` resolves instead of
constructing; panel mount and unmount stop creating and destroying the seam.

**As landed, Stage 1b moved the lifetime and not the instancing, and the
difference is worth stating because it is the next reader's first question.**
`followerSessionRegistry.ts` is the document-keyed holder ledger: it mints the
session on the first claim, hands the same session to every later claim,
disposes only when the last holder releases, and never lets a repeat release of
one handle decrement the holder count twice. A repeat release still trips the
assertion diagnostic. The seam now runs in a
detached scope the registry owns (`useAgentCrdtFollower.ts`), so a panel
unmount releases a claim. The page claims the session on behalf of the open
editor tab bound to the document (`retainAgentFollowerSessionsForPage`) and
never releases on panel teardown, so the replica, the projection and the op
sender survive a panel close. Disposal is the product gate being revoked or
the page session tearing down — `destroyAgentPageSession` releases the follower
sessions with the transport they follow over, because a session whose
transport is gone can neither receive an update nor resubscribe.

What is **not** done is one seam instance per document. Today's seam follows a
document id and deliberately carries workflow A's unsent operations across a
switch to B; `crossWorkflowPending.test.ts` pins exactly that, including A's
op reaching the transport tagged for A after B is bound. Instancing per
document would break that pin and the twenty unit-only scenarios collected on
FRONT-3582, which is Stage 4's declared cost and not a side effect to take
here. So a rebind acquires the next document's claim **before** releasing the
previous one: the holder count never reaches zero, and the ledger's key moves
without the seam being disposed. Decision 3's "at most one replica per document
id" therefore still holds, by there being at most one session at a time rather
than by instancing; a second concurrent document is Stage 4 territory.

A consumer claims the session with **no** document id, because Decision 1 says
a panel is not one of the document's holders. It still has to claim, or there
would be no session for it to consume before the page retains one.

**A session's inputs split two ways, and the split is the part a reader has to
get right.** The transport and the applier dependencies are captured once from
the consumer that minted the session, because the transport _is_ the owner's
identity and the applier dependencies read only page-lifetime singletons, so
neither goes stale when the panel that supplied them remounts. Everything that
reads consumer-instance state — the active-target flag, the user id, the graph
accessor, the canvas and lineage lookups and the event handlers — is read from
the _live_ consumer on every call instead, so a remount installs its own with no
handoff. That is the whole reason the owner exists: an incomplete handoff is
indistinguishable from a cold start, which is the defect this stage removes.

Two implementation facts that cost a cycle each, recorded so they are not
rediscovered. **A freshly mounted panel reads a null binding before its session
restores one**, so the owner treats a null from a consumer that did not bind as
silence rather than as an unbind — otherwise a remount drops the subscription
this stage exists to keep. And **session identity includes the transport**, not
only the document: the owner is keyed by the doc-frame transport, which is one
per page in production and is what keeps two independent clients from sharing a
replica in the tests that model a second tab.

**The page claim watches the gate and the document id separately, and that
split is load-bearing rather than stylistic.** The two edges want opposite
scheduling, so one combined watcher cannot serve both. The gate edge must be
**synchronous** in both directions: a revoked session has to be gone before
anything can read it, and a same-tick false/true pulse has to leave the page
holding the fresh session rather than nothing. The document-id edge must be
**deferred**, because the id is first written from _inside_ the registry's own
`create()` — so a synchronous claim on that write re-enters `acquire()` before
it has installed the entry, the inner call sees no session and mints a second
detached replica for the same document, and the outer call then overwrites it.
The orphan keeps a `doc_subscribe` and a transport tap that nothing can ever
release, which is Decision 3's one-replica-per-document rule broken by the very
mechanism meant to enforce it. The holder-count `assert` in the create path
cannot see that, because the count genuinely is zero at the moment of re-entry,
so the registry **refuses a claim raised from inside the minting call**, and the
refusal is a returned value: `acquire` is `FollowerSessionLease<T> | null`, and
null means no claim was taken. The refusal cannot be an `assert` alone, for the
reason this ADR already gives about repeat release — `packages/shared-frontend-utils/src/assert.ts` throws
in DEV and otherwise only reports, so a production re-entry would report and
then carry straight on into `create()`. With a factory that acquires again on
every construction, that can continue until the call stack is exhausted. A
factory that re-enters only once instead creates one extra replica. These
counterexamples use production-mode environment stubs in Vitest, rather than a
production-bundle execution.
Returning the refusal rather than throwing it is `docs/guidance/error-handling.md`
§1, and it is also the better outcome: the refused caller takes no claim and
mutates nothing, so the page ends a re-entrant pass holding the claim it already
had while the outer claim still installs exactly one replica. The caller's
scheduling is what avoids the arrangement; the refusal is what stops a future
caller losing replicas silently when it does not, and the DEV-only throw cannot
be read as covering it. Deferring is safe
because nothing inside the registry writes the product gate, so the
synchronous half can never fire during construction. The two halves are
`trackGateEdgeSynchronously` and `trackDocumentEdgeAfterSessionCreationReturns`
in `useAgentCrdtFollower.ts`; collapsing them back into one watcher is the
obvious cleanup and it reintroduces the defect, which
`followerSessionLifetime.test.ts` pins in both directions.

**The acceptance evidence is the state vector, not the subscribe count.**
Reopening the panel still resubscribes, because the panel's target goes
inactive and active again, which is an ordinary resubscribe on every other
disturbance too. What distinguishes a surviving replica is what the subscribe
carries: `browser_tests/tests/agent/agentPanelCloseKeepsConnection.spec.ts`
asserts the second `doc_subscribe` carries a different state vector from the
first, and with the page claim removed it carries the empty-document vector
`AA==` — the cold seed whose merge cannot express cost A's deletion. A test
that counted subscribes would pass either way.

FRONT-3582's first falsifiable check names `useAgentCrdtFollower(` in
`AgentPanelRoot.vue` because, before this stage, calling the composable was
constructing the seam. It is now a non-owning consumer facade, so the
enforceable statement of the same invariant is the `session-owns-follower-lifetime`
rule in `scripts/check-follower-invariants.ts`: `new LayoutFollowerBridge(`,
`new AgentCrdtProjection(` and `startAgentCrdtFollower(` only inside the
session owner, and `new FollowerDoc(` only inside the bridge that replaces its
own replica on a lineage break.

**"Change no behaviour" means no change to how a frame is applied** — the
applier, the projection and the recovery rules are untouched. It does not mean
no observable change: the whole point of the stage is that a panel close stops
destroying the replica and stops closing the socket, which is the Negative
consequence recorded below about a subscription the user cannot see. Keep
today's semantics for everything else, including "my graph is readable only
while my document's tab is active", which the shared root still requires. An
account or workspace change while the panel is closed must still reconnect
the socket and reset identity exactly as it does today while the panel is
open — Stage 1 acceptance covers that transition explicitly, not only the
panel-open case.

**The watched tuple is `[account, teamWorkspace, hostWorkspace]`**, so a
host-workspace change is a trigger too, and the rule moved verbatim rather
than being rewritten (`needsReauthentication`, `agentPageSession.ts`). It
carries exactly one exception, and it is deliberate: when the account is
unchanged and non-null and both the current `teamWorkspace` and
`hostWorkspace` read as null, reconnect and reset are skipped. Read as a bare
condition that looks like a missing trigger, so state the reason — it absorbs
the transient null window of an ordinary workspace refresh, which would
otherwise bounce a healthy connection. Stage 1 acceptance names the
host-workspace trigger and this exception explicitly, so neither is mistaken
for an oversight by the next reader: a change to any slot of the tuple
reconnects and resets while the panel is closed, except inside that one
window.
_Invariants at risk:_ the replica is replaced only on a lineage break, and a
reconnect recovers by state-vector delta rather than a wipe; one replica per
document id.
_Guards:_ an `assert` in the registry's create path naming the one-replica-per-
document rule and linking this ADR; a returned refusal — null from `acquire` —
for a claim raised from inside the minting call, which has to be real control
flow rather than an assertion for the same reason the repeat release below
cannot rely on one; a release-idempotency guard — each lease
handle tracks whether it has already released, and a second release of the
_same_ handle is a no-op, since a holder-count floor of
zero cannot catch it: with two distinct holders A and B outstanding (count 2),
releasing A's handle twice reads 2 → 1 → 0 without ever going negative, so a
below-zero assert alone would silently dispose the session while B still holds
a lease. **Per-lease idempotency is the enforcing control here, not the
floor**, and the distinction is load-bearing twice over: the floor cannot
observe the case at all, and in production `packages/shared-frontend-utils/src/assert.ts` only reports,
so an invariant whose only guard is an `assert` is unenforced in the build
users run. The repeat release must be a real no-op in the lease handle, with
the assert as a diagnostic beside it rather than as the mechanism. Pin it
distinguishably: acquire A and B, release A twice, and assert that B's session
is still alive and is disposed only when B releases — a below-zero diagnostic
passes that sequence either way, so a test that only watches the counter would
certify the defect. And a
new rule in
`scripts/check-follower-invariants.ts` (run by `pnpm follower-invariants:check`
and by CI) restricting `new FollowerDoc(`, `new LayoutFollowerBridge(` and
`useAgentCrdtFollower(` to the session-owner module, which makes FRONT-3582's
first falsifiable check a CI check. That rule has to scan outside the existing
`FOLLOWER_SCOPE_PATTERNS`, since the call site it must forbid is
`AgentPanelRoot.vue`.

**Stage 2 — every operation producer joins the session.** Remove the op
producers and the sender from component teardown; hold and replay instead.
**Every** producer, not a subset: `docOpMinter` mints both live edits and
undo/redo restores, and holds a background restore until its document can
receive it, so moving its edit path without that restore queue leaves a
restore made after a panel close unable to reach the session's replay path —
the same defect in a narrower window. If a producer
is deliberately left behind, the lifetime guarantee and the acceptance tests
must be narrowed to say so explicitly rather than reading as covering all
writes.
_Invariants at risk:_ `op_id` is minted once and never regenerated; conflicts
resolve on the stamp, not on client identity.
_Guards:_ a unit pin that the `op_id`s observed before a panel unmount are the
ones sent after remount; an `assert` that a replay carries an existing
`op_id`; and a rule that neither `opSender.detach()` nor any op-producer
`detach()` has a caller on a path a panel close can reach.
**"A component teardown path" is too narrow to state that rule, and a guard
built from those words would pass while the defect stands.** Today's detach is
not in a component hook at all: it is one thunk in the `runFollowerTeardown`
list inside `onScopeDispose` (`useAgentCrdtFollower.ts:1263-1289`, with
`sender.detach()` at `:1279` and `coalescer.detach()` at `:1281`), and a panel
close reaches it because unmount stops the follower's `effectScope`
(`:347-350`). A guard that greps `onBeforeUnmount` and `onUnmounted` therefore
finds no caller and reports the invariant held. The rule must name the
scope-disposal routes explicitly — `onScopeDispose`, watcher cleanup, and any
`scope.stop()` — and must follow the indirection through
`runFollowerTeardown`, because the call is a thunk in an array rather than a
statement in the disposer body.
_Acceptance signal, not a test:_ the two `code=detached`
settlement signatures recorded on FRONT-3582 should stop appearing for
panel-close episodes. Stage 0 case (a) is the black-box form of the same
check — closing the panel with one edit in flight and one queued must still
deliver both — and is the backstop if the static rule is ever narrowed again.

**As landed, the sender half was already discharged by Stage 1b and only the
producer remained, and the difference matters for reading the guard.** Stage 1b
moved the seam into a scope the follower session registry owns while the page
keeps its own claim, so a panel close no longer reaches `runFollowerTeardown`
and therefore no longer reaches `opSender.detach()` or `coalescer.detach()`.
What a panel close still reached was `docOpMinter.detach()`, a step in
`AgentPanelRoot.vue`'s own `runPanelTeardown` list — so an edit made _while_ the
panel was closed minted nothing at all, which is strictly worse than a dropped
batch because it produces no report either. `agentPageOpMinter.ts` is now the
producer's owner: one producer per doc-frame transport, with its reconnect
watcher in a detached `effectScope`. The panel installs its answers on each
mount and nothing removes them on unmount.

**The producer's inputs split the same two ways a session's do, and getting the
split wrong reproduces the defect with extra machinery.** Session-facing inputs
(`enqueue`, the document reads, `subscriptionSent`, the unbound-intent note)
resolve the **page-held** session on every call through
`retainedAgentFollowerSessionRef`. They must not read the panel's handle: the
panel's consumer lease is released on unmount, after which every accessor it
destructured from `useAgentCrdtFollower` answers with its null fallback while
the session is still alive behind the page claim. Panel-facing inputs — the
active-target flag, the graph accessor, the bound-workflow and bound-root-graph
lookups, and the visible-workflow lookup — are
installed by the live panel and **retained** across its unmount, because they
are closures over refs, Pinia stores and the page session. That is sound for the
same reason the retained session keeps its subscription through a close:
`useAgentSession.stop()` deliberately does not clear `boundWorkflowId`, and a
stopped `computed` still evaluates.

**Both unbound-intent notes are session-facing, and only the lookup one is
split.** `onUnboundVisibleIntent` needs a tab-binding lookup, so it reads as
panel-facing — but the note itself must land on the page-held session, which is
why the panel answers `visibleWorkflowIdFor` and the owner performs the note.
The first implementation had the panel do the whole thing and lost the marker
for every edit made with the panel closed; the fact is recorded below.

**The active-target flag now reads page-owned identity.** The page session
retains `resolveAgentIdentity`, resets it on an authenticated socket identity
change, and stops it only during page teardown. Account and workspace changes
therefore make the identity pending before reconnect delivery can resume, even
when the panel is closed. Fresh admission requires a resolved page-owned
identity and a sent subscription for the active target; transport replay and
catch-up retain their existing acknowledgement ordering.

**A latch in the producer was tried for this and reverted, which is worth
recording so it is not tried again.** Observing the page session's
`onIdentityChange` and refusing to mint until a panel reinstalled its inputs
looked like a cheap safe-direction mitigation. It is not: inputs are installed
only in `AgentPanelRoot.setup()`, so an identity change with the panel **open**
latched the gate with nothing to clear it and stopped every hand edit minting
for the rest of the page session. It also bypassed `deliverHeldRestores`, which
checks the binding and the document rather than any such latch. That trades a
narrow window for a page-wide outage. The latch was abandoned; the page-owned
resolver described above supersedes it.

**Stage 2 requires that no operation be minted or sent under an account identity
other than the current account.** That covers fresh edits and previously held
delivery. The page-owned resolver supplies the current answer, while the
active-target gate closes admission while the page-owned identity is
unresolved. Host refusal remains containment rather than a frontend correctness
dependency.

**The restore queue moved with the edit path, as this stage requires.** The
delivery trigger was a panel watcher, so a reconnect completing with the panel
closed would never release a held restore — the same defect in a narrower
window. The owner now watches the page's claim and the session's own
connectivity inside its own scope; `deliverHeldRestores` is a no-op when
nothing is held and when the binding moved, so firing it on both edges is free.
The panel keeps its own watcher for the panel-open case.

**The enforceable form of the guard is `op-producers-outlive-the-panel` in
`scripts/check-follower-invariants.ts`, and it has two halves because either
alone passes while the defect stands.** Nothing outside the producer owner may
call `attachDocOpMinter` (so nothing else holds a `detach` to call, and the
owner's returned handle deliberately exposes only `deliverHeldRestores`), and no
producer `detach()` may sit inside a call this stage names as a disposal route a
panel close reaches — `onBeforeUnmount`, `onUnmounted`, `onScopeDispose`,
`runPanelTeardown`, `runFollowerTeardown`. The route list is what
this stage asked for above: a guard built from the Vue hook names alone finds no
caller, because the call is a thunk in a keyed object or in an array, so the
rule walks enclosing calls rather than matching statements. Its first test is
the verbatim pre-stage shape of `AgentPanelRoot.vue`.

**That second half carries one narrowing, and it is stated here rather than left
in the code.** `useAgentCrdtFollower.ts` and `agentPageOpMinter.ts` are exempt,
because their disposal is session or page teardown and not a panel close. The
premise is the page claim: a panel close releases only the panel's consumer
claim, the holder count never reaches zero, and the registry's scope is not
stopped — exactly what `followerSessionLifetime.test.ts` pins in both
directions. Remove the page claim and the session owner becomes panel-reachable
again and the exemption becomes wrong, so **that pin is the control, not the
exemption list.**

**Four implementation facts that cost a cycle each, recorded here because the
repository's comment rule puts rationale in an ADR rather than in the code.**

_The visible-unbound note must travel on the page-held session too, and routing
it through the panel silently loses it._ `docOpMinter` has two unbound-intent
outputs, not one: `onUnboundLocalIntent` for an edit to the bound document and
`onUnboundVisibleIntent` for an edit to the _visible_ root graph while a
different one is bound. The second needs a tab-binding lookup, which is what
tempts a reader to route the whole thing through the panel — and that sends the
note to the panel's released `useAgentCrdtFollower` handle, so a workflow with
an unsynced local edit made while the panel was closed reads as clean to every
gate that consults the marker, `canResumeHeldWorkflow` among them. The producer
owner therefore asks the panel only for the _lookup_ (`visibleWorkflowIdFor`)
and performs the note itself against the page-held session.

_The page claim follows a document-id edge through a deferred watcher._ Before
that watcher runs, page-session accessors return null. `subscriptionSent()`
describes a sent subscribe frame, not an acknowledged one. Unbound-intent notes
can occur without a subscribed document and need a destination during this
interval.

_Page teardown of the producer is total per step, not per owner._ A throwing
scope disposer sharing one `try` with the detach would skip the detach and leave
the producer on the graph-intent bus with its session destroyed — the leak the
containment exists to prevent. Each step reports under its own `step` tag and
the loop continues, for the same reason `runPanelTeardown` is keyed per step.

_The producer owner lives outside `crdt/`._ Its panel-facing inputs read tab
bindings and the active workflow, which Decision 2 forbids anything under
`crdt/` from doing. It sits beside `agentPageSession.ts`, the other
page-lifetime owner.

**One guard this stage asked for is a sender-level pin and was not re-added
here.** "The `op_id`s observed before a panel unmount are the ones sent after
remount" is a property of the retained batches, not of the producer: the
producer emits `GraphOperation`s and wire identity is minted once inside
`opSender`. `CRDT-REPLAY-0039`'s retention tests and
`browser_tests/tests/agent/agentPanelCloseKeepsQueuedEdit.spec.ts` already hold
it. What is new here is pinned instead by
`browser_tests/tests/agent/agentPanelClosedEditStillMints.spec.ts` — the other
half of Stage 0 case (a): an edit made _with the panel closed_ mints, reaches
the document, is read by the next agent turn, and is not re-minted by the
reopen — and by `src/workbench/extensions/agent/agentPageOpMinter.test.ts`,
which pins that the mint survives the panel releasing its lease, follows a
document rebind, does not double on a remount, and stops on page teardown.

**Stage 3 — declare the cold seed.** Carry the "state vector was empty at
subscribe" fact from the bridge to the projection, and surface divergence
through the existing `canvasMayBeStale` status instead of a silent merge.
_Invariants at risk:_ bootstrap forks from one seeded snapshot; no
intent is re-derived from end states — the divergence is _reported_, not
_repaired_, so this must not become a diff-and-patch pass.
_Guards:_ an `assert` that a whole-document frame is never applied in `merge`
mode without the cold-seed declaration; and unit pins that an empty-state-vector
catch-up marks the target stale whenever the live graph diverges from the
document. **The divergence test is over the whole semantic state, not the node
set.** Cost A above is a deleted node, link _or_ widget, and `merge` cannot
express a removal of any of the three, so a node-set comparison passes
unchanged while a deleted link or a reverted widget value survives on the
canvas — the guard would then certify exactly the case it exists to catch. Pin
a link-only deletion and a widget-only divergence alongside the node case.

**Stage 4 — collapse the identity holders. Gated on #21571.** One
`workflowId`, one lineage, one graph reference and one commit fence, replacing
the nine partial owners FRONT-3582 enumerates. This needs the per-workflow
`LGraph` instance from #21571 on `main`: a session cannot own a graph
reference while one shared root graph is reconfigured on every tab switch.
_Invariants at risk:_ no reconciliation pass is reintroduced under the name
"fence"; no intent re-derived from end states.
_Guards:_ FRONT-3582's second falsifiable check
(`rg -l "subscribedWorkflowId|TabBinding|activeWorkflowId"` over the `crdt/`
directory is empty) as a CI rule; and the twenty unit-only scenarios collected
on FRONT-3582 re-expressed as session-level cases, since the unit tests that
hold them today are deleted by this stage by construction.

This record does not authorize starting the refactor. It is the decision and
the order; the work is dispatched per stage.

## Consequences

### Positive

- One owner and one lifetime for the replica, the lineage, the minter and the
  sender, so there is nothing to hand off and no partial handoff to debug.
- A panel close becomes an ordinary resubscribe with a surviving state vector,
  which is what the recovery rules already promise for every other
  disturbance.
- `CRDT-REPLAY-retain-exhausted-operations-for-same-page-replay`'s page-session lifetime is met rather than pending, and
  the production `code=detached` settlements have a named cause and fix.
- Human multiplayer can reuse the session type, because nothing in it knows an
  Agent panel exists.
- The cold-seed case stops being silent, so a reverted agent edit is reported
  instead of discovered.

### Negative

- Replicas outlive the panel, so a page session can hold several Yjs documents
  at once. With `gc: true` deleted items collapse to tombstone ranges, but the
  struct store still grows with edit history; if a long session measures this,
  the fix is a rebuild inside a session, not a shorter lifetime.
- A session that survives the panel keeps a subscription the user cannot see,
  so "the agent is syncing" state has to be discoverable from outside the
  panel. Today closing the panel hid the question.
- Stage 2 changes failure semantics the current telemetry encodes: a
  `detached` settlement stops meaning "the edit is gone", so dashboards and
  alerts keyed on it need updating with the change, not after it.
- Stage 4 deletes the unit tests that currently hold twenty scenarios. The
  scenarios have to be re-expressed at the session level in the same change or
  they are lost.
- Ownership moves out of a Vue component into a registry, which is one more
  module with a lifetime that no component's devtools shows.

## Notes

Christian Byrne approved the product direction behind Decision 4 on
2026-09-26 and clarified it on 2026-09-28; the approval is transcribed in
`CRDT-REPLAY-retain-exhausted-operations-for-same-page-replay`'s Notes, and the program-side record is its ADR-012. This
record adds no new product decision: it answers _who owns the replica_, which
`ADR-CRDT-REPLAY-retain-exhausted-operations-for-same-page-replay` left to an implementation choice.

Related records: `CRDT-FOLLOWER-in-app-agent-crdt-follower-and-distribution-resolved-boundaries` (what the follower does with a frame, and
the lifetime wording this record replaces), `CRDT-RECOVERY-lineage-gated-replay-for-sequence-gap-recovery` (replay, never
wipe), `CRDT-WRITE-hold-pending-human-ops-across-tab-suspension` and `CRDT-REPLAY-retain-exhausted-operations-for-same-page-replay` (holding and replaying human
ops), `CRDT-AUTHORITY-human-canvas-authority-and-draft-reconciliation` (the canvas is authoritative for a human turn),
`CRDT-LAYOUT-layout-store-owns-its-ydoc-for-the-page-lifetime` and `CRDT-LAYOUT-crdt-layout-intent-and-local-measurement` (the layout document is separate and
page-lifetime), `AGENT-BINDING-document-identity-gates-persisted-workflow-tab-bindings` (document identity gates persisted
bindings),
[GRAPH-DOCUMENT-graph-activation-and-document-objects-for-in-app-agent-targets](GRAPH-DOCUMENT-graph-activation-and-document-objects-for-in-app-agent-targets.md)
and
[GRAPH-DOCUMENT-frontend-document-model](GRAPH-DOCUMENT-frontend-document-model.md)
(the document model this session hangs off).

FRONT-3582 asks for the session ownership to be recorded by amending a
`GRAPH-DOCUMENT` record instead. It is recorded here because the decision is
about the follower replica's lifetime and reads against the follower
invariants, and because the record the ticket names,
`GRAPH-DOCUMENT-per-workflow-lgraph-instances`, did not exist on `main` when
this was written — it landed with #21571. A ratifier who prefers the amendment
should fold this text into that record when #21571 lands and supersede this
one.
