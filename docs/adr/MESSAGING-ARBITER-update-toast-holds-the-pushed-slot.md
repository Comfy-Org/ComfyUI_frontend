# ADR-MESSAGING-ARBITER-update-toast-holds-the-pushed-slot: Update toast holds the pushed slot

Date: 2026-12-12

## Status

Accepted

## Context

ADR-MESSAGING-ARBITER-whats-new-popup-holds-the-pushed-slot and ADR-MESSAGING-ARBITER-floating-surveys-hold-the-pushed-slot put the What's New
popup and floating surveys behind the pushed slot. #22003's last adapter step
is "remaining custom pushes". On main, the only unprompted pushed message
still outside the slot is the update-available toast
(`ReleaseNotificationToast`): on local and Desktop builds it opens on its own
for a medium or high attention release and can stack with a tour, a survey or
another tab's message. The other candidates are not new pushes: the Vue-node
switch notice answers the user entering app-builder select mode, and the
first-run nudge is the closing step of the tour the user just finished or
skipped (a follow-up in the onboarding lane).

## Decision

- `updateToastDelivery.ts` builds a `recommended_update` envelope
  `update_toast:<version>`, form `card`, through the shared
  `gatePushedMessage`. The playbook exempts recommended updates from the daily
  push budget, so the toast holds the slot but never uses up, or waits on,
  the day's announcement.
- The toast opens only once the gate allows the wanted version, and confirms
  the render on the next tick. Skip, Update and Learn more record `dismissed`
  and free the slot. The 8 second auto-hide ends the attempt as `expired`.
- The release store keeps its own skip, attention and version rules.

## Alternatives considered

- Treating the toast as a functional message outside the slot. It is an
  unrequested prompt, so it would keep stacking with tours and surveys.
- Spending the daily budget. One update toast would then hide that day's
  What's New card, which the playbook's update exemption avoids.
- Adapting the Vue-node switch notice. It is a direct response to a user
  action, which the playbook leaves outside the pushed-message rules.
- Gating the first-run nudge as its own push. It arms only when the tour
  ends, so a separate claim would mostly race the tour's own release; revisit
  if pre-release telemetry shows it stacking with another message.

## Consequences

The update toast no longer opens over a tour, survey or What's New card that
holds the slot, and two tabs no longer show it together. A toast refused by
the slot stays hidden until eligibility changes or the page reloads. With
this step every unprompted pushed producer on main goes through the slot;
native CMS announcements wait for a feed, as ADR-MESSAGING-ARBITER-floating-surveys-hold-the-pushed-slot says.
