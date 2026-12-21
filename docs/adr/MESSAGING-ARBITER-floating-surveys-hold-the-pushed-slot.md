# ADR-MESSAGING-ARBITER-floating-surveys-hold-the-pushed-slot: Floating surveys hold the pushed slot

Date: 2026-12-10

## Status

Accepted

## Context

ADR-MESSAGING-ARBITER-whats-new-popup-holds-the-pushed-slot made the What's New popup hold the pushed slot
through `prepareMessageDelivery`. #22003 lists CMS announcements next, then
surveys. The app has no native CMS announcement producer yet (release notes
already go through What's New; other announcements still come from
Customer.io), so there is nothing to adapt for that step. The floating nightly
survey popover is a live pushed producer: it opens on its own after a usage
threshold and a delay, ignores the slot, and can stack with What's New or a
tour in the same tab or in another tab.

## Decision

- Floating surveys go next; the CMS adapter waits until a native CMS
  announcement feed exists.
- `pushedMessageGate.ts` holds the slot gate that `whatsNewDelivery.ts` had.
  What's New and surveys both call it with their own envelope and budget, so
  the claim, render confirm and lifecycle rules stay in one place.
- `surveyDelivery.ts` builds a `research` envelope `survey:<featureId>`,
  form `card`, `testerFeedback: true`, and asks for the `tester` budget: the
  playbook's tester allowance (one extra feedback push per day for nightly
  testers), so a survey does not use up the day's announcement and an
  announcement does not block a survey.
- `NightlySurveyPopover` in `eligible` mode asks the gate when its delay
  ends and opens only once the gate allows it. The first render confirms the
  slot; the survey is marked seen only after that. Close, Not now and Don't
  ask again record `dismissed` and free the slot. `manual` mode (inline CTA,
  user-started) is not gated.
- The survey keeps its own seen, 4-day cooldown and opt-out rules.

## Alternatives considered

- Building a native CMS announcement producer now. That is new product
  surface with no content source or spec, not an adapter; it waits for one.
- Using the daily budget for surveys. One survey would then hide that day's
  What's New card, which the playbook's tester allowance exists to avoid.
- Copying the What's New gate into a survey file. Rejected: two copies of the
  same slot logic would drift.
- Running `decideMessages`. What's New and surveys spend different budgets
  and only meet at the slot, so there is still nothing to rank.

## Consequences

Two tabs no longer show the same survey, a survey no longer opens over a tour
or What's New that holds the slot, and at most one floating survey shows per
day. A survey refused by the slot stays hidden until eligibility changes or
the page reloads.
