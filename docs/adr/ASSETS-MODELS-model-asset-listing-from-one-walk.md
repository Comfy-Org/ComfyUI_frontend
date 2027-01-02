# ADR-ASSETS-MODELS-model-asset-listing-from-one-walk: Model Asset Listing From One Walk of the Models Tag

Date: 2026-12-05

## Status

Accepted

## Context

The model sidebar, the asset browser and node widgets list models from the
assets API. Backends differ in whether they support `model_type:` tags and
`loader_path`. These records were moved out of code comments when the
repository adopted a no-comments policy.

## Decision

- **`buildModelBuckets` / `loadModelBuckets`**: all `models`-tagged assets are
  fetched in one keyset walk and bucketed by category instead of one fetch per
  folder. An asset lands in every category it is tagged with; an asset covered
  by `model_type:` tags is grouped by those alone, so a leftover bare-tag twin
  cannot cross-list it. Which folders show is decided by `/experiment/models`.
  Models with no category are dropped with a warning, not hidden silently.
  The walk (`walkAssetPages`) stops at a fixed batch backstop and returns the
  truncated listing with a warning, so buckets are complete only below it.
- **Private-only walk**: the walk excludes public assets, matching the legacy
  per-folder listing it replaced; the local sidebar never showed
  public/community assets.
- **Cache keyed by flag mode**: `supports_model_type_tags` arrives
  asynchronously over the websocket handshake and can flip on reconnect. The
  cached buckets record the mode they were built under and are discarded
  (with any in-flight walk, via a request-id bump in
  `invalidateModelBuckets`) when it differs.
- **`loader_path` contract**: on `model_type` backends a null `loader_path`
  marks an unloadable asset and must not mint a widget value; `name` is
  deprecated for path semantics. Older backends fall back to the filename
  metadata, never `name`, which is a content hash on cloud. Loader values are
  validated against `assetFilenameSchema` because they flow into
  `viewMetadata` URLs and widget values, independent of backend validation.
- **`compareLoaderPaths`**: subdirectories sort before files at every level
  because the API returns storage order, which interleaves folders and files
  in the tree.
- **`getAllAssetsByTag`**: keyset cursors are used instead of offsets because
  they are stable under concurrent inserts and deletes.
- **`seedModelAssets`**: fire-and-forget. The scan's fast phase writes the
  tags the sidebar needs and announces itself with
  `assets.seed.fast_complete`; a 409 means a scan is already running and will
  emit the same event.
- **`isWidgetAssetPickerEnabled`**: widget pickers are cloud-only and off for
  a booted deployment because `MODEL_NODE_MAPPINGS` is maintained for cloud
  tagging. It is not the asset-API gate (`flags.assetsEnabled`).
  `assetsStore`'s model cache runs on every distribution and relies on this
  gate at the consumers.
- **`AssetBrowserModal` title**: a node-typed picker titles from the node's
  category, not the first asset, whose first `model_type` may be a sibling
  category sharing a root.
- **`ModelInfoPanel` model type**: retagging only rewrites tags; core is
  filesystem-backed and does not move the file, so the type is editable on
  cloud only. When the asset is also immutable, the immutability reason is
  shown because it is the more specific one.

## Consequences

Sidebar loads cost one walk, stale-mode caches cannot hide models, and
unloadable or traversal-shaped paths never reach widgets. Multi-root
categories still report root 0 (tracked separately).
