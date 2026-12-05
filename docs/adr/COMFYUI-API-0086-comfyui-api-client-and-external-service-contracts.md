# ADR-COMFYUI-API-0086: ComfyUI API Client and External Service Contracts

Date: 2026-12-05

## Status

Accepted

## Context

The frontend and `@comfyorg/api-client` (`ComfyApi` and its helper modules) talk to local ComfyUI, to Cloud and to proxies in front of them. They read error bodies, `/features`, `/tasks`, job data, node help pages and user file responses, and they must survive backend restarts, missing endpoints and HTTP/2 behaviour. Several behaviours follow from server, browser or telemetry constraints that the code does not show. These decisions were recovered from code comments in the comment purge.

## Decision

### Error bodies (`remote/comfyui/errors`, `taskService`)

- `errorResponseFromBody` is the single place that tolerates partial flat `ErrorResponse` payloads, so call sites never shape-sniff; nested domain envelopes are out of scope.
- A raw non-JSON body becomes the message only when it is short and does not open with a markup tag, so proxy text survives and HTML gateway pages fall back to a status-derived message. A JSON body's `message` field passes through unchanged.
- In flat `{ error, message }` bodies, `error` is a code only when it looks like one.
- Task cancellation errors never include the response body, because the message reaches a toast and telemetry and a 5xx body is usually an HTML page or stack trace. `ComfyApi.cancelJob` and `cancelJobs` still append the raw response body to their error message, which `QueueProgressOverlay` shows in a toast; this is a known gap.

### `/tasks` results

`TaskResponse.result` stays an opaque record and each caller parses its own task type's result. Narrowing it on the shared response would make `getTask` reject every other task type and silently disable their reconciliation.

### Remote config

- The bootstrap `/features` fetch has a timeout so a wedged endpoint cannot block `app.mount`; on timeout the last known config or build defaults apply.
- `loadRemoteConfigUntilReady` blocks until the server names the Firebase project; a loopback harness, which never sends one, stops after one more read.
- The standalone agent harness ignores ComfyUI's `agent` feature because it runs its own agent.
- The onboarding survey and its translations are served by the backend so they change without a frontend release.
- Wire values such as `hosted_billing_destination`, `signup_turnstile`, `stripe_publishable_key` and `billing_web_url` are raw and unvalidated; they are read only through their normalising reader. A new remote config field that is not a boolean needs a normalising reader.

### Previews

- On Cloud, image previews request `res=512`; the server resizes so the client never loads large originals for a preview.
- `getPreviewFormatParam` is used only for image outputs; it forces the server to load the file as an image.

### Queue and job caching

- Polling reschedules after any queue update completes, whether polling or a WebSocket event triggered it, to avoid redundant requests.
- Job output assets are cached only when the result is complete and non-empty: an empty list usually means the endpoint is unavailable or assets are not persisted yet, and caching it would pin the wrong answer until eviction.

### Composition boundary (`ApiAuthProvider`, `ComfyApiPorts`)

The client knows nothing about Firebase or workspace sessions. The composition root installs one `ApiAuthProvider` for the current distribution; requests made before `setAuthProvider` are anonymous.

### Socket lifetime (`socketGeneration`, `resetSocket`, `reconnectSocket`)

- `createSocket()` holds `socket === null` across its async token fetch, so two attempts can overlap (an identity reset racing the close handler's reconnect, or two quick resets). Every attempt captures a monotonic generation and proceeds only if it is still the latest after its awaits, so the newest identity wins and superseded attempts never open a socket.
- `resetSocket` runs on a direct identity change so a tab cannot keep receiving the previous account's realtime events over a handshake authenticated as that account.
- Reconnects detach the old socket before closing it so its close handler does not start a competing reconnect.

### Server feature flags (`serverFeatureFlags`, `serverFeatureFlagsSettled`)

Settled means the server delivered a map, or delivery was abandoned (5 s timeout or the socket closed first). It is not monotonic: each replacement socket resets it to false. A reconnect keeps the previous map (only `agent` is dropped on reset), because clearing it would downgrade every `serverSupportsFeature()` caller until the next delivery.

### Event listener isolation (`wrapListener`)

Listeners, usually third-party custom nodes, are wrapped so a throw or rejected promise is logged instead of reaching global telemetry as an unhandled error. Logging is at `warn` because RUM collects `console.error`. The wrapper is a regular function so `this` stays the event target, and one original listener always maps to one wrapper so removal still matches. `ComfyApi` is declared through interface merging because `EventTarget` typing has no generic capability.

### Auth scheme reporting (`addCloudAuthHeader`, `AuthScheme`)

The helper that obtains the header reports which scheme was actually used; a caller that announced `cloud-auth-header` up front would misreport the unauthenticated case. `AuthScheme` stays three values: `none` covers both off-cloud and a cloud request without a header, which the deploy surface already distinguishes.

### Error message shape (`getSettings`, `storeUserData`)

- HTTP/2 carries no reason phrase and Cloud is HTTP/2, so `statusText` is always empty there. Error messages name the failing request instead of depending on `statusText`; an empty `UnauthorizedError` once produced an untitled Sentry group of unactionable events.
- Reported messages, tags and routes never embed file names, because unbounded cardinality fragments grouping. `storeUserData` failure reports carry the file name only in `context.file`.

### Timeouts (`apiTimeouts.ts`)

Request bounds live in a leaf module so callers that must outlast a request derive from the same numbers. They are not exported from `src/scripts/api.ts`, whose manual mock exports only `api`; a constant read through it would be `undefined`, and a `setTimeout` armed with `NaN` fires immediately. `FETCH_RESPONSE_HEADERS_TIMEOUT_MS` bounds headers, not the body, and a 401 remint arms it a second time.

### Browser support (`throwIfAborted`)

Native `AbortSignal.throwIfAborted()` is missing on Chrome < 100 and Safari < 15.4, so the client ships its own.

### Web session requests (`fetchOnWebSession`)

`csrf_invalid`, and a 401 when `retriesLapsedSession` is set, are retried once on a refreshed session for the same user and workspace. `workspace_access_denied` drops that workspace and is never replayed against another one.

### Prompt payload (`QueuePromptRequestBody`)

Backend nodes read `auth_token_comfy_org` and `api_key_comfy_org` through the hidden inputs `AUTH_TOKEN_COMFY_ORG` and `API_KEY_COMFY_ORG`. `comfy_usage_source` is forwarded by the backend to API nodes' upstream requests as the `Comfy-Usage-Source` header. A `preview_method` of `default` means the server's CLI setting.

### Frontend events (`autoQueueGraphChanged`)

Local edits are filtered through the prompt-relevant projection and only while Run (on change) is active; position, size, title, collapse, group, viewport and slot-label changes do not fire it. Server-pushed `graphChanged` is forwarded unfiltered. Third-party presentation-only nodes count as prompt-relevant.

### Wire types (`executionTypes.ts`, `jobTypes.ts`, `types.ts`, `templateTypes.ts`)

- Core's OpenAPI has no websocket frame schemas; `workflow_id` on frames is the `workflow_metadata` request map read back, and only the map's value type transfers. The generated type is inlined into published declarations so external consumers need no private package.
- Cloud may send a `null` traceback. Billing status pushes are hints; clients reconcile by reading billing status.
- Local `/api/jobs` sends explicit nulls where Cloud omits, so the count fields are nullable; `.int()` from `zJobEntry` is intentionally stricter than the old `z.number()`.
- The job assets envelope is lenient because the Cloud serialiser drops null fields and the pagination convention is unconfirmed; a missing field means "no more pages". The server caps pages at 500 and the client caps page count, and any failure returns what was gathered with `complete: false` so callers do not cache a truncated list.
- `ModelFolderInfo.extensions` is absent on older backends.
- `TemplateInfo.isApp` comes from the workflow's `extra.linearMode`; never fall back to the `.app` filename suffix, which is wrong in both directions.

### Connection resilience

- `useLogsTerminal` registers listeners synchronously before any await so a reconnect during mount is not missed. In-flight fetches use AbortControllers: a resync aborts the mount fetch and any earlier resync so a late response cannot overwrite the post-reconnect view, and unmount mid-fetch never writes to a disposed terminal. After a backend restart the per-client log subscription is lost, so the resync re-subscribes.
- `useReconnectingNotification`: background-tab timer throttling can fire disconnect and reconnect together when focus returns, so a longer toast delay applies during a grace window after visibility is regained.

### Other service wire conventions

- `nodeHelpService` rejects HTML responses because SPA fallbacks return 200 HTML for missing docs.
- `userFileStore` normalises the timestamps that save and rename responses return, which can be milliseconds or ISO strings from Go's `time.Time`; `syncFiles` stores a listing's `modified` value as received.

## Consequences

- Error toasts built through `errorResponseFromBody` never show an oversized or markup-opening raw body; `taskService` never shows the body at all.
- Changes to socket reconnection, listener registration or error messages must keep these invariants; `ComfyApi.eventListeners.test.ts` and the socket tests cover part of them.
- Server-side schema changes (job counts, asset pagination, traceback) need the lenient parsing revisited.
- Reconnects, missing endpoints and stale sessions degrade instead of hanging or producing unattributable error groups.
