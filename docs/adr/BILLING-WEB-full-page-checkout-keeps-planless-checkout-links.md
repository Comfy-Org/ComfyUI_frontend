# ADR-BILLING-WEB-full-page-checkout-keeps-planless-checkout-links: Full-page checkout keeps planless checkout links

Date: 2026-12-06

## Status

Accepted

## Amendments

Amends [ADR-BILLING-WEB-checkout-only-hosts-own-plan-selection](BILLING-WEB-checkout-only-hosts-own-plan-selection.md) rule 3.

## Context

ADR-BILLING-WEB-checkout-only-hosts-own-plan-selection rule 3 sends every planless `/v1/checkout` back to
the host app through `return_to`. The full-page checkout (the `full_page` checkout
UI variant) cannot complete a planless link, because it has no in-page plan
selection, but it can explain on billing-web why the link cannot be paid
instead of bouncing the customer to another app.

## Decision

`apps/billing-web` keeps a planless `/v1/checkout` link only when both hold:

- the tab is already signed in when the link is routed, and
- that customer's checkout UI variant is `full_page`.

Everyone else is still sent back to the host, as rule 3 says: a signed-out
tab at once, a signed-in tab once its checkout UI variant resolves to
something other than `full_page`. A ComfyUI link lands on Platform Plans; a
Platform link follows its registered `return_to`, which can be the Platform
account root or another product's page. `/v1/pricing` always goes to the host. Plan selection
still belongs to host apps (rule 2), and removing the full-page variant
returns planless links to the original rule 3.

## Considered Options

- **Keep rule 3 unchanged.** Rejected: full-page customers would leave
  billing-web without being told why the link they followed did not work.
- **Keep every planless link and decide after sign-in.** Rejected: a
  signed-out visitor has no customer flag to read yet, so the link would
  wait on sign-in before anyone knows whether billing-web explains the link
  or sends it to the host.
  A signed-out planless link goes back to the host before any session is
  asked for.

## Consequences

- A kept planless link ends on the full-page checkout's plan-unavailable
  screen; it never completes checkout until the page gains plan selection.
- A planless link behaves differently by customer, so support and tests
  must name the variant when they describe what the link does.
- The detailed routing constraints (the link's workspace is not applied
  while the flag is unanswered, stale answers after a newer navigation) live in
  `docs/architecture/domains/notes/billing.md`.
