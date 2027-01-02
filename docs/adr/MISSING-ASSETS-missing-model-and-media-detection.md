# ADR-MISSING-ASSETS-missing-model-and-media-detection: Missing Model and Media Detection

Date: 2026-12-05

## Status

Accepted

## Context

Missing models and media are detected by scanning the graph, verified
asynchronously, and offered for download through browser, Electron and
Desktop 2 hosts. The graph can change while verification runs. These records
were moved out of code comments when the repository adopted a no-comments
policy.

## Decision

### Separate stores

`missingModelStore` and `missingMediaStore` hold their own state, separate from
`executionErrorStore`, which composes them for aggregate flags. Model
interaction state lives in the store so download progress survives component
remounts and tab switches.

### Scope filtering (`missingModelPipeline`)

Candidates in muted or bypassed scopes are dropped before verification;
promoted host candidates are checked through `sourceExecutionId`. This is
deliberately one-way: a candidate dropped here is not resurrected if the user
un-bypasses mid-verification, because the realtime mode-change path rescans.
Candidates are re-checked at surface time, because the user may have bypassed
a container or changed the selection while verification ran.

### Embedded metadata (`missingModelScan`)

The realtime single-node scan copies url, hash and directory from the node's
`properties.models`, or download buttons disappear after a bypass cycle. A
match requires the directory to agree when the candidate has one, because one
node can reference two models with the same name in different folders.

### Extensions

The scanning extension set is broad; the download set is a deliberately
narrower subset that excludes formats such as `.bin`, `.onnx` and `.gguf`.

### Labels

Missing media labels use the leaf node's type, matching missing models,
because a subgraph node's own type is a UUID.

### Downloads (`missingModelDownload`, `useMissingModelDownload`)

- The access page is tried through the desktop bridge first whenever one
  exists: `isRemote()` describes the backend, not the user, and the Electron
  anchor fallback opens the system browser where the provider cookies are not.
  `openModelAccessPage` still falls back to that anchor when the bridge
  returns false or throws.
- Only the Electron path resolves a `savePath`; Desktop 2 takes the logical
  directory and the browser opens the URL.
- Metadata HEAD requests are uncredentialed so re-checks cannot clear gating.
- A caller with an abort signal gets its own request instead of joining a
  shared one it cannot cancel.

### Release model options (`releaseModelOptions`)

On a developer-platform deployment the node catalog comes from the
deployment's Release, so its loader options count as present. The boot
listing is awaited only up to a backstop, because its sign-in step can hang
before the request timeout starts.

## Consequences

- Verification may briefly miss errors after an un-bypass; the realtime scan
  covers them.
- Download eligibility is stricter than detection.
