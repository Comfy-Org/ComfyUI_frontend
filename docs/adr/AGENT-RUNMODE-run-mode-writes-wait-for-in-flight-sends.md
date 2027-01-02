# ADR-AGENT-RUNMODE-run-mode-writes-wait-for-in-flight-sends: Run-Mode Writes Wait for In-Flight Sends

Date: 2026-12-05

## Status

Accepted

## Context

The server pins a turn's run mode when the turn POST arrives, not when the user pressed send. The composer clears on the send click, but the POST waits on the cloud-workflow refresh, so a mode change written while a message is in flight can reach the server first and re-authorize a turn the user had already sent. These rules lived in code comments in the run-mode and send-gate stores and in `agentRunModeStore.test.ts` and `agentSendGateStore.test.ts`. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### The send gate tracks requests, not drafts

`useAgentSendGateStore` counts messages on their way to the server, from `sendMessage` entry until the POST settles, and releases however the POST settles. It is keyed on the send, not the draft, because New Chat and thread switches (`newChat`, `loadThread`) clear the submission and stash the turn, which keeps running and spending while its POST continues.

### The gate has a backstop

A send is bounded only up to its response headers, so a stalled body could hold the gate for the page's lifetime. `begin()` returns a single-use release that also fires after `MAX_HOLD_MS`, which keeps the control usable. Once response headers have arrived, the server has already pinned the mode, so releasing on a stalled body is safe. The steps before the first response timer, `getAuthHeader()` among them, have no deadline of their own and are covered by a budget inside `MAX_HOLD_MS` rather than a bound, so a hung authentication read can still be pending when the backstop releases the gate. `MAX_HOLD_MS` is derived from the same `api.ts` timeouts as the request window; a hand-summed value once fell below its own window. That derivation is the guard, so no test compares the two values.

### Run-mode saves wait behind the gate

A run-mode save waits for the gate only when `isSending`, because an extra microtask would let a second save supersede the first before its PUT. There is no separate timeout: firing one would reject the user's change. After waking, the save checks the revision so two parked saves do not race; of two picks parked on one hold, only the latest is sent. The picked mode is not applied optimistically: the control shows the saved value with its own spinner.

### A held save must not be undone by a load

A parked save does not bump `saveRevision` again while it waits, so a GET taken before the PUT could restore the old mode. A load applies only if both the save revision and the applied revision are unchanged.

## Consequences

- Run-mode writes from the same page are ordered after the sends they follow. The order does not cover the first-send consent wait, which runs before `sendMessage` takes the hold, a send whose steps before the first response timer are still pending when the backstop releases the gate, a send that fails client-side with a headers timeout or network error, which releases the gate although the server may already have queued the POST, or writes from another tab, which the server orders against that tab's own sends. Anything that must not overtake a sent message must use the send gate.
- Changes to the api timeouts move `MAX_HOLD_MS` with them.
