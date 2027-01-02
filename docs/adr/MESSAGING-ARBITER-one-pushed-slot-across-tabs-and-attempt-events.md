# ADR-MESSAGING-ARBITER-one-pushed-slot-across-tabs-and-attempt-events: One pushed slot across tabs, and attempt events

Date: 2026-12-01

## Status

Accepted

## Context

ADR-MESSAGING-ARBITER-one-pure-decision-for-pushed-messages decides one pushed message per moment inside one tab. Two open
tabs can still each decide "show" from the same unspent daily push, and
issue #22003 asks for lifecycle telemetry that separates eligibility from a
real render, with an event ID and an attempt ID and one final outcome per
attempt.

## Decision

- `pushedSlot.ts`: a tab claims the slot with a Web Lock
  (`navigator.locks`, `ifAvailable`) before rendering. The browser frees the
  lock when the tab closes or crashes, so no expiry timer or heartbeat is
  needed for the hold. A claim that is not confirmed as rendered within a
  short timeout (5 s) frees itself and spends nothing.
- The day's push is spent only in `confirmRender`. The budget is re-read
  under the lock, so a tab that decided from a stale "nothing pushed today"
  gets `budget_used` instead of a second push. The tester allowance is a
  separate field; budget-exempt messages (critical, recommended update,
  onboarding) still need the slot but spend nothing.
- `messageLifecycle.ts`: an attempt starts with `eligible` and ends with one
  final outcome. Before a render: `deferred`, `suppressed`, `collision`
  (slot held by another tab). After `shown`: `dismissed`, `actioned`,
  `completed`, `expired`, `displaced`. Out-of-order or second final steps
  are dropped, so a render outcome never appears without `shown`. Events
  carry the install ID, plus the account ID after sign-in.
- `applyLifecycleEvent` maps events to exposure: `shown` counts a showing;
  dismissed, actioned and completed make the message done, except a
  dismissed critical message closes for the session only. `displaced`,
  `expired`, `collision`, `deferred` and `suppressed` never count toward
  done.

## Alternatives considered

- A timed lease in `localStorage` (write, wait, read back, renew). It has
  no atomic compare-and-set, needs a heartbeat while a message is open, and
  a crashed tab blocks the slot until expiry. Web Locks are available in all
  supported browsers and Electron.
- `BroadcastChannel` leader election. More moving parts than one lock, and
  the leader would also have to render for other tabs.
- Spending the push when the decision says `show`. A tab that loses the
  slot, or a render that fails, would burn the day's push with nothing seen.

## Consequences

The adapter step passes `navigator.locks`; where Web Locks are missing it
passes `createTabLocalLocks()`, which holds the slot for one tab only. The
budget re-check under the claim still stops a second spend once one tab has
confirmed a render, but two tabs claiming at the same instant are not
excluded there. Producer adapters (onboarding,
What's New/release, CMS, PostHog, custom) are still next on #22003; until
one exists, nothing calls these modules.

2026-12-31: some restricted browser contexts expose `navigator.locks` but deny
every request with `SecurityError`. `defaultSlotLocks()` wraps it in
`fallBackWhenLocksDenied`, which switches that tab to `createTabLocalLocks()`
after the first denial instead of reporting a slot error, with the same
one-tab-only consequence as above. Rejected: dropping the pushed message
silently (users in those contexts would never see one) and filtering the
error only in Sentry (the slot would still fail).
