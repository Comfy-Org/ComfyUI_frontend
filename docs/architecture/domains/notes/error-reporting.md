# Error reporting and RUM diagnostics notes

Constraints that code in the `error-reporting` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Error grouping and filtering

- `assert` messages are forwarded to external telemetry, which groups and deduplicates by message, so a message must be a static description of the invariant; diagnostic values go in `context`.
- Assertion reports use coarse recurrence thresholds and a per-session cap because invariants can fire from render loops; RUM drops the console echo of a reported assertion.
- `vite:preloadError` (usually stale chunks after a deploy) is reported without a toast, because third-party custom node extensions trigger it often (bare `vue` imports, wrong relative paths to scripts/app.js, missing core dependencies) and a generic toast alarms users without telling them what to do. Preload errors the extension loader catches are left to it.
- `isFirstPartyResource`: resource load errors are reported only for same-origin URLs, because ad-blocked third-party tags were the largest Sentry group and merged with real failures. Unparseable URLs are still reported; losing `t.comfy.org` (PostHog proxy) failures is accepted.
- Resource errors reach a sink only on cloud, where `reportError` also logs; on desktop they only log, and the `localhost` distribution installs no resource-error listener.
- Reporters prefix their console line with `REPORTED_ERROR_PREFIX` so `isRumErrorNoise` drops the console copy of a failure RUM already received through `reportError`.
- URLs sent to telemetry keep only origin and path (`stripUrlQuery`), because a query string or fragment can carry a client secret or an email address.
- `redactSensitiveText` anchors its email regex on the character before the address so a long run of address characters is scanned once, not from every offset.

## Datadog RUM

- Every Comfy web surface reports to one Datadog RUM application (`COMFY_RUM_APPLICATION`) and distinguishes itself only by its own `service`.
- `DeployEnv` values (`prod-v2`, `stg-v2`, `test-v2`) name the backend family a RUM session reports under, as Datadog dashboards and backend engineers name it, so they are not renamed to frontend terms.

## Sentry

- Transactions get the same URL redaction as errors because they carry the same page URL and referrer.
- `WorkspaceApiError` groups by operation and response.
- AbortErrors and extension-messaging failures are dropped, even though that also drops bare-`abort()` timeouts; chained causes are ignored so first-party wrappers survive.
- `addBreadcrumb` is safe to call before `Sentry.init()`.

## Image load failure diagnostics

- An `<img>` error has no status, so `imageFailureDiagnostics` re-requests the URL once: `Range: bytes=0-0`, `credentials: 'include'` to match the original request, `redirect: 'manual'` so our own status is reported and a redirect is its own outcome, and the body cancelled unread with its rejection swallowed. Empty, malformed and cross-origin `src` values are not probed.
- Probes are capped per page and time out quickly; the report races a pagehide signal so an unload never loses it, and the listener is torn down every time.
- `resource_kind` and `filename_kind` separate expiry from packaging bugs without sending filenames; `page_age_ms` identifies cookie-expiry failures.
