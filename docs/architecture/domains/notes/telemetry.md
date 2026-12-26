# Product telemetry notes

Constraints that code in the `telemetry` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Providers and sources

- Providers wait on `whenStoresReady()` because their SDK imports can resolve before `main.ts` installs Pinia. Boot calls `markStoresPending` before starting telemetry and `markStoresReady` right after `app.use(pinia)`; outside that window `whenStoresReady()` is already resolved.
- `MixpanelTelemetryProvider` imports `mixpanel-browser` dynamically so OSS builds do not bundle it.
- When telemetry is opted out, the Syft UMD installs a `SyftDisabledClient`, which has only `enable()`, as `window.syft` instead of a `SyftDataClient`.
- `rumBeforeSend` redacts a long-task script's `invoker` as well as its `source_url`, because a `classic-script` invoker is the script's own `src`, query string included.
- `installNodeAddedTelemetry` skips bulk additions during workflow load because `workflow_imported` covers them. `withNodeAddSource` is synchronous because `onNodeAdded` fires synchronously inside `graph.add()`.
- `getExecutionContext` takes template names from `fullFilename` minus `.json` so `.app` suffixes match `knownTemplateNames` (see ADR-WORKFLOW-MANAGEMENT-app-mode-workflows-use-the-app-json-suffix); the `template_*` fields are set only when `is_template` is true.
- Desktop host identity: the renderer reports `pending` before Firebase resolves; Desktop's main process arbitrates across partitions.
- Search queries are truncated to cap PII, while `query_length` keeps the full length.
- `useTelemetry()` returns null in OSS builds, where no registry is installed, so callers use optional chaining (`useTelemetry()?.trackAuth(...)`) and every tracking call is a no-op there.
- `COMFY_POSTHOG_OPTIONS` holds the PostHog settings every Comfy web surface shares; each surface adds its own token, API host and `before_send`.
- `posthogProjectToken` from `/api/features` is the Cloud app's own PostHog project, so every Comfy surface reports into one project.
- `billing.operation.*` events are emitted by the billing operation lifecycle for every observed `billing_op_id`, whichever presentation settled it.
- SSO telemetry carries ids and enums only, never an email, a name or an organization name; `flowId` joins one attempt's steps across the identity-provider redirect, and the `redirect` presentation is never followed by `sso_continue_clicked`.
- `ssoFlowStore` keeps the attempt in session storage across the redirect and falls back to memory for the page when storage fails, so telemetry never fails a sign-in.

## Event field semantics (`packages/telemetry/src/types.ts`)

- `ImageLoadFailureMetadata` fields are optional; a missing one is an outcome recorded in `probe_outcome`. `source` splits Vue-node and canvas previews; under Vue nodes an upload can report under both a `canvas_*` and a `node_*` source, so count per source and never sum.
- Agent consent: an exit is identified by the pair (`exit`, `stage`). `retry_armed` is structurally false at the `request` stage, and the two `scope_changed_*` exits retry through `withConsent`, which the property does not describe.
- Agent consent: `trigger` is set only at `request`, so queries about automatic offers must filter `stage != 'request'` or `trigger = 'first_load'`. Only `accepted` means consent is stored; "the user answered" is `accepted` or `rejected`.
- Agent consent: for signed-in users every impression ends in exactly one outcome; in the signed-out flow `accepted_pending_sign_in` ends the card and `accepted` follows separately. `accept_not_persisted` distinguishes the product failing from the user walking away, and `save_error_shown` marks endings after a failed save.
- Agent starter prompts: placement values are the PostHog variant keys verbatim, so the join to `$feature/agent-free-use-message-placement` needs no translation. `prompt_text_hash` is FNV-1a of the displayed text, so copy changes under a stable id are detectable without sending text.
- Agent sends: click conversion counts distinct `starter_prompt_click_id` values on send events, joined to the click event's `click_id`, because retries mint a new `client_message_id`. `draft_was_empty: false` marks mixed drafts that are not clean per-prompt outcomes. `turn_id` is minted after the send and `thread_id` is null for first messages.
- `AgentGraphProjectionMetadata.stage`: on `applied_deferred` and batched `applied`, counts are the whole batch's and must not be attributed to one `op_id`; `discarded` reports zero counts on purpose.
- Agent request failures: `request_path` and `request_error` come from closed sets and cannot carry ids; an absent `request_error` means "not instrumented here", never "no status". `manage_subscription_button` is probable, not certain, cancel intent.
- `LinkDedupDropMetadata` fires only when a dropped duplicate link had a different origin, and it is cloud's only signal that a load lost a link. `NamedValuesShadowDiffMismatchMetadata` is diagnostic; its legacy side is a shadow computation never applied.
- The `topup` funnel has no `timeout` stage; the poller reports a timed-out top-up as `failed` with `failure_category: 'poll_timeout'`.
- Changing any field above changes the meaning of existing dashboards; update the analyses with the code.

## Once-per-tab events

- billing-web's `trackOncePerTab` stores reported events in sessionStorage because it survives a reload and ends with the tab, the span of one tab entry. A tab that refuses storage still reports once per page.
