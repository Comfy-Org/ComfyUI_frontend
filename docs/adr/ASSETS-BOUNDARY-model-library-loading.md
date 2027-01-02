# ADR-ASSETS-BOUNDARY-model-library-loading: Model Library Loading

Date: 2026-12-05

## Status

Accepted

## Context

`modelStore` and the model-to-node mappings serve the model library over the legacy listing or the asset API. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- `MODEL_NODE_MAPPINGS` resolves hierarchically (`a/b/c` → `a/b` → `a`); an empty key means the node auto-loads without a widget. Folders whose widget values are model ids, not asset filenames, are intentionally unmapped. The reverse lookup keeps the first category per node type.
- On Cloud there is no metadata read or preview endpoint because model bytes live in object storage, and no disk rescan.
- Sentinel entries (`folder`, `''`) are not extensions; a sentinel-only list means match-all, which takes the default list. Display filtering applies only to the asset walk.
- Folder structure always comes from `/experiment/models`; concurrent loads commit only the newest, and folder refreshes check request id, refresh id and folder identity before committing. Asset mode hides empty folders.
- Scan completions invalidate bucket caches always but reload only if something consumed model data, debounced; source changes trigger a reload.

## Consequences

The library never shows stale or blanked folders under concurrent refreshes.
