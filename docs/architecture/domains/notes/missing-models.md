# Missing model detection and download notes

Constraints that code in the `missing-models` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Verification and scope

- On Cloud, scans return `isMissing: undefined` for widgets that assets can supply, until async verification resolves; on OSS this applies only to generated output media. The realtime add and un-bypass paths must verify pending candidates, not drop them. A late result is accepted only if its node still exists in the current root graph and is active. Cancellation of scans started by a graph load is governed by ADR-GRAPH-LOAD-serialize-graph-mutation-and-scope-hook-re-entry-to-its-dispatch.
- `missingModelPipeline` drops candidates in muted or bypassed scopes before verification, and it checks promoted host candidates through `sourceExecutionId`. This is deliberately one-way: a dropped candidate is not brought back if the user un-bypasses during verification, because the realtime mode-change path rescans. As a result, verification can briefly miss errors after an un-bypass.
- Candidates are checked again when they are surfaced, because the user may have bypassed a container or changed the selection while verification ran.
- Scanners for missing models and missing media check only each node's own mode. `isAncestorPathActive` is applied afterwards, so a muted or bypassed subgraph hides its interior entries without every scanner tracking ancestor state.
- `missingModelStore` holds the model interaction state, so download progress survives component remounts and tab switches.

## Scan matching

- The realtime single-node scan in `missingModelScan` copies url, hash and directory from the node's `properties.models`, not the workflow `models[]`; without that, download buttons disappear after a bypass cycle, which the `missing_models_from_node_properties` fixture covers. When a candidate has a directory, a match requires the directory to agree, because one node can reference two models with the same name in different folders.
- The set of extensions that scanning recognises is broad. The set eligible for download is a deliberately narrower subset that excludes formats such as `.bin`, `.onnx` and `.gguf`, so download eligibility is stricter than detection.
- On a developer-platform deployment the node catalog comes from the deployment's Release, so `releaseModelOptions` treats its loader options as present whatever Cloud's model library holds, and anything else falls through to the library check. The boot listing is awaited only up to a backstop, because its sign-in step can hang before the request timeout starts. `cloudReleaseModelOptions` supplies it only on Cloud when `couldBootOnDeployment()` holds, so a scan never waits on the listing when there can be no Release.
- `scanAllModelCandidates` reads widget names and values, so it runs only after `graph.configure()` has set them.

## Downloads

- `missingModelDownload` tries the access page through the desktop bridge first whenever a bridge exists. `isRemote()` describes the backend, not the user, and the Electron anchor fallback opens the system browser, which does not have the provider's cookies. `openModelAccessPage` still falls back to that anchor when the bridge returns false or throws.
- Only the Electron path resolves a `savePath`. Desktop 2 takes the logical directory, and the browser opens the URL.
- Metadata HEAD requests are sent without credentials, so a re-check cannot clear gating.
- `fetchModelMetadataWithStatus` (`missingModelDownload.ts`) returns a cached result without a request; on a cache miss, a caller that passes an abort signal gets its own request instead of joining a shared request it could not cancel.
