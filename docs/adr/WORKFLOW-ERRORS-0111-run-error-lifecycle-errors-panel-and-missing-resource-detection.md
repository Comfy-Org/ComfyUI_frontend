# ADR-WORKFLOW-ERRORS-0111: Run error lifecycle, errors panel and missing resource detection

Date: 2026-12-05

## Status

Accepted

## Context

Execution errors and missing model and media candidates are recorded, scoped,
surfaced and cleared by `executionErrorStore`, `useErrorClearingHooks` and
`useNodeErrorFlagSync`. Missing models and media are detected by scanning the
graph, verified asynchronously, and offered for download through browser,
Electron and Desktop 2 hosts; the graph can change while verification runs.
The errors tab shows every error group, reacts to the canvas selection and
offers a severity filter and search. These decisions were recovered from code
comments in the comment purge.

ADR-ERROR-CATALOG-0078 owns how an error resolves to a catalog id and copy.
ADR-GRAPH-LOAD-0057 owns cancellation of scans started by a graph load;
the staleness rule below covers the realtime add and un-bypass paths.

## Decision

### Run and missing-resource error lifecycle

- Run errors belong to the workflow that produced them, keyed by path and root
  graph id, and follow it back into view. `setActiveGraph(null)` detaches; the
  overlay is dismissed on every move. Missing-resource state describes the
  loaded graph, not the run, so `clearRunErrors` leaves it.
- Error-clearing hooks are installed per node, decoupled from the Vue render
  lifecycle, so auto-clearing works in legacy canvas mode.
- Subgraph container errors are removed by prefix `${execId}:`; the trailing
  colon prevents `70` matching `705`. Removal derives the full execution id
  from the graph the hook is installed on. `node:before-removed` is used
  because it covers `graph.clear()`.
- `reconcileNodeErrorFlags` sets each flag once to avoid true→false→true
  transitions. Legacy nodes suppress missing-resource flags when the Errors
  tab is hidden because they lack per-widget highlighting; missing-node
  placeholders stay flagged regardless.
- In candidate maps `undefined` means no verdict yet; `null` or `[]` is a
  verified empty result. Absorbed validation errors retire by content when
  their candidate leaves, and missing-node retirement also reruns after a load
  settles.
- Recorded bounds win only for interior lifted targets; the base target uses
  the caller's live widget bounds.

### Separate stores

`missingModelStore` and `missingMediaStore` hold their own state, separate
from `executionErrorStore`, which composes them for aggregate flags. Model
interaction state lives in the store so download progress survives component
remounts and tab switches.

### Verification and scope

- Cloud scans return `isMissing: undefined` for asset-supported widgets until
  async verification resolves (OSS only for generated output media). Realtime
  add and un-bypass paths must verify pending candidates rather than drop
  them. Late results are accepted only if the node still exists in the current
  root graph and is active.
- `missingModelPipeline` drops candidates in muted or bypassed scopes before
  verification; promoted host candidates are checked through
  `sourceExecutionId`. This is deliberately one-way: a candidate dropped here
  is not resurrected if the user un-bypasses mid-verification, because the
  realtime mode-change path rescans. Candidates are re-checked at surface
  time, because the user may have bypassed a container or changed the
  selection while verification ran.
- Scanners check only each node's own mode. `isAncestorPathActive` is applied
  afterwards so a muted or bypassed subgraph suppresses its interior entries
  without every scanner carrying ancestor state.
- In `missingResourceAbsorption`, promoted-source matching runs before the
  host-identity gate, because an unlifted interior error never carries the
  host id. Value equality is not enough when the error names an input, so a
  same-valued sibling widget's blocking error stays red.

### Scan matching and labels

- The realtime single-node scan (`missingModelScan`) copies url, hash and
  directory from the node's `properties.models`, or download buttons
  disappear after a bypass cycle. A match requires the directory to agree when
  the candidate has one, because one node can reference two models with the
  same name in different folders.
- The scanning extension set is broad; the download set is a deliberately
  narrower subset that excludes formats such as `.bin`, `.onnx` and `.gguf`.
- Missing media labels use the leaf node's type, matching missing models,
  because a subgraph node's own type is a UUID.

### Downloads (`missingModelDownload`, `useMissingModelDownload`)

- The access page is tried through the desktop bridge first whenever one
  exists: `isRemote()` describes the backend, not the user, and the Electron
  anchor fallback opens the system browser, where the provider cookies are
  not. `openModelAccessPage` still falls back to that anchor when the bridge
  returns false or throws.
- Only the Electron path resolves a `savePath`; Desktop 2 takes the logical
  directory and the browser opens the URL.
- Metadata HEAD requests are uncredentialed so re-checks cannot clear gating.
- A caller with an abort signal gets its own request instead of joining a
  shared one it cannot cancel.
- On a developer-platform deployment the node catalog comes from the
  deployment's Release, so its loader options count as present
  (`releaseModelOptions`). The boot listing is awaited only up to a backstop,
  because its sign-in step can hang before the request timeout starts.

### Errors panel: selection is emphasis, not a filter

The tab always shows all groups. A selection expands the groups that contain
the selected nodes' errors, collapses the rest and highlights matching rows;
when the emphasis ends, all groups re-expand. Selection-scoped groups report
`blockedLastRun` as `false`, because absorption is a graph-wide fact that
cannot be computed per selection.

### Errors panel: severity filter and status line

- Severity totals are workflow-wide, not search-scoped, so a search that
  empties one severity does not disable an engaged filter.
- The filter releases itself only when a hidden severity gains a member, when
  the active severity has no members left, or when a changed selection
  emphasises groups of the hidden severity. It never auto-selects, and an
  unchanged selection does not release it.
- The empty-state block keeps the chips mounted so they remain the release
  control.
- The context strip is a status line, never search-filtered: under selection
  emphasis it shows the selected node count and their error count
  (`selectedNodeCount`, `selectionErrorCount`), and otherwise workflow-wide
  numbers.

### Errors panel: copy and styling

Summary messages have a count-only `none` key so node-less errors never read
as "0 nodes". The transition class is always present so emphasis animates
both ways. In `MissingMediaCard`, emphasis sits on an inner element because
the list item is a `TransitionGroup` child and the emphasis transition
property would override the list transitions.

## Consequences

- Errors stay attached to the right workflow and node through background
  runs, subgraphs and async verification. New scan paths must honour the
  pending/verified distinction and the staleness check.
- Verification may briefly miss errors after an un-bypass; the realtime scan
  covers them.
- Download eligibility is stricter than detection.
- Selecting nodes never hides errors, and filter state survives searching.
