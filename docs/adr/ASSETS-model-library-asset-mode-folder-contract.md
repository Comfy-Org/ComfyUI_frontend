# ADR-ASSETS-model-library-asset-mode-folder-contract: Model Library Asset Mode Folder Contract

Date: 2026-12-05

## Status

Accepted

## Context

The model library sidebar's asset mode depends on backend capabilities and
folder registration. The contract was recorded as comments in
`modelLibraryAssetMode.spec.ts` and moved here when the repository adopted a
no-comments policy.

## Decision

- Folders render in backend registration order, not alphabetically.
- A folder registered with an empty extension allowlist is treated as the
  default model-extension list, hiding non-model files.
- An absent `supports_model_type_tags` capability defaults to legacy bare-tag
  bucketing. Flipping that default would drop bare-tagged assets.
- A backend can report `supports_model_type_tags` before its `loader_path`
  writer has run; the walk then skips every asset and
  the tree empties. A spec pins the frontend's behaviour in that window with a
  pre-cutover fixture; it does not check a real backend's writer ordering.

## Consequences

Backends must write `loader_path` before advertising model-type tags. The
frontend keeps bare-tag bucketing as the default until the capability is
universally present.
