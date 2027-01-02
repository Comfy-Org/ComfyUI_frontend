# ADR-TELEMETRY-telemetry-providers-and-diagnostics: Telemetry Providers, Error Filtering and Diagnostics

Date: 2026-12-05

## Status

Accepted

## Context

Telemetry fans out to Sentry, Datadog RUM, PostHog, Mixpanel, GTM, Impact,
Customer.io, ClickHouse and the Desktop host. Many choices were driven by
production noise or vendor behaviour. These records were moved out of code
comments when the repository adopted a no-comments policy.

## Decision

- **Build isolation**: `initTelemetry` and the cloud providers are imported
  only from cloud builds, so provider SDKs tree-shake out of OSS and Desktop
  bundles. ClickHouse is a separate provider because it is the canonical store
  for post-hoc analytics. Providers wait on `whenStoresReady()` because their
  SDK imports can resolve before `main.ts` installs Pinia.
- **`isFirstPartyResource`**: resource load errors are reported only for
  same-origin URLs. Third-party tags blocked by ad blockers were the largest
  Sentry group and merged with our real failures. Unparseable URLs are still
  reported. Losing `t.comfy.org` (PostHog proxy) failures is accepted.
- **Sinks and duplicates**: resource errors reach a sink only on cloud, where
  `reportError` also logs; elsewhere they only log. Preload errors caught by the
  extension loader are left to it. RUM drops the console echo of a reported
  assertion. Assertion reports use coarse recurrence thresholds and a per-session
  cap because invariants can fire from render loops.
- **Sentry**: transactions get the same URL redaction as errors because they
  carry the same page URL and referrer. `WorkspaceApiError` groups by operation
  and response. AbortErrors and extension-messaging failures are dropped, even
  though that also drops bare-`abort()` timeouts; chained causes are ignored so
  first-party wrappers survive. `addBreadcrumb` is safe before `Sentry.init()`.
- **`imageFailureDiagnostics`**: an `<img>` error has no status, so one probe
  re-requests the URL after a failure: `Range: bytes=0-0`, `credentials:
  'include'` to match the original request, `redirect: 'manual'` so our status
  is reported and a redirect is its own outcome, the body cancelled unread with
  its rejection swallowed, no probe for empty, malformed or cross-origin src.
  Probes are capped per page and time out quickly; the report races a pagehide
  signal so an unload never loses it, and the listener is torn down every time.
  `resource_kind` and `filename_kind` separate expiry from packaging bugs
  without sending filenames. `page_age_ms` identifies cookie-expiry failures.
- **`bootstrapTracer`**: `extensions-load-*` phases nest inside the aggregate
  and must not be summed with it; they raise `phase_count` by two. Startup ends
  when the loading screen comes down (`GraphCanvas` `finally`). A watchdog at
  30 s reports hung startups; `timed_out` is not terminal. The summary uses the
  tracer's own timings because the shared measure buffer can be cleared.
- **PostHog**: `cookie_domain` is not set because overriding it hits
  posthog-js#3578 (identity bleed on logout). Reset is tied to session state,
  not the logout button; pre-init events are not cleared on logout, an
  accepted race. Desktop attribution is set on the person so backend billing
  events inherit it. `agent_panel_open` is sampled at execution, not carried
  from the click. Teardown events go via `sendBeacon` immediately.
- **Vendor formats**: GA4 event names are bare snake_case without the `app:`
  prefix; gtag's queue requires `dataLayer.push(arguments)`; Impact requires a
  SHA1-hashed email. Search queries are truncated to cap PII while
  `query_length` keeps the full length.
- **`installNodeAddedTelemetry`**: bulk additions during workflow load are
  skipped because `workflow_imported` covers them. `withNodeAddSource` is
  synchronous because `onNodeAdded` fires synchronously inside `graph.add()`.
- **Desktop host identity**: the renderer reports `pending` before Firebase
  resolves; Desktop's main process arbitrates across partitions.
- **`getExecutionContext`**: template names come from `fullFilename` minus
  `.json` so `.app` suffixes match `knownTemplateNames`.

## Consequences

Error volume stays actionable, diagnostics never cause new errors, and cloud
SDKs never ship to local users. Vendor upgrades must recheck the PostHog,
Sentry and gtag constraints above.
