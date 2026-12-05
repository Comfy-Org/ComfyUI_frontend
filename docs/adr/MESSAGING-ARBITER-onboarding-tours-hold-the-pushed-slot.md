# ADR-MESSAGING-ARBITER-onboarding-tours-hold-the-pushed-slot: Onboarding tours hold the pushed slot

Date: 2026-12-02

## Status

Accepted

## Context

ADR-MESSAGING-ARBITER-one-pushed-slot-across-tabs-and-attempt-events adds one cross-tab pushed slot and attempt
lifecycle events, with no callers. Issue #22003 lists the producer adapters
in order; onboarding tours come first. Tours already decide for themselves
when to start (trigger watchers in `onboardingTourStore`), and the release
popup already waits for `activeTour`.

## Decision

- `onboardingTourSlot.ts` watches the tour store from outside
  (`activeTour`, `stepSettled`, `lastEnding`). When a tour becomes active it
  claims the slot with `budget: 'none'`; the first settled step confirms the
  render; the tour ending releases it. `TourOverlay` wires it with
  `navigator.locks` (tab-local fallback) and the shared storage budget.
- A tour never waits for or yields to the slot. If another tab holds it, the
  tour still runs and retries the claim every second until it gets the slot
  or ends; exclusion holds only while the tour owns a live claim.
- Render timeout is 10 s, not the 5 s default, because a first step may wait
  up to 8 s for its target.
- With a tracker, one attempt per tour run: `eligible`, `shown` on the first
  settled step, then `completed`, `dismissed` (user skip), `expired` (any
  other skip reason, as the reason), `suppressed` (ended before any step
  showed) or `displaced` (a new run replaced it with no ending); stopping the
  adapter mid-tour records `expired` with reason `stopped`. Each run keeps
  its own ending, so a next run clearing `lastEnding` cannot erase it.
  Production passes no tracker yet: there is no event sink until a consumer
  exists.
- The release store's own "defer while a tour runs" check stays until the
  What's New adapter replaces it.

## Alternatives considered

- Calling the slot from inside `onboardingTourStore.begin/finish`. Couples
  the tour state machine to messaging and conflicts with open tour-phase
  work in that store; observing its public state is enough.
- Making a tour wait for a held slot. A tour is user-triggered or
  session-start onboarding, which outranks pushed messages; blocking it on
  another tab's card would lose the tour.
- Sending events to telemetry now. No consumer or schema exists yet; adding
  one is a separate decision.

## Consequences

No visible change in a single tab. With two tabs open, a pushed message
cannot claim the slot while a tour holds a live claim; it can in the gap
before the tour's retry lands, or after an unconfirmed claim times out. The
What's New adapter should keep its `activeTour` check for same-tab safety.
