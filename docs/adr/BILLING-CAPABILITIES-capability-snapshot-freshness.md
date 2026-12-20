# ADR-BILLING-CAPABILITIES-capability-snapshot-freshness: Capability snapshot freshness

Date: 2026-12-05

## Status

Accepted

## Context

`useBillingCapabilities` holds the server's billing capability snapshot that gates billing actions. Its refresh rules were recorded in code comments and moved here under the no-comments policy.

## Decision

- Expiry is pushed by a timer, because a computed cannot depend on wall-clock time. The timer runs only while the document is visible; returning to the tab is itself a refresh trigger.
- The refetch delay is clamped. A remaining lifetime below the floor means client and server clocks disagree, so the fixed interval is used; a ceiling bounds the opposite skew.
- Outage retries back off exponentially with jitter, so sessions failing together do not retry in lockstep, and only the first failure of a stretch is reported.
- A read in flight when a mutation commits is refetched after it settles, because the server mints the revision at serialization time and cannot prove the read saw the mutation. The refetch is issued after settling so it is not deduped onto the stale request, and it cannot loop.
- Revalidating the same scope keeps the previous snapshot readable so affordances do not flicker; a scope change resets it.
- A transient failure keeps the last good snapshot; a denial replaces it, because it is the server's answer about this actor.
- A read superseded by an SDK scope switch retries on the outage timer without reporting.
- A revalidation bypasses the SDK cache; the first read for a scope uses what the SDK already holds.

## Consequences

Under failure the snapshot can be stale: it may still permit an action the server now denies until a read succeeds. It is reset on scope change. Any new capability consumer inherits these rules and must not add its own polling.
