# ADR-TESTING-BILLING-0031: Real Cloud Checkout Tests

Date: 2026-09-11

## Status

Proposed

## Context

Mocked responses cannot detect disagreement between the frontend, Cloud billing,
and Stripe. The first regression test must exercise the browser against a real
sandbox without requiring backend administrator credentials.

## Decision

Add an explicitly enabled `cloud-live` project to the existing Playwright runner.
Reuse `.env`, frontend/backend URL conventions, and ComfyPage. Sign in through the
real UI and capture post-login screenshots. Keep normal browser CI independent of
sandbox credentials.

Use a dedicated sandbox account and the public billing API. Establish the
connection with a sign-in and billing-read smoke test. Checkout recovery
scenarios build on this harness in a separate change.

A separate JSON configuration and an external reset executable add unnecessary
setup. Embedding database writes and Stripe/Temporal administration in the fixture
also makes browser coverage depend on privileged access and backend internals.
Those approaches are rejected for this test. Backend reset and expiry verification
can be added separately when required for repeatable CI.

### Mocked billing-web suite (added 2026-12-05)

billing-web's Playwright suite (`apps/billing-web/e2e`) exercises the real
production build without touching Cloud, Firebase or Stripe. These decisions
were recovered from code comments in the comment purge.

- **Build under test.** The suite runs a production build served statically,
  as a preview deployment does, with the suite's own deployment variables
  instead of a local `.env`.
- **One deployment.** Every spec targets the `test` Cloud family. The Firebase
  config comes from the mocked `/api/features`, as in a real deployment. A
  fake publishable key lets the embedded checkout mount. Default scenarios set
  no `payment_method_configuration_id`, so no request goes past the "payment
  form isn't available" gate unless a spec fakes `js.stripe.com`.
- **Mock fidelity.** The mock answers only operation ids that a spec scripted
  or a command issued, so an id the app invented cannot poll its way to a
  settled payment. `billing_web_checkout_ui` is answered only on an
  authenticated `/features` read, as Cloud does.
- **Known blind spots.** In Chromium, Playwright auto-fulfils CORS preflights
  for routed requests, so the suite cannot catch a Cloud allow-list gap such
  as a missing `Idempotency-Key` in `Access-Control-Allow-Headers`. The live
  smoke test above covers only sign-in and billing reads, so this checkout
  preflight gap and bfcache regressions need live or manual coverage.
  Playwright's Chromium disables the back-forward cache, so restores are
  simulated by dispatching `pageshow` with `persisted: true`.
- **Timing.** The fast-backoff deadline sits above the 8 s poll backoff cap
  and well below the 30 s parked cadence. If the poll timing constants
  change, the e2e deadline changes with them.

## Consequences

### Positive

- The browser test requires only sandbox URLs and account credentials.
- The smoke test neither submits payment nor resets billing state.

### Negative

- Live validation requires a dedicated sandbox account and a running frontend.
- The smoke test establishes authentication and billing reads, not checkout
  correctness. Recovery and payment scenarios require additional coverage.

## Notes

See the [run instructions](../testing/cloud-billing-e2e.md).
