# ADR-AGENT-OBSERVABILITY-agent-failure-telemetry-and-event-joins: Agent Request Failure Telemetry and Event Joins

Date: 2026-12-05

## Status

Accepted

## Context

Agent analytics joins frontend events to server events, and agent error reporting groups failures in Sentry and PostHog. Agent REST failures used to be reported with too little detail to diagnose and were lost in a merged Sentry issue. The design of the replacement diagnostics and the join and attribution rules lived in code comments in the agent panel, REST client, request-failure, composer and panel store sources and tests. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Privacy-safe request failure telemetry

- **Route templates (`AGENT_REQUEST_PATHS`)**: failures are attributed to an allowlist of templates with placeholders for ids, matched by segment, with `/other` as the closed fallback. No raw path reaches a sink.
- **Error names**: an allowlist of names, read off `error.name` (not `instanceof`, to avoid an import cycle with `agentRestClient`); anything else is `other`.
- **Diagnostics record**: only closed-set values and HTTP status; no message, body, or ids. `request_path` is absent when the failure did not come from a REST request; it is never guessed from the call site.
- **Route side channel**: the route is stored in a `WeakMap` keyed by the error, recorded at the REST boundary, because errors must keep their identity for `instanceof`/status checks (#19740) and call sites wrap several requests in one `try`.
- **Fingerprint**: reports get their own Sentry fingerprint by error type, path and error name, excluding status, so one failure mode is one issue.
- **Operation names (`AgentApiOperation`)**: telemetry identity is a closed union chosen at the call site, not derived from the path, for privacy and bounded cardinality.
- **Auth rejections**: the Sentry message is a constant; backend text goes to the caller only, and details ride as tags. The error is marked reported so caller catch blocks do not report it again.

### Join and attribution rules

**`client_message_id` is the join key.** The value reported on `app:agent_message_sent` must be the value posted with the turn. The server echoes it onto `agent_turn_started`. If the two differ, the funnel join returns zero rows and nothing else fails, so a test asserts the wire key.

**Starter prompts report both counts.** `prompt_count` and `visible_prompt_count` both travel, so a narrow panel can be told apart from a smaller prompt set.

**Attribute failures at the REST boundary.** A failure records the route that actually failed, not the one the enclosing `catch` sits under. Attribution is a side channel: it must not change the error, because `isRetryableRequestFailure` and `handleHistoryLoadError` branch on `instanceof` and `status`. When no request is known, report no route rather than a wrong one. Routes are templated and never contain thread ids.

**Absent status stays absent.** A `0` would appear as a real status in a PostHog breakdown.

**One issue per failure mode.** Status is a tag inside the issue. Splitting by status scatters one problem across many issues and makes it un-alertable. Grouping identity does not follow the backend's wording, but the caller-facing error keeps that wording for the UI.

**Bounded tags.** Report tags are asserted exactly. The tag set must stay bounded and carry no user-scoped identifier.

**Panel-open intervals across bfcache.** A bfcache restore resumes the same frozen heap, so the next `pagehide` must not re-report an interval already reported.

## Consequences

- New agent endpoints need a route template and an operation name, or they report as `/other`. No user-scoped value may be added to these records.
- Tests that cover these rules assert exact payloads on purpose. Loosening them to partial matches removes the guarantee.
