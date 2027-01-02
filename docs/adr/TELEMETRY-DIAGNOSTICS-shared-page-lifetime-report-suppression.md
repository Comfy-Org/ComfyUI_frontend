# ADR-TELEMETRY-DIAGNOSTICS-shared-page-lifetime-report-suppression: Shared page-lifetime report suppression

Date: 2026-12-15

## Status

Proposed

## Context

Repeated recoverable failures need bounded diagnostics without interrupting
recovery. Caller-owned reporting latches duplicate this policy and make its
scope easy to confuse with operation state. Existing Sentry-only suppression
deliberately leaves other destinations active, so broadening that policy would
silently remove diagnostics from existing callers.

## Decision

Offer explicit page-lifetime suppression at the shared reporter's admission
boundary, independently of destination-specific delivery policies. Callers own
the suppression key and retain eligibility checks, recovery, and user feedback.

Draw `oncePerPage` keys from a bounded set of stable, namespaced diagnostic
categories or registered type names, never per-occurrence IDs or error
messages. Keys live for the page lifetime, so occurrence-specific values
defeat suppression and grow retained state without a bound.

Consume a key on admission rather than successful delivery. This preserves the
existing reporting latches' behavior when sinks are unavailable or a bounded
buffer drops a report. Delivery retries for an admitted report keep their
existing policy. A first report with a distinct key raised synchronously during
Sentry or Datadog delivery is console-only (unless console logging is disabled)
and still consumes its key; it is not buffered or delivered to telemetry sinks.
The reentrancy guard ends before Desktop delivery, so a distinct-key report
raised by the Desktop sink follows normal reporting and delivery. Same-key
duplicates remain suppressed in either case. An error rejected by
`markErrorReported` is not admitted and does not consume its key. Identity
checking does not inspect the cause's prototype; an admitted key stays consumed
even if normalizing a hostile cause fails.

Keep operation-scoped, recovery-reset, and quota-based reporting outside this
policy. Do not infer keys from error messages, which can contain user data and
vary between occurrences of the same failure.

## Consequences

Callers can delete reporting-only page-lifetime state without coupling their
recovery paths to telemetry destinations. Shared keys require deliberate
namespacing, and the first admitted failure supplies the retained context.

Per-caller latches remain appropriate when they also control user feedback,
operation state, or context construction that must not repeat. Shared admission
runs only after the caller constructs its arguments, so it cannot guard
inspection of hostile getters that can throw or reenter the caller. Keep an
early local latch in those paths. A local latch can also skip repeated
diagnostic options, context, and fingerprint allocation on hot failure paths;
keep it inside failure handling so measurement and recovery still run.

A general reporting-budget API would add lifetime and reset contracts that
this migration does not need.
