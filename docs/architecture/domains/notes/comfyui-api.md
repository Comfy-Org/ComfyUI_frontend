# ComfyUI API contracts notes

Constraints that code in the `comfyui-api` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Error bodies

- `errorResponseFromBody` (`src/platform/remote/comfyui/errors`) is the single place that tolerates partial flat `ErrorResponse` payloads, so call sites never shape-sniff; nested domain envelopes are out of scope.
- A raw non-JSON body becomes the message only when it is short and does not open with a markup tag, so proxy text survives and HTML gateway pages fall back to a status-derived message; a JSON body's `message` passes through unchanged.
- In flat `{ error, message }` bodies, `error` is treated as a code only when it looks like one.

## Wire types

- Core's OpenAPI has no websocket frame schemas; `workflow_id` on frames (`executionTypes.ts`) is one entry of the `workflow_metadata` request map, which core merges into the frame (Cloud ignores the map and stamps routing ids itself, see ADR-EXECUTION-ROUTING-workflow-ownership-for-websocket-frames); only the map's value type transfers, and the generated type is inlined into published declarations so external consumers need no private package.
- Cloud may send a `null` traceback; billing status pushes are hints, and clients reconcile by reading billing status.
- `ModelFolderInfo.extensions` (`types.ts`) is absent on older backends.
- `createAnnotatedPath` produces the annotated filepath form (`subfolder/filename [type]`, with no annotation for `input`) that the backend's `folder_paths.py` parses.

## Request options

- `FetchApiOptions.onAuthScheme` reports which auth path was taken, separately from `onAuthHeader`'s attached-or-not boolean; `onAuthCredential` reports the kind of credential sent, to tell a missing token from a wrong one.
- `FetchApiOptions.skipStatusRetry` sends the request once, for callers that already retry on their own backoff.
- `queuePrompt` never sends `previewMethod: 'default'`, because that value means the server's CLI setting applies.
