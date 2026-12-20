# Assets notes

Constraints that code in the `assets` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Model asset listing

- `walkAssetPages` excludes public assets, which matches the legacy per-folder listing it replaced; the local sidebar never showed public or community assets (see the model-library notes).
- `getAllAssetsByTag` pages with keyset cursors, not offsets, because cursors stay stable while assets are inserted and deleted.
- `compareLoaderPaths` sorts subdirectories before files at every level, because the API returns storage order, which mixes folders and files.
- `seedModelAssets` is fire-and-forget. The scan's fast phase writes the tags the sidebar needs and then emits `assets.seed.fast_complete`. A 409 means a scan is already running and will emit the same event.
- When `supports_model_type_tags` is absent, the listing falls back to legacy bare-tag bucketing. Changing that default would drop assets that only have bare tags.
- A backend can advertise `supports_model_type_tags` before its `loader_path` writer has run; the walk then skips every asset and the tree goes empty. Backends must write `loader_path` before they advertise model-type tags.
- `invalidateModelBuckets` throws away cached buckets built under a different capability mode, and it bumps the request id so an in-flight walk is discarded too.
- On `model_type` backends, a null `loader_path` marks an asset that cannot be loaded, and it must not become a widget value. `name` is deprecated for path semantics. Older backends fall back to the filename metadata and never to `name`, which is a content hash on cloud.
- Loader values are validated against `assetFilenameSchema` whatever the backend validates, because they flow into `viewMetadata` URLs and widget values.
- `PagedList.loadMore` resolves whether pagination advanced; a caller that walks pages (as the combo widget does over input assets) stops on `false` or it loops forever.

## Widget value resolution

- `resolveWidgetValueAsset` resolves `null` only when the asset is confirmed absent and `undefined` when it cannot tell: assets disabled, a failed or aborted lookup, or a nested-file search whose page says more results exist.

## Widget pickers and model details

- `isWidgetAssetPickerEnabled` enables widget pickers on cloud only, and turns them off on a booted deployment, because `MODEL_NODE_MAPPINGS` is maintained for cloud tagging. It is a different gate from the asset-API gate `flags.assetsEnabled`. The model cache in `assetsStore` runs on every distribution and relies on consumers checking this gate.
- When `AssetBrowserModal` is opened for a node type, its title comes from the node's category. The first asset's first `model_type` may be a sibling category under the same root.
- In `ModelInfoPanel`, the model type can be edited only on cloud. Retagging only rewrites tags, and core is backed by the filesystem, so it would not move the file. When the asset is also immutable, the panel shows the immutability reason because it is more specific.

## Output asset identity

- `mapOutputsToAssetItems` uses the output's `assetId` when there is one. Otherwise the id is the job id followed by the `[nodeId, subfolder, filename]` key. After the first record with a given key, later ones are dropped, because colliding ids make the keyed `v-for` in `VirtualGrid` reuse one DOM node and show the asset twice while scrolling.
- The output key ignores `type`, `mediaType`, `format` and `frame_rate` because they are not part of `AssetItem.id`. `resolveOutputAssetItems` reverses its input, so it keeps the last record in API order.
- `overlayJobAsset` replaces the placeholder id and fills in size, mime type and preview, but it never rewrites `user_metadata.nodeId`. `useOutputStacks` rebuilds `getOutputKey` from that value, and the endpoint's hash-correlated `node_id` would name an output that does not exist. The endpoint `node_id` is used only to tell candidates apart.
- `enrichWithJobAssets` pairs outputs with `GET /api/jobs/{id}/assets` by filename. When filenames repeat, it pairs by `(filename, node_id)`, with node ids converted to strings. Anything still ambiguous stays unresolved, because the endpoint returns no subfolder and no guaranteed order, and a wrong pairing would show one file's preview under another file's identity. An empty response leaves the items unresolved, so a backend without this endpoint still works.
- `findOutputAsset` tries an exact hash match first on every deployment, because cloud output filenames are content hashes. If no hash matches, it falls back to `name_contains` and requires an exact name match.
- `getTotalAssetOutputCount` groups selected outputs by job. Each job counts the larger of the parent's `outputCount` and the number of distinct children selected, so an expanded stack that selects a parent and its children never counts the job twice.
- Every asset drag surface writes its payload through `startAssetDrag` (see ADR-ASSETS-DRAG-DROP-asset-card-drag-uses-file-url).
- A job-grouped output card carries the job id as its `id`; the assets-API id of the asset holding its own file is `user_metadata.assetId`, which `getAssetContentId` reads before falling back to `id`.
- `extractApiPromptFromAsset` returns the job's stored API-format prompt unvalidated, so callers gate it with `app.isApiJson` before loading it; only API-submitted jobs store one, so it is the fallback for assets whose job embeds no editor workflow.

## File and media URLs

- With the assets API, `getAssetFileUrl` serves the file by asset id, so a thumbnail preview is never mistaken for the file. History items use their `preview_url`, which already is the file. Media elements request `disposition: 'inline'`, because the default `attachment` makes browsers download instead of play.
- On Cloud, `getAssetInlineMediaUrl` loads hashed assets through `/view?filename=<hash>`; elsewhere, or without a hash, it uses `getAssetFileUrl`. A media `src` sends cookies but no headers. A cookie-authenticated `/assets/:id/content` request looks only in the session's default workspace and returns 404 for other workspaces, while `/view` searches all of the user's workspaces.
- `resolveMediaSrc` routes root-relative media URLs through `api.apiURL`. When there is a web-session workspace, it adds `workspace_id` from `scopeMediaRoute` to absolute same-origin URLs, including signed ones, unless the URL already has a `workspace_id`. URLs on another origin (including externally signed ones), `blob:`, `data:` and protocol-relative URLs pass through unchanged.

## Uploads

- `uploadTimeoutMs` gives every request in a concurrent upload batch a timeout sized for the whole batch's bytes at the 256 KiB/s floor, because the files share one link; Desktop uploads get the flat base timeout.

## Download and export tasks

- `assetDownloadStore` treats `failed` as recoverable and `completed` as final. Cloud's `HandleDownloadFile` can broadcast `failed` for a retryable error before asynq retries the task and it completes, so the store keeps a failed task checkable and lets a later `completed` replace it. `useUploadModelWizard` keeps watching after `failed` or `cancelled` for the same reason.
- A row in `cancellation_pending` is not finished, but it does not block Close. The dialog hides Close only while a download is active, and `clearDismissibleDownloads` removes pending cancellations along with finished rows.
- Reconciliation attempts that get an authoritative task response are capped at `MAX_CANCELLATION_RECONCILE_ATTEMPTS`, after which the row becomes `cancellation_unconfirmed`. Without the cap, a backend that accepts DELETE and never reports back would keep the row pending forever. `finalizeCancellation` still lets a later `completed` replace `cancelled`, and it drops stale errors.
- A 404 from `GET /tasks/{id}` is authoritative: the task is gone, and the pending cancellation settles. Other lookup failures are treated as transient and do not count toward the cap. A 404 from DELETE may only mean the route is missing, so the task is re-read before it settles. A refused cancel also re-reads the task so the row shows its real status.
- Task status is trusted even when an older backend returns a result the parser rejects. Fields learned from the socket are kept, so the row settles instead of polling forever.
- `assetExportStore` treats `cancelled` as a finished export status even though exports have no cancel control, because `DELETE /tasks/{id}` works on any task type. Completion is final even if fetching the signed URL fails, and late progress or cancellation frames cannot restart polling.
- `assetExportStore` discards a poll result when its export entry has been replaced, so a dismissed export is never re-inserted and downloaded twice.
- Download and export store tests use the real `taskService` parsing, because the bug they guard against is narrowing the shared `/tasks` `result` to one task type's shape.
- Whether a download that failed and then completed counts as active is still an open product question.

## Asset panel interaction

- `AssetCard` formats the date at render time, not in the cached display transform. The per-asset `WeakMap` cache would otherwise freeze the string in the locale that was active when it was first built.
- Media thumbnails inside a draggable card (`MediaImageTop`, `Media3DTop`, `AssetsListItemPreview`) set `:draggable="false"`, or Chromium pre-fills `text/uri-list` and `dataTransfer.items.add` throws `NotSupportedError` (CLOUD-FRONTEND-STAGING-4J4).
- `MediaAssetFilterBar` renders its filter menu only on Cloud, and `VirtualGrid` can omit the 3D card from its first render (#11635), so specs call `waitForAssets()` without a count.
- The root `@click.stop` on `MediaAssetCard` keeps clicks outside the explicit selection regions from reaching the panel's empty-space deselect handler.
- `VideoHelpDialog` mounts inside other dialogs, and Reka's Escape event bubbles up and closes the parent too. The dialog stops Escape and prevents Reka's auto-dismiss, so only this dialog closes, under its model's control.
- `useAssetGridSelection.isPointerInsidePanel` checks the live pointer position against the panel's rectangle for Ctrl/Cmd+A, because `useElementHover` stays stuck at false when the selection bar under the cursor unmounts on "deselect all".
- `useAssetsUrlLoader` runs on Cloud only (`useUrlActionLoaders` creates it through `useIfCloud`). `?assets=1` opens the panel so external sites such as comfy.org can link straight to the library; any other value is removed and ignored. The tab is assigned rather than toggled, so a visitor who already had it open keeps it open.
- `useAssetsUrlLoader` resolves only after the query parameter has been removed, so the next URL loader reads a clean query. The parameter survives the login redirect through the preserved-query system.
