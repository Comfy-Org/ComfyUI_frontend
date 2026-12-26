# Model library notes

Constraints that code in the `model-library` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Folders and loading

- `modelStore` always reads folder structure from `/experiment/models`, and folders keep the backend's registration order, not alphabetical order. Asset mode hides empty folders.
- A folder registered with an empty extension allowlist, or with only the sentinel entries `folder` and `''` (which are not extensions), matches everything and takes the default model-extension list, which hides non-model files. This display filtering applies only to the asset walk.
- When loads run concurrently, `modelStore` commits only the newest. A folder refresh checks the request id, the refresh id and the folder's identity before it commits, so the library never shows stale or blanked folders.
- A finished scan always invalidates the bucket caches, but `modelStore` reloads only if something has consumed model data, and that reload is debounced. A change of source always triggers a reload.
- On Cloud there is no metadata read, no preview endpoint and no disk rescan, because model bytes live in object storage.

## Model-to-node mappings

- `MODEL_NODE_MAPPINGS` resolves keys hierarchically (`a/b/c`, then `a/b`, then `a`). An empty key means the node loads the model by itself, with no widget.
- Folders whose widget values are model ids rather than asset filenames are left out of `MODEL_NODE_MAPPINGS` on purpose. The reverse lookup keeps the first category it finds for each node type.

## Model library sidebar

- `ModelLibrarySidebarTab` derives the tree from a committed query (`activeSearchQuery`) updated by `SearchInput`'s debounced emit, so the recompute-and-mount cost runs once per typing pause.
- Result folders auto-expand once per key per query (`autoExpandedSearchKeys`): a background reload opens only newly appearing folders, and a folder the user collapsed stays collapsed.
- In asset mode the library loads eagerly, since it resolves from one cached walk; `Comfy.ModelLibrary.AutoLoadAll` remains the opt-in for the request-per-folder path.

## Desktop downloads

- `electronDownloadStore` listens before reading the snapshot but holds live events until the snapshot is applied, so downloads never move backwards. Listeners are isolated so one throwing subscriber cannot stop the others.

## Model listing walk

- `buildModelBuckets` and `loadModelBuckets` in `assetService` list models for the model library sidebar, the asset browser and node widgets by fetching every private `models`-tagged asset in one keyset walk and bucketing by category on the client, because one listing request per folder costs N requests per load and lets each folder's listing drift from the others. `/experiment/models` still decides which folders exist and their order.
- An asset lands in every category it is tagged with. When `model_type:` tags cover an asset, those tags alone decide its buckets, so a leftover bare-tag twin cannot list it in a second category.
- Cached buckets record the `supports_model_type_tags` mode they were built under, because the capability arrives over the websocket handshake and can flip on reconnect.
- The walk stops at a fixed batch backstop, so buckets are complete only below it; a truncated walk returns the listing with a warning.
- Models with no category are dropped with a warning instead of being hidden silently, and multi-root categories still report root 0.
- Client-side bucketing is revisited if the backend offers a server-side grouped listing.
