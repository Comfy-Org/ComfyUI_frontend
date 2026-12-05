# ADR-ASSETS-0081: Model library, output identity, tasks and asset panel

Date: 2026-12-05

## Status

Accepted

## Context

The model library sidebar, the asset browser and node widgets list models from
the legacy listing or the assets API, and backends differ in whether they
support `model_type:` tags and `loader_path`. Job outputs reach the frontend
from two id spaces: the history API, keyed by job and
`(nodeId, subfolder, filename)`, and the assets API, keyed by asset id; cards
may be grouped per job. Model downloads and asset exports run as backend tasks
reported over WebSocket and readable through `/tasks/{id}`, and the socket is
not a reliable terminal signal. Several asset panel behaviours work around
browser or library behaviour the code alone does not reveal.

These decisions were recovered from code comments in the comment purge.
ADR-ASSETS-DRAG-DROP-0035 owns the drag payload, ADR-ASSETS-BOUNDARY-0045 the
package boundary and ADR-ASSETS-LIFECYCLE-0030 record deletion.

## Decision

### Model library folders and loading

- Folder structure always comes from `/experiment/models`. Folders render in
  backend registration order, not alphabetically. Asset mode hides empty
  folders.
- A folder registered with an empty extension allowlist, or with only
  sentinel entries (`folder`, `''`), which are not extensions, means
  match-all and takes the default model-extension list, hiding non-model
  files. Display filtering applies only to the asset walk.
- Concurrent loads commit only the newest; folder refreshes check request id,
  refresh id and folder identity before committing, so the library never shows
  stale or blanked folders.
- Scan completions always invalidate bucket caches but reload only if
  something consumed model data, debounced; source changes trigger a reload.
- On Cloud there is no metadata read or preview endpoint, because model bytes
  live in object storage, and no disk rescan.
- `MODEL_NODE_MAPPINGS` resolves hierarchically (`a/b/c` → `a/b` → `a`); an
  empty key means the node auto-loads without a widget. Folders whose widget
  values are model ids, not asset filenames, are intentionally unmapped. The
  reverse lookup keeps the first category per node type.

### Model asset listing from one walk

- `buildModelBuckets` / `loadModelBuckets` fetch all `models`-tagged assets in
  one keyset walk and bucket them by category instead of one fetch per folder.
  An asset lands in every category it is tagged with; an asset covered by
  `model_type:` tags is grouped by those alone, so a leftover bare-tag twin
  cannot cross-list it. Which folders show is decided by `/experiment/models`.
  Models with no category are dropped with a warning, not hidden silently.
- `walkAssetPages` stops at a fixed batch backstop and returns the truncated
  listing with a warning, so buckets are complete only below it.
- The walk excludes public assets, matching the legacy per-folder listing it
  replaced; the local sidebar never showed public or community assets.
- `getAllAssetsByTag` uses keyset cursors instead of offsets because they are
  stable under concurrent inserts and deletes.
- `compareLoaderPaths` sorts subdirectories before files at every level,
  because the API returns storage order, which interleaves folders and files.
- `seedModelAssets` is fire-and-forget. The scan's fast phase writes the tags
  the sidebar needs and announces itself with `assets.seed.fast_complete`; a
  409 means a scan is already running and will emit the same event.

### Model-type tags capability and `loader_path`

- An absent `supports_model_type_tags` capability defaults to legacy bare-tag
  bucketing; flipping that default would drop bare-tagged assets. The default
  stays until the capability is universally present.
- A backend can report `supports_model_type_tags` before its `loader_path`
  writer has run; the walk then skips every asset and the tree empties.
  Backends must write `loader_path` before advertising model-type tags.
- The capability arrives asynchronously over the websocket handshake and can
  flip on reconnect. Cached buckets record the mode they were built under and
  are discarded, with any in-flight walk via a request-id bump in
  `invalidateModelBuckets`, when it differs.
- On `model_type` backends a null `loader_path` marks an unloadable asset and
  must not mint a widget value; `name` is deprecated for path semantics. Older
  backends fall back to the filename metadata, never `name`, which is a
  content hash on cloud. Loader values are validated against
  `assetFilenameSchema` because they flow into `viewMetadata` URLs and widget
  values, independent of backend validation.

### Widget pickers and model details

- `isWidgetAssetPickerEnabled`: widget pickers are cloud-only and off for a
  booted deployment, because `MODEL_NODE_MAPPINGS` is maintained for cloud
  tagging. It is not the asset-API gate (`flags.assetsEnabled`).
  `assetsStore`'s model cache runs on every distribution and relies on this
  gate at the consumers.
- A node-typed `AssetBrowserModal` titles from the node's category, not the
  first asset, whose first `model_type` may be a sibling category sharing a
  root.
- In `ModelInfoPanel`, retagging only rewrites tags; core is
  filesystem-backed and does not move the file, so the model type is editable
  on cloud only. When the asset is also immutable, the immutability reason is
  shown because it is the more specific one.

### Output asset identity

- `mapOutputsToAssetItems`: an item takes the output's `assetId` when it has
  one; otherwise its id is the job id followed by the composite
  `[nodeId, subfolder, filename]` key. Records sharing that key are dropped
  after the first either way, because colliding ids make Vue's keyed `v-for`
  in `VirtualGrid` reuse one DOM node and visibly duplicate the asset on
  scroll. The key deliberately ignores `type`, `mediaType`, `format` and
  `frame_rate` because they are not part of `AssetItem.id`. Callers that
  reverse the input (`resolveOutputAssetItems`) therefore keep the last record
  in API order.
- `overlayJobAsset`: a resolved job asset replaces the placeholder id and
  fills size, mime and preview, but never rewrites `user_metadata.nodeId`.
  `useOutputStacks` rebuilds `getOutputKey({ nodeId, subfolder, filename })`
  from that pair; adopting the endpoint's hash-correlated `node_id` would name
  an output that does not exist. The endpoint `node_id` only disambiguates.
- `enrichWithJobAssets`: outputs pair with `GET /api/jobs/{id}/assets` by
  filename. Duplicates fall back to `(filename, node_id)`, with node ids
  stringified because outputs carry `string | number` and the endpoint sends
  strings. Anything still ambiguous stays unresolved: the endpoint has no
  subfolder and no ordering guarantee, and a wrong pairing would show one
  file's preview under another's identity. An empty response degrades to the
  unresolved items so a backend without the endpoint still works.
- `findOutputAsset`: on every deployment, lookup tries an exact hash match
  first, because cloud output filenames are content hashes, and falls back to
  `name_contains` with an exact name match when no hash matches.
- `getTotalAssetOutputCount`: an expanded stack can select a job parent and
  its children together. Outputs are grouped by job and each job counts the
  larger of the parent's `outputCount` and the distinct children selected, so
  a job is never counted twice.
- Every asset drag surface writes the payload through `startAssetDrag`, as
  ADR-ASSETS-DRAG-DROP-0035 decides.

### File and media URLs

- `getAssetFileUrl`: with the assets API the file is served by id, so a
  thumbnail preview is never mistaken for the file; history items use their
  `preview_url`, which already is the file. `disposition: 'inline'` is
  requested for media elements because the default `attachment` makes
  browsers download instead of play.
- `getAssetInlineMediaUrl`: media `src` sends cookies but no headers. A
  cookie-authenticated `/assets/:id/content` request only looks in the
  session's default workspace and 404s for other workspaces, while `/view`
  searches all of the user's workspaces, so hashed assets load via
  `/view?filename=<hash>`.
- `resolveMediaSrc`: root-relative media URLs go through `api.apiURL`. With a
  web-session workspace, absolute same-origin media URLs, signed ones
  included, get `workspace_id` from `scopeMediaRoute` so the request names the
  workspace, unless the URL already carries a `workspace_id`, which is kept as
  is. Other-origin URLs (including externally signed ones), `blob:`, `data:`
  and protocol-relative URLs pass through untouched.

### Download and export tasks

- `failed` is recoverable, `completed` is authoritative: cloud's
  `HandleDownloadFile` can broadcast `failed` for a retryable error before
  asynq retries and the task later completes. The store keeps `failed`
  recheckable and lets a later `completed` replace it, and
  `useUploadModelWizard` keeps watching after `failed` or `cancelled` for the
  same reason.
- Bounded cancellation: `cancellation_pending` is not finished, but it does
  not withhold Close. The dialog hides Close only while a download is active,
  and `clearDismissibleDownloads` removes pending cancellations along with
  finished rows. Reconciliation attempts that get an authoritative task
  response are capped (`MAX_CANCELLATION_RECONCILE_ATTEMPTS`) and then yield
  `cancellation_unconfirmed`, so a backend that accepts DELETE and never
  reports cannot keep the row pending. `finalizeCancellation` leaves
  `cancelled` replaceable by a later `completed` and drops stale errors.
- 404 semantics: a 404 from `GET /tasks/{id}` is authoritative (the row is
  gone) and settles a pending cancellation; other lookup failures are
  transient and do not count toward the cap. A 404 from DELETE may mean the
  route is missing, so the task is re-read before settling. A refused cancel
  re-reads the task so the row shows its real status.
- Task status is trusted even when an older backend returns a result shape
  the parser rejects; fields learned from the socket are kept so the row
  settles instead of polling forever.
- Exports: `DELETE /tasks/{id}` is task-type agnostic, so `cancelled` is a
  finished export status even without a cancel control. Completion is final
  even if fetching the signed URL failed; late progress or cancellation frames
  cannot revive polling. A poll result is discarded if the export entry was
  replaced, which prevents a dismissed export from being re-inserted and
  downloaded twice.
- Tests keep `taskService` parsing real, because narrowing the shared
  `/tasks` `result` to one task type's shape is the defect they guard.

### Asset panel interaction

- `AssetCard` formats the date at render, not in the cached display
  transform, because the per-asset `WeakMap` cache would pin the string to the
  locale active when it was first built.
- `MediaAssetCard`'s root `@click.stop` keeps clicks outside the explicit
  selection regions from reaching the panel's empty-space deselect handler.
- `VideoHelpDialog` mounts inside other dialogs, and Reka's Escape bubbles to
  the parent and closes it too. Escape is stopped and Reka's auto-dismiss
  prevented so only this dialog closes, under the model's control.
- `useAssetGridSelection.isPointerInsidePanel`: `useElementHover` latches
  false when the selection bar under the cursor unmounts on "deselect all",
  so Ctrl/Cmd+A checks the live pointer against the panel rect instead.
- `useAssetsUrlLoader`: on Cloud only (`useUrlActionLoaders` creates it
  through `useIfCloud`), `?assets=1` opens the panel so external surfaces
  (comfy.org) can deep-link to the library; any other value is stripped and
  ignored. The tab is assigned, not toggled, so a visitor who already had it
  open keeps it open. The loader resolves after the strip lands so the next
  URL loader reads a clean query, and it survives the login redirect through
  the preserved-query system.

## Consequences

- Sidebar loads cost one walk, stale-mode caches cannot hide models, and
  unloadable or traversal-shaped paths never reach widgets. Multi-root
  categories still report root 0 (tracked separately).
- Asset ids stay unique per grid and enrichment never mislabels a file.
  Changing any id scheme, pairing key or URL route needs these invariants
  re-checked.
- Every task row can be dismissed: a pending cancellation settles on a 404 or
  at the attempt cap, and while lookups keep failing it stays
  `cancellation_pending` until Close removes it. Retried tasks still report
  success, and exports download once. Whether a failed-then-completed download
  counts as active remains an open product question (tracked separately).
- The panel workarounds look redundant in isolation; each prevents a browser
  or library bug.
