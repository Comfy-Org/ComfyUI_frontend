# ADR-TESTING-BILLING-billing-web-e2e-mock-cloud-harness: Billing Web E2E Runs Against a Mocked Cloud

Date: 2026-12-05

## Status

Accepted

## Context

billing-web's Playwright suite (`apps/billing-web/e2e`) must exercise the real
production build without touching Cloud, Firebase or Stripe. These decisions
were kept in code comments and moved here when the repository adopted a
no-comments policy. Live coverage is in ADR-TESTING-BILLING-real-cloud-checkout-tests.

## Decision

- **Build under test.** The suite runs a production build served statically,
  as a preview deployment does, with the suite's own deployment variables
  instead of a local `.env`.
- **One deployment.** Every spec targets the `test` Cloud family. The Firebase
  config comes from the mocked `/api/features`, as in a real deployment. A
  fake publishable key lets the embedded checkout mount. Default scenarios set
  no `payment_method_configuration_id`, so no request goes past the "payment
  form isn't available" gate unless a spec fakes `js.stripe.com`.
- **Mock fidelity.** The mock answers only operation ids that a spec scripted or
  a command issued, so an id the app invented cannot poll its way to a settled
  payment. `billing_web_checkout_ui` is answered only on an authenticated
  `/features` read, as Cloud does.
- **Known blind spots.** In Chromium, Playwright auto-fulfils CORS preflights
  for routed requests, so the suite cannot catch a Cloud allow-list gap such as
  a missing `Idempotency-Key` in `Access-Control-Allow-Headers`. The live smoke
  test in ADR-TESTING-BILLING-real-cloud-checkout-tests covers only sign-in and billing reads, so
  this checkout preflight gap still needs live or manual coverage.
  Playwright's Chromium disables the back-forward cache, so restores are
  simulated by dispatching `pageshow` with `persisted: true`.
- **Timing.** The fast-backoff deadline sits above the 8 s poll backoff cap and
  well below the 30 s parked cadence.

## Consequences

- CORS and bfcache regressions need live or manual coverage.
- If the poll timing constants change, the e2e deadline must be updated with
  them.
