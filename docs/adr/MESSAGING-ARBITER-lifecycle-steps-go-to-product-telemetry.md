# ADR-MESSAGING-ARBITER-lifecycle-steps-go-to-product-telemetry: Lifecycle steps go to product telemetry

Date: 2026-12-24

## Status

Accepted

## Context

ADR-MESSAGING-ARBITER-one-pushed-slot-across-tabs-and-attempt-events gave every
pushed-message attempt lifecycle events with event and attempt IDs, but the
production tracker emitted them to a no-op. The What's New popup, floating
surveys and the update toast all hold the pushed slot now, so the arbiter's
outcomes (shown, refused because another message holds the slot, dismissed,
expired) cannot be measured. That proof is needed before a pre-release cohort
and before retiring Customer.io in-app messages.

## Decision

- `defaultPushedMessageDeps` forwards lifecycle events through the existing
  telemetry dispatcher as one event, `app:message_lifecycle_recorded`, with
  `message_id`, `message_version`, `kind`, `attempt_id` and an optional
  `reason`.
- Only `shown` and the ending kinds are sent. `eligible` is skipped: it is
  recorded once per attempt and would add one event per attempt. Most attempts
  already send `shown` or a refusal; the rest end as `suppressed` (the caller
  withdrew) or `deferred` with `render_timeout`, and a page closed between the
  claim and the render sends nothing. So without `eligible` the number of
  attempts cannot be fully rebuilt from the data.
- A slot refusal arrives as `collision` (`reason: slot_held`, another message
  holds the slot) or `deferred` (`budget_used`, `budget_unreadable`,
  `slot_error`; `budget_used` is what a same-day reload gets). `suppressed`
  means the caller withdrew before showing (`not_wanted`, `stopped`).
- The payload carries no install or account ID and no message content.
  Attribution is the analytics provider's normal identity, the same as every
  other `app:` event such as `app:version_update_surface_shown`: the signed-in
  user once identified, otherwise its anonymous ID. The event is not
  anonymous; it adds no identifier beyond what the session already has.
- With no telemetry dispatcher registered, the step only updates the
  in-memory attempt tracker. Nothing queues it, so the analytics event is
  lost. Sending never changes delivery.

## Alternatives considered

- A dedicated event per kind (`message_shown`, `message_dismissed`, ...).
  More names to freeze for one funnel that a `kind` breakdown answers.
- Sending `eligible` too. One more event per attempt; refusals already arrive
  as `collision` or `deferred`.
- Sending through Customer.io. That is the system being retired.

## Consequences

Product analytics can chart shown and ending rates per message and the reasons
the slot refused one. Limits to read before using the data, for example for the
Customer.io decision:

- Some `shown` attempts have no ending. Endings come from dismiss, a change of
  the wanted message, or the gate stopping; closing or reloading the tab runs
  none of these and nothing listens for `pagehide`. A `shown` without an
  ending means either the message is still open or the page was left while it
  was open; the data cannot tell these apart.
- Local coverage is the Desktop host only. The host sink registers only inside
  Desktop with telemetry enabled; ComfyUI in a normal browser sends nothing.
  Floating surveys are eligible only on nightly localhost builds, so they are
  counted only when such a build runs inside Desktop. The update toast needs a
  Desktop build, and its existing `release_toast` shown event has not reached
  analytics in the last 30 days, so its lifecycle events probably will not
  either. Missing survey or toast data is not proof they were never shown.
- Onboarding tours claim the slot without a tracker, so tour attempts are not
  counted; they join when the tour passes a tracker.
