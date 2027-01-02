# Extension runtime notes

Constraints that code in the `extension-runtime` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Canvas drops (`app.ts`)

- The app drop handler syncs `graph_mouse` from the drop event, because `graph_mouse` only updates on mousemove and files dragged from another window would otherwise land at a stale position.
- Node drops go through `onDragDrop`, not LiteGraph's `onDropFile`, which fires once per file with the same file.
- When a dropped file carries both a workflow and parameters, the workflow wins.
- `altDropHint` keeps an in-memory count so a failed storage write cannot let the hint exceed its display limit.

## Extension identity and disabling

- An extension's `name` uniquely identifies it; settings and the disabled list refer to it by name, so renaming an extension is a breaking change for users' settings.
- `disabledExtensionNames` in `extensionStore` is a ref, not a computed over the setting, because disabling an extension takes effect only after a page reload. Each `loadExtensions` run, which happens on every `GraphCanvas` mount, replaces the set from the setting.
- Core always disables `pysssss.Locking` (replaced by core pin/unpin, litegraph.js PR 117), `pysssss.SnapToGrid` (replaced by `Comfy.Graph.AlwaysSnapToGrid`; it writes global `app.shiftDown`, disallowed since v1.3.12, issue 1176), and `pysssss.FaviconStatus` and `KJNodes.browserstatus` (favicon status is in core since v1.20, PR 3880). Removing an entry re-enables a conflicting extension.
- `captureSafeExtensionBoot` reads `?safe` and removes it from the address bar with `history.replaceState` before the router is created, so safe mode covers only the current load and a reload boots normally.
- An extension's `menuCommands` groups may only name command ids from that extension's own `commands` array; `loadExtensionMenuCommands` silently drops any other id.

## Legacy app surface

- Clipspace state lives in `@/scripts/clipspace` and is exposed as `ComfyApp` statics because custom nodes read it there (see ADR-EXTENSION-RUNTIME-window-globals-exist-only-for-extensions).
- Graph `onConfigure` in `app.ts` fires `onGraphConfigured` before and `onAfterGraphConfigured` after configuring; widget inputs and primitive nodes depend on both.
- `src/scripts/ui/menu/index.ts` re-exports components so Vite shims them, and keeps the actions button group because custom scripts attach to it.
- `legacyVhsUnbatchWarning` stays silent on Cloud, which pins the VideoHelperSuite pack version.

## Experimental auth hooks

- `ComfyExtension.onAuthUserResolved`, `onAuthTokenRefreshed` and `onAuthUserLogout` are experimental and may change or be removed; extension documentation must say so. `onAuthUserResolved` replays the latest value to an extension that registers late.

## Legacy UI helpers

- `draggableList.ts` re-adds `is-idle` after a frame so CSS transitions do not animate the stale drag transform.
- `imagePreview` toggles pointer events so `elementFromPoint` can hit-test images.

## ComfyApi socket and events

- `ComfyApi.createSocket()` holds `socket === null` across its async token fetch, so attempts can overlap; each attempt captures a monotonic `socketGeneration` and proceeds only if it is still the latest after its awaits, so the newest identity wins and superseded attempts never open a socket.
- `resetSocket` runs on a direct identity change so a tab never keeps receiving the previous account's realtime events over a handshake authenticated as that account.
- Reconnects detach the old socket before closing it, so its close handler does not start a competing reconnect.
- `serverFeatureFlagsSettled` means the server delivered a map or delivery was abandoned (5 s timeout or the socket closed first); it is not monotonic and resets to false on each replacement socket.
- A reconnect keeps the previous `serverFeatureFlags` map (only `agent` is dropped on reset), because clearing it would downgrade every `serverSupportsFeature()` caller until the next delivery.
- `wrapListener` wraps listeners, usually third-party custom nodes, so a throw or rejected promise is logged at `warn` instead of reaching global telemetry as an unhandled error; `warn` because RUM collects `console.error`.
- The `wrapListener` wrapper is a regular function so `this` stays the event target, and one original listener always maps to one wrapper so removal still matches.
- `ComfyApi` is declared through interface merging because `EventTarget` typing has no generic capability.
- `autoQueueGraphChanged` fires for local edits only while Run (on change) is active and only for prompt-relevant changes (not position, size, title, collapse, group, viewport or slot-label changes); server-pushed `graphChanged` is forwarded unfiltered, and third-party presentation-only nodes count as prompt-relevant.

## ComfyApi requests

- Error messages from `getSettings`, `storeUserData` and similar calls name the failing request and never depend on `statusText`, because HTTP/2 (which Cloud uses) carries no reason phrase and an empty message groups as an untitled Sentry error.
- Reported messages, tags and routes never embed file names, because unbounded cardinality fragments grouping; `storeUserData` failure reports carry the file name only in `context.file`.
- Request bounds live in the leaf module `apiTimeouts.ts` so callers that must outlast a request derive from the same numbers; they are not exported from `src/scripts/api.ts`, whose manual mock exports only `api`, so a constant read through it would be `undefined` and a `setTimeout(NaN)` fires immediately.
- `FETCH_RESPONSE_HEADERS_TIMEOUT_MS` bounds headers, not the body, and a 401 remint arms it a second time.
- The client ships its own `throwIfAborted` because native `AbortSignal.throwIfAborted()` is missing on Chrome < 100 and Safari < 15.4.
- In `QueuePromptRequestBody`, backend nodes read `auth_token_comfy_org` and `api_key_comfy_org` through the hidden inputs `AUTH_TOKEN_COMFY_ORG` and `API_KEY_COMFY_ORG`; `comfy_usage_source` is forwarded by the backend to API nodes' upstream requests as `Comfy-Usage-Source`; a `preview_method` of `default` means the server's CLI setting.
- `ComfyApi.cancelJob` and `cancelJobs` still append the raw response body to their error message, which `QueueProgressOverlay` shows in a toast; this is a known gap against the `taskService` rule.

## Reconnect notification

- `useReconnectingNotification` applies a longer toast delay during a grace window after visibility is regained, because background-tab timer throttling can fire disconnect and reconnect together when focus returns.
