# ADR-WORKFLOW-TEMPLATES-template-picker-downloads-and-publishing: Template Picker, Template Downloads and Publishing

Date: 2026-12-05

## Status

Accepted

## Context

The template picker shows templates, downloads their models and inputs
through several desktop hosts, and the ComfyHub publish flow uploads
thumbnails. Host events arrive late and out of order. These records were moved
out of code comments when the repository adopted a no-comments policy.

## Decision

### `isAppTemplate`

A template is an App when `templates/index.json` says `isApp`, which is derived
from the workflow's own `extra.linearMode`. The `.app` filename suffix is not
used: it records how a workflow was saved, and it was wrong in both
directions.

### Model row downloads (`useTemplateModelRowDownloads`)

- Folder paths are resolved before the owner mounts, so a dispatch never waits
  on a lookup that could finish after the owner is gone.
- Byte counters are preferred; a host progress figure is accepted only as a
  0..1 fraction fallback, because `ComfyDownloadProgress.progress` has no
  documented scale.
- A host result for a row whose URL has since changed is ignored, so it cannot
  fail the replacement row.
- A retry ends only on a stream seen running; attempt 1 is exempt because a
  transfer can finish without reporting progress.
- A joined retry reuses a running job's id, so only an ended job id is
  rejected.
- The legacy (Electron) progress store is created only when a dispatch lands
  there; Desktop 2 never reaches it.
- A resolved `false` from the bridge is a refusal, the same convention as
  `openModelAccessPage`.

### Template input downloads

`templateInputDownloadStore` never moves a finished download id back to
pending, because a late event would re-add a record `completeGraphSync` can no
longer clear and block the filename for the session.
`useTemplateInputDownloadGraphSync` keeps unbound names after a failed rebind,
because the next sync is the only thing that can rebind them; reruns stay
inside the awaited block so callers continue only after every attempt
settles; `disposed` is read through a function because TypeScript narrowing
does not see a flip across an `await`.

### Lookups and requirements

`resolveTemplateInputAssets` times out, because the detail view waits on it
and a silent host would otherwise leave no way to Open now. Template model
requirements narrow selected models back to entries with a URL and directory
instead of widening what the module promises.

### Picker UI

- The description clamp is measured, not counted, because clipping depends on
  rendered width; a change of description re-measures on the next tick because
  a clamped paragraph keeps its height and the resize observer never fires.
  The expand control stays rendered while expanded, or there is no way back.
- The download control hands focus to its replacement only when the user acted
  there, because unmounting drops focus to the body.
- The progress label is formatted with `escapeParameter: false`, because
  escaping turns the byte-count separator into an entity.
- The clear-filters row is keyed off active filters, not the result count, so
  it still shows when a filter matches every template.
- The compare slider reads its own `currentTarget` rect instead of
  `useMouseInElement`, which listens globally for every card, and clamps to
  0–100 because subpixel rounding can push it out of range.

### ComfyHub publishing

Changing thumbnail type keeps existing URLs; they stay inert until the type
matches again. For `imageComparison`, `thumbnailUrl` is the "before" image,
because it is the backend's primary `thumbnail_url`. Workflow names are
stripped of path separators and control characters because they are later used
in file paths.

## Consequences

- Download rows tolerate late, duplicated and reordered host events.
- The Apps filter follows the workflow author's choice.
- Picker layout and focus behaviour depend on measurement, not counts.
