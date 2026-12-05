# ADR-TELEMETRY-0104: Telemetry providers, error reporting, event semantics and privacy

Date: 2026-12-05

## Status

Accepted

## Context

Telemetry fans out to Sentry, Datadog RUM, PostHog, Mixpanel, GTM, Impact,
Customer.io, ClickHouse and the Desktop host. Many choices were driven by
production noise, vendor behaviour, or privacy. Dashboards and analyses read
event fields defined in `packages/telemetry/src/types.ts`, and several fields
have query rules the types cannot express. These decisions were recovered
from code comments in the comment purge. ADR-TELEMETRY-ROUTING-0013 decides
which consumer a signal goes to, ADR-TELEMETRY-STARTUP-0030 covers startup
telemetry, and ADR-AGENT-PANEL-0079 owns the agent telemetry join keys
(`client_message_id`, `prompt_count` vs `visible_prompt_count`, absent
`request_path`, separate `refused_send` and `credits_exhausted` surfaces).

## Decision

### Build isolation and OSS safety

- OSS builds carry no tracking code. `initTelemetry` and the cloud providers
  are imported only from cloud builds, so provider SDKs tree-shake out of OSS
  and Desktop bundles. Verify with `DISTRIBUTION= pnpm build` and grep `dist/`
  for `trackWorkflow`, `trackEvent` and `mixpanel`; nothing should match.
- ClickHouse is a separate provider because it is the canonical store for
  post-hoc analytics.
- Providers wait on `whenStoresReady()` because their SDK imports can resolve
  before `main.ts` installs Pinia.

### Error filtering, grouping and sinks

- **`assert`**: reporters forward `message` to external telemetry, which
  groups and deduplicates by it. The message must be a static description of
  the invariant; diagnostic values go in `context`. Assertion reports use
  coarse recurrence thresholds and a per-session cap because invariants can
  fire from render loops. RUM drops the console echo of a reported assertion.
- **Preload errors (`App.vue`)**: `vite:preloadError` fires when a dynamic
  import fails, usually from stale chunks after a deploy. Failures are
  reported, but no toast is shown: third-party custom node extensions trigger
  this often (bare `vue` imports, wrong relative paths to scripts/app.js,
  missing core dependencies). Those are plugin bugs, and a generic error toast
  alarms users without telling them what to do. Preload errors caught by the
  extension loader are left to it.
- **`isFirstPartyResource`**: resource load errors are reported only for
  same-origin URLs. Third-party tags blocked by ad blockers were the largest
  Sentry group and merged with our real failures. Unparseable URLs are still
  reported. Losing `t.comfy.org` (PostHog proxy) failures is accepted.
- Resource errors reach a sink only on cloud, where `reportError` also logs;
  elsewhere they only log.
- **Reported error marker (`REPORTED_ERROR_PREFIX`)**: reporters prefix their
  console line so `isRumErrorNoise` drops that prefixed console copy of a
  failure RUM already received through `reportError`.

### Sentry

- Transactions get the same URL redaction as errors because they carry the
  same page URL and referrer.
- `WorkspaceApiError` groups by operation and response.
- AbortErrors and extension-messaging failures are dropped, even though that
  also drops bare-`abort()` timeouts; chained causes are ignored so
  first-party wrappers survive.
- `addBreadcrumb` is safe before `Sentry.init()`.

### Image load failure diagnostics (`imageFailureDiagnostics`)

- An `<img>` error has no status, so one probe re-requests the URL after a
  failure: `Range: bytes=0-0`, `credentials: 'include'` to match the original
  request, `redirect: 'manual'` so our status is reported and a redirect is
  its own outcome, the body cancelled unread with its rejection swallowed, no
  probe for empty, malformed or cross-origin src.
- Probes are capped per page and time out quickly; the report races a
  pagehide signal so an unload never loses it, and the listener is torn down
  every time.
- `resource_kind` and `filename_kind` separate expiry from packaging bugs
  without sending filenames. `page_age_ms` identifies cookie-expiry failures.
- `ImageLoadFailureMetadata` fields are optional; a missing one is an outcome
  recorded in `probe_outcome`. `source` splits Vue-node and canvas previews so
  a rate on one renderer is not read as everyone's. Under Vue nodes an upload
  can report under both a `canvas_*` and a `node_*` source, so count per
  source and never sum.

### PostHog

- `cookie_domain` is not set because overriding it hits posthog-js#3578
  (identity bleed on logout).
- Reset is tied to session state, not the logout button; pre-init events are
  not cleared on logout, an accepted race.
- Desktop attribution is set on the person so backend billing events inherit
  it.
- `agent_panel_open` is sampled at execution, not carried from the click.
- Teardown events go via `sendBeacon` immediately.

### Privacy and redaction

- **PostHog PII scrub (`piiUtil`)**: `posthog.identify(id, { email })` lands
  in `$set`, not `properties`, so `properties`, `$set` and `$set_once` are all
  sanitized.
- **URL scrub (`createPostHogUrlQueryScrub`, installed by billing-web)**: an
  absolute `http://` or `https://` URL that is a top-level value of
  `properties`, `$set` or `$set_once` drops its query and fragment, because a
  billing return URL holds a payment client secret. Relative URLs and URLs
  nested in objects are not scrubbed.
- **Email redaction (`redactSensitiveText`)**: the email regex is anchored on
  the character before the address so a long run of address characters is
  scanned once, not from every offset.
- Search queries are truncated to cap PII while `query_length` keeps the full
  length.

### Vendor formats and identity

- GA4 event names are bare snake_case without the `app:` prefix; gtag's queue
  requires `dataLayer.push(arguments)`; Impact requires a SHA1-hashed email.
- **Desktop host identity**: the renderer reports `pending` before Firebase
  resolves; Desktop's main process arbitrates across partitions.

### Event sources

- **`installNodeAddedTelemetry`**: bulk additions during workflow load are
  skipped because `workflow_imported` covers them. `withNodeAddSource` is
  synchronous because `onNodeAdded` fires synchronously inside `graph.add()`.
- **`getExecutionContext`**: template names come from `fullFilename` minus
  `.json` so `.app` suffixes match `knownTemplateNames`.

### Event field semantics

- **Agent consent (`AgentConsentOfferStage`,
  `AgentConsentOfferExitedMetadata`, `AgentConsentDecision`)**: an exit is
  identified by the pair (`exit`, `stage`). `retry_armed` is structurally
  false at the `request` stage, and the two `scope_changed_*` exits retry
  through `withConsent`, which the property does not describe. `trigger` is
  set only at `request`; queries about automatic offers must filter
  `stage != 'request'` or `trigger = 'first_load'`. Only `accepted` means
  consent is stored; "the user answered" is `accepted` or `rejected`. For
  signed-in users every impression ends in exactly one outcome; in the
  signed-out flow `accepted_pending_sign_in` ends the card and `accepted`
  follows separately. `accept_not_persisted` distinguishes the product
  failing from the user walking away, and `save_error_shown` marks endings
  after a failed save.
- **Agent starter prompts and sends** (beyond the join keys in
  ADR-AGENT-PANEL-0079): placement values are the PostHog variant keys
  verbatim, so the join to `$feature/agent-free-use-message-placement` needs
  no translation. `prompt_text_hash` is FNV-1a of the displayed text so copy
  changes under a stable id are detectable without sending text. Click
  conversion counts distinct `click_id` values, because retries mint a new
  `client_message_id`. `draft_was_empty: false` marks mixed drafts that are
  not clean per-prompt outcomes. `turn_id` is minted later than the send and
  `thread_id` is null for first messages.
- **Agent graph projection (`AgentGraphProjectionMetadata.stage`)**: on
  `applied_deferred` and batched `applied`, counts are the whole batch's and
  must not be attributed to one `op_id`. `discarded` reports zero counts on
  purpose.
- **Agent request failures and paywall**: `request_path` and `request_error`
  come from closed sets and cannot carry ids; an absent `request_error`, like
  an absent `request_path`, means "not instrumented here", never "no status".
  `manage_subscription_button` is probable, not certain, cancel intent.
- **Workflow load diagnostics**: `LinkDedupDropMetadata` fires only when a
  dropped duplicate link had a different origin, and it is cloud's only signal
  that a load lost a link. `NamedValuesShadowDiffMismatchMetadata` is
  diagnostic; the legacy side is a shadow computation never applied.

## Consequences

- Error volume stays actionable, diagnostics never cause new errors, and
  cloud SDKs never ship to local users.
- New telemetry providers must keep the OSS build check clean, and new PostHog
  events go through the same `before_send` scrubs.
- Vendor upgrades must recheck the PostHog, Sentry and gtag constraints above.
- Changing the event fields above changes the meaning of existing dashboards;
  update the analyses with the code.
