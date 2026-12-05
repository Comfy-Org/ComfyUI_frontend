# ADR-TELEMETRY-PRIVACY-0189: Telemetry redaction and OSS build safety

Date: 2026-12-05

## Status

Accepted

## Context

Telemetry leaves the browser for PostHog, Datadog RUM and Sentry. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- **OSS builds carry no tracking code.** With `DISTRIBUTION` unset, telemetry providers must be tree-shaken out. Verify with `DISTRIBUTION= pnpm build` and grep `dist/` for `trackWorkflow`, `trackEvent` and `mixpanel`; nothing should match.
- **PostHog PII scrub (`piiUtil`)**: `posthog.identify(id, { email })` lands in `$set`, not `properties`, so `properties`, `$set` and `$set_once` are all sanitized.
- **URL scrub (`createPostHogUrlQueryScrub`)**: every URL drops its query and fragment because a billing return URL holds a payment client secret.
- **Reported error marker (`REPORTED_ERROR_PREFIX`)**: reporters prefix their console line so `isRumErrorNoise` drops the untagged console copy of a failure RUM already received tagged.
- **Email redaction pattern (`redactSensitiveText`)**: the email regex is anchored on the character before the address so a long run of address characters is scanned once, not from every offset.

## Consequences

New telemetry providers must keep the OSS build check clean, and new PostHog events go through the same `before_send` scrubs.
