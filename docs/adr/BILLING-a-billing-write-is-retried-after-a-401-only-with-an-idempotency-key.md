# ADR-BILLING-a-billing-write-is-retried-after-a-401-only-with-an-idempotency-key: A billing write is retried after a 401 only when it carries an idempotency key

Date: 2026-12-05

## Status

Accepted

## Decision

The cloud app's `remintRetry` re-mints once and retries once on a 401 for an eligible request (one that carries a bearer, has a replayable body, and is not marked `__skipUnifiedRemint`). The `@comfyorg/account-core` billing session transport shares that rule with two deliberate differences. A GET is always eligible, but a write is eligible only when it carries an idempotency key, not merely when its body is replayable: a write the backend does not deduplicate could charge twice if replayed. The key both lets the backend deduplicate and makes the retry safe. A 401 left alone because the write had no key is reported as the transient `REQUEST_FAILED`, since the next attempt mints a fresh token. Second, scope comes from the minted credential, so a response that arrives after a workspace switch or sign-out is `SUPERSEDED` rather than published.

`previewSubscribe` and `saveAutoTopUp` deliberately send no key, so a stale token surfaces as a reported failure rather than a replay.

## Consequences

The shared part of the rule changes together with `remintRetry`, and the two differences stay, until the cloud app consumes the package transport. A new write that needs the 401 retry must send an idempotency key the backend honours.
