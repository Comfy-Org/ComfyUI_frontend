# ADR-ASSETS-OUTPUTS-output-asset-identity-and-file-urls: Output Asset Identity, Drag Payload and File URLs

Date: 2026-12-05

## Status

Accepted

## Context

Job outputs reach the frontend from two id spaces: the history API, keyed by
job and `(nodeId, subfolder, filename)`, and the assets API, keyed by asset
id. Cards may be grouped per job. These records were moved out of code
comments when the repository adopted a no-comments policy.

## Decision

- **`mapOutputsToAssetItems`**: an item takes the output's `assetId` when it
  has one; otherwise its id is the job id followed by the composite
  `[nodeId, subfolder, filename]` key. Records sharing that key are dropped
  after the first either way. Colliding ids make Vue's keyed `v-for` in
  `VirtualGrid` reuse one DOM node and visibly duplicate the asset on scroll.
  The key deliberately ignores `type`, `mediaType`, `format` and `frame_rate`
  because they are not part of `AssetItem.id`. Callers that reverse the input
  (`resolveOutputAssetItems`) therefore keep the last record in API order.
- **`overlayJobAsset`**: a resolved job asset replaces the placeholder id and
  fills size, mime and preview, but never rewrites `user_metadata.nodeId`.
  `useOutputStacks` rebuilds `getOutputKey({ nodeId, subfolder, filename })`
  from that pair; adopting the endpoint's hash-correlated `node_id` would name
  an output that does not exist. The endpoint `node_id` only disambiguates.
- **`enrichWithJobAssets`**: outputs pair with `GET /api/jobs/{id}/assets` by
  filename. Duplicates fall back to `(filename, node_id)`, with node ids
  stringified because outputs carry `string | number` and the endpoint sends
  strings. Anything still ambiguous stays unresolved: the endpoint has no
  subfolder and no ordering guarantee, and a wrong pairing would show one
  file's preview under another's identity. An empty response degrades to the
  unresolved items so a backend without the endpoint still works.
- **`startAssetDrag` / `assetDragUtil`**: every surface that drags an asset
  writes the same two flavours. The agent composer accepts a drop by checking
  only for `MIME_ASSET_INFO` in `dataTransfer.types`; the canvas loads
  `text/uri-list`. A view that starts a drag without them silently produces an
  unattachable row. Ctrl/Meta cancel the drag because those modifiers belong
  to panel selection.
- **`findOutputAsset`**: on every deployment, lookup tries an exact hash
  match first, because cloud output filenames are content hashes, and falls
  back to `name_contains` with an exact name match when no hash matches.
- **`getAssetFileUrl`**: with the assets API the file is served by id, so a
  thumbnail preview is never mistaken for the file; history items use their
  `preview_url`, which already is the file. `disposition: 'inline'` is
  requested for media elements because the default `attachment` makes
  browsers download instead of play.
- **`getAssetInlineMediaUrl`**: media `src` sends cookies but no headers. A
  cookie-authenticated `/assets/:id/content` request only looks in the
  session's default workspace and 404s for other workspaces, while `/view`
  searches all of the user's workspaces, so hashed assets load via
  `/view?filename=<hash>`.
- **`resolveMediaSrc`**: root-relative media URLs go through `api.apiURL`,
  and with a web-session workspace absolute same-origin media URLs, signed
  ones included, get `workspace_id` from `scopeMediaRoute`, so the request
  names the workspace, unless the URL already carries a `workspace_id`, which
  is kept as is; other-origin URLs (including externally signed ones),
  `blob:`, `data:` and protocol-relative URLs pass through untouched.
- **`getTotalAssetOutputCount`**: an expanded stack can select a job parent
  and its children together. Outputs are grouped by job and each job counts
  the larger of the parent's `outputCount` and the distinct children selected,
  so a job is never counted twice.

## Consequences

Asset ids stay unique per grid, enrichment never mislabels a file, and every
drag source is attachable to the agent composer. Changing any id scheme,
pairing key or URL route needs these invariants re-checked, including the
tests in `outputAssetResolver.test.ts` and `AssetsSidebarListView.test.ts`.
