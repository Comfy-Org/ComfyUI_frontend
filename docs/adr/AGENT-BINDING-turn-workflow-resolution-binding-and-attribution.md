# ADR-AGENT-BINDING-turn-workflow-resolution-binding-and-attribution: Turn Workflow Resolution, Binding, and Attribution

Date: 2026-12-05

## Status

Accepted

## Context

Each agent turn is posted against a cloud workflow. `useAgentWorkflowResolver` and `agentWorkflowTabBindingStore` map editor tabs to cloud workflow ids, using editor tabs, a persisted tab-to-workflow binding, and a name-derived cloud index. These rules extend ADR-AGENT-BINDING-document-identity-gates-persisted-workflow-tab-bindings and ADR-AGENT-TARGET-commit-workflow-target-on-send-or-node-reference. They lived in code comments in the resolver, the binding store, `AgentPanelRoot.test.ts` and `useAgentSession.test.ts`. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Cloud workflow resolution and binding staleness

- A cloud list walk superseded by a newer refresh reports the newer outcome; after dispose it settles as `incomplete` so it never waits on itself.
- A send joins a running walk that still covers its tabs (recent, no refusals since, same saved tabs) instead of restarting it, because restarting a long library walk can exceed the pre-send wait.
- A refused id is removed from the cloud index, because `cloudIdFor` reads the index before the binding store and refresh errors are swallowed.
- A binding is stale when the index names a different saved workflow than the bound tab and the tab's name resolves to another id; using it would write edits into the wrong graph.
- Only a 404 proves deletion; a 403 can come from auth middleware.
- Binding claims require the document id; path alone is not proof. The one exception, from ADR-AGENT-BINDING-document-identity-gates-persisted-workflow-tab-bindings, is a saved tab claiming a record that predates ids or whose own id is unreadable, which it may claim by path. `unbindWorkflow` drops by workflow id because the path may now belong to another workflow.

### Turn workflow binding and attribution

**Identity is pinned at Send.** Tab switches during `prepare()` must not move the turn. The workflow, the draft, and the selection owner are all resolved for the originating tab. The selection owner is resolved after `prepare()`, because the tab's cloud id may only resolve then (QAF-19). It is never resolved from the tab active after the hold. `open_tabs` is context, not attribution, so it still travels when there is no origin tab.

**Unbound tabs are flagged and carry their draft.** A tab with no cloud id is sent as unbound, not as "no tab". Its draft goes with it even on an existing thread, because the server mints a workflow for it and an empty mint would drop what is already on the canvas.

**Persisted bindings survive reload.** `boundWorkflowId` resets on reload, but the binding store persists. Every tab created through `createTemporary`/`createNewWorkflow` gets a graph id from `ensureWorkflowId` before it opens, so `cloudIdFor` can resolve the bound id from the persisted record without re-flagging or re-minting.

**Abandoned bindings are not restored onto new tabs.** A binding left on the default unsaved path by a closed browser tab must not resolve to a new tab that reuses the path. Otherwise the follower pulls the abandoned document onto an empty canvas.

**Selection ownership follows the node's workflow,** not the tab on screen at send time.

**Server-minted documents fill the canvas through the follower.** Activation and server-side minting never load, save, or adopt the canvas directly.

**Refusals release by workflow id.** Only the workflow-scoped "not found or access denied" refusal releases a binding. A thread-scoped refusal names another resource. Release is keyed by the refused workflow id, because `agent_active_tab`, reference navigation, and `commitWorkflowTarget` rebind tab paths without bumping the send generation. Release applies even after the send generation has moved on, because the binding store is page-global. The refused id is also removed from the name-derived cloud index, which `cloudIdFor` reads before the binding store.

## Consequences

- Resolver changes must never let a refused or stale id reach a turn POST.
- Turn attribution never reads "the active tab" after an await. Any new binding source must release by workflow id.
