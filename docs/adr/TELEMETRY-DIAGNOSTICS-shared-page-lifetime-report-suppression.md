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

Consume a key on admission rather than successful delivery. This preserves the
existing reporting latches' behavior when sinks are unavailable or a bounded
buffer drops a report. Delivery retries for an admitted report keep their
existing policy.

Keep operation-scoped, recovery-reset, and quota-based reporting outside this
policy. Do not infer keys from error messages, which can contain user data and
vary between occurrences of the same failure.

## Consequences

Callers can delete reporting-only page-lifetime state without coupling their
recovery paths to telemetry destinations. Shared keys require deliberate
namespacing, and the first admitted failure supplies the retained context.

Per-caller latches remain appropriate when they also control user feedback or
operation state. A general reporting-budget API would add lifetime and reset
contracts that this migration does not need.
