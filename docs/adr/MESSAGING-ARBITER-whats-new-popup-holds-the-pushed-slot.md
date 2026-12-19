# ADR-MESSAGING-ARBITER-whats-new-popup-holds-the-pushed-slot: The What's New popup holds the pushed slot

Date: 2026-12-08

## Status

Accepted

## Context

ADR-MESSAGING-ARBITER-one-pushed-slot-across-tabs-and-attempt-events added one cross-tab pushed slot and
ADR-MESSAGING-ARBITER-onboarding-tours-hold-the-pushed-slot made onboarding tours hold it. `prepareMessageDelivery`
now wraps eligibility, the slot claim and attempt lifecycle in one call. The
What's New popup is the next producer on #22003. It decides on its own when to
appear (`releaseStore.shouldShowPopup`), so with two tabs open each tab shows
it, and it ignores the playbook's one-pushed-message-per-day budget.

## Decision

- `whatsNewDelivery.ts` gates the popup: when the release store wants the
  popup for a version, it calls `prepareMessageDelivery` with an
  `announcement` envelope `whats_new:<version>`, form `card`, `budget: 'daily'`.
  The popup renders only once that attempt is ready.
- The first render confirms the slot, which spends today's budget. Closing the
  popup (close, Later or Learn more) records `dismissed` and frees the slot.
  If the popup stops being wanted before it shows, the attempt records
  `suppressed`; after it shows, `expired`.
- A refused attempt (slot held in another tab, today's budget already spent,
  or no render within the 5 s timeout) hides the popup until the wanted
  version changes or the page reloads. There is no retry, because the other
  tab's "seen" setting is not synced to this tab until reload, so a retry
  could show the same release twice.
- Lifecycle events stay in memory for now. Version update telemetry
  (`reportSurfaceShown`/`reportSurfaceResolved`) already measures this
  surface and still fires only when the popup is actually on screen. Choosing
  a lifecycle event sink waits for a consumer.
- The release store keeps its own "defer while the first-run tour runs" check
  for same-tab safety, as ADR-MESSAGING-ARBITER-onboarding-tours-hold-the-pushed-slot says.

## Alternatives considered

- Budget-exempt (`budget: 'none'`). It would still stop duplicate popups
  across tabs but would let What's New stack with a CMS card or survey on the
  same day, which the playbook forbids for announcements.
- Running the arbiter (`decideMessages`) here. With one producer on the slot
  besides tours, the arbiter has nothing to rank; it joins when CMS
  announcements arrive.
- Retrying a refused popup. Rejected for the duplicate reason above.

## Consequences

A user who leaves the popup open and reloads sees it again only on a later
day, not on every reload. With two tabs, only one shows it. If the popup is
hidden by node picking for more than 5 s right after it is granted, it waits
for the next page load.
