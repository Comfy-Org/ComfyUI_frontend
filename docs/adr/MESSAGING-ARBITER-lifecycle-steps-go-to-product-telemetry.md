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
- Only `shown` and the ending kinds are sent. `eligible` is skipped: it fires
  on every evaluation and would multiply volume without answering a question
  the ending does not.
- No install or account ID and no message content is sent. The analytics
  provider already ties the event to its own anonymous user.
- With no telemetry registered the step is still recorded; sending never
  changes delivery.

## Alternatives considered

- A dedicated event per kind (`message_shown`, `message_dismissed`, ...).
  More names to freeze for one funnel that a `kind` breakdown answers.
- Sending `eligible` too. Doubles or triples volume for little insight; the
  arbiter's refusals already arrive as `suppressed` or `collision` endings.
- Sending through Customer.io. That is the system being retired.

## Consequences

Product analytics can chart shown and ending rates per message and the reasons
the slot refused one, on cloud and on local and Desktop builds. Onboarding tours
claim the slot without a tracker today, so tour attempts are not counted; they
join when the tour passes a tracker.
