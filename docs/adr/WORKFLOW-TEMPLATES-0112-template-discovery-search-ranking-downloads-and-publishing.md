# ADR-WORKFLOW-TEMPLATES-0112: Template Discovery, Search Ranking, Downloads and Publishing

Date: 2026-12-05

## Status

Accepted

## Context

Template search (`templateSearch.ts`, `templateRanking.ts`) runs MiniSearch
over the template catalog and orders hits by relevance, curation and usage;
its constants were tuned and are constrained by the library. The template
picker shows templates and downloads their models and inputs through several
desktop hosts, whose events arrive late and out of order. The ComfyHub
publish flow uploads thumbnails. These decisions were recovered from code
comments in the comment purge.

## Decision

### App templates (`isAppTemplate`)

A template is an App when `templates/index.json` says `isApp`, which is
derived from the workflow's own `extra.linearMode`. The `.app` filename suffix
is not used: it records how a workflow was saved, and it was wrong in both
directions.

### Search index and query options

MiniSearch serialises the index but not the search options, so the tokenizer
and field list are module constants used at index and query time. Localized
strings are indexed so a match explains a visible result. Templates are
deduplicated by name before indexing: custom-node templates are named by file
and can collide, and a duplicate id makes MiniSearch throw, leaving search
showing everything.

### Tokenizing

CJK detection is by script extension so spaced scripts such as Korean use the
word tokenizer. Unspaced CJK runs emit unigrams and bigrams so any substring
matches, and pure-CJK runs emit no whole-word token. Fuzziness is off for
terms of three characters or fewer and for terms with digits, and 20%
otherwise, so `upscale` cannot match `scale`. Description is boosted below
default so an incidental prose mention weighs less than a title or model
match; term rarity, field length and curated `searchRank` can still put it
higher.

### Ranking

Usage reorders hits only within 5% of the top score (tuned empirically).
Curation weight is 0.3, about six tiebreak bands: enough to lift a near-equal
match, never a weak one. Scores are bucketed so ordering is a stable total
order; a pairwise relative-band compare is intransitive. `log1p` dampens
heavy-tailed usage.

### Curation (`searchRankBoost`)

The authored range saturates at 1000 (workflow_templates SPEC). Ranks within
±5 are neutral because most of the catalog ships `searchRank: 0` meaning "not
curated", and the dead zone spans the retired 1–10 scale's demote band so no
legacy value flips to a promotion.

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

- `templateInputDownloadStore` never moves a finished download id back to
  pending, because a late event would re-add a record `completeGraphSync` can
  no longer clear and block the filename for the session.
- `GraphView` always calls `templateInputDownloadStore.completeGraphSync`
  after template input transfers, even when rebinding them failed. The
  transfers did finish, and holding them would keep the run action stuck in a
  finalizing state. The rebind failure is reported separately.
- `useTemplateInputDownloadGraphSync` keeps unbound names after a failed
  rebind, because the next sync is the only thing that can rebind them. Reruns
  stay inside the awaited block so callers continue only after every attempt
  settles.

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
- The download control hands focus to its replacement only when the user
  acted there, because unmounting drops focus to the body.
- The progress label is formatted with `escapeParameter: false`, because
  escaping turns the byte-count separator into an entity.
- The clear-filters row is keyed off active filters, not the result count, so
  it still shows when a filter matches every template.
- The compare slider reads its own `currentTarget` rect instead of
  `useMouseInElement`, which listens globally for every card.

### ComfyHub publishing

Changing thumbnail type keeps existing URLs; they stay inert until the type
matches again. For `imageComparison`, `thumbnailUrl` is the "before" image,
because it is the backend's primary `thumbnail_url`. Workflow names are
stripped of path separators and control characters because they are later
used in file paths.

## Consequences

- Changing a search or ranking constant shifts every ranking; re-check
  `templateSearch.test.ts` and docs/TEMPLATE_RANKING.md.
- Download rows tolerate late, duplicated and reordered host events.
- The Apps filter follows the workflow author's choice.
- Picker layout and focus behaviour depend on measurement, not counts.
