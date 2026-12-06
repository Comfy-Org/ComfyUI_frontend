# Workflow templates notes

Constraints that code in the `workflow-templates` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## App templates

- `isAppTemplate` trusts `TemplateInfo.isApp` (`templateTypes.ts`) from `templates/index.json`, which is derived from the workflow's own `extra.linearMode`; it never uses the `.app` filename suffix, which records how a workflow was saved and was wrong in both directions.

## Extension templates

- Extension templates are served from `/api/workflow_templates/<module>/<name>.json`.

## Search index and tokenizing

- `templateSearch.ts` keeps the tokenizer and field list as module constants used at both index and query time, because MiniSearch serialises the index but not the search options.
- The localized title and description the template card shows are indexed instead of the raw English strings, so a match explains a visible result.
- Templates are deduplicated by name before indexing, because custom-node templates are named by file and can collide, and a duplicate id makes MiniSearch throw and leaves search showing everything.
- CJK detection is by script extension so spaced scripts such as Korean use the word tokenizer; unspaced CJK runs emit unigrams and bigrams so any substring matches, and pure-CJK runs emit no whole-word token.
- Fuzziness is off for terms of three characters or fewer and for terms with digits, and 20% otherwise, so `upscale` cannot match `scale`.
- Description is boosted below default so an incidental prose mention weighs less than a title or model match; term rarity, field length and curated `searchRank` can still put it higher.

## Ranking and curation

- `rankByRelevanceThenUsage` in `templateSearch.ts` lets usage reorder hits only within one score bucket, each 5% of the top score wide (tuned empirically), dampened with `log1p` because usage is heavy-tailed.
- Curation weight is 0.3, about six tiebreak bands: enough to lift a near-equal match, never a weak one.
- Scores are bucketed so ordering is a stable total order, because a pairwise relative-band compare is intransitive.
- `searchRankBoost` saturates at 1000, the authored range in the workflow_templates SPEC.
- `searchRankBoost` treats ranks within ±5 as neutral, because most of the catalog ships `searchRank: 0` meaning "not curated" and the dead zone spans the retired 1–10 scale's demote band, so no legacy value flips to a promotion.
- Changing any search or ranking constant shifts every ranking; re-check `templateSearch.test.ts` and docs/TEMPLATE_RANKING.md.

## Model row downloads

- `useTemplateModelRowDownloads` resolves folder paths before the owner mounts, so a dispatch never waits on a lookup that could finish after the owner is gone.
- Desktop 2 prefers a fraction from byte counters and falls back to the host progress figure; the legacy path takes its fraction only from the host figure. Either way the figure is accepted only as a 0..1 fraction, because `ComfyDownloadProgress.progress` has no documented scale.
- A host result for a row whose URL has since changed is ignored, so it cannot fail the replacement row.
- A host stream's terminal event ends a retry only when that stream was seen running; attempt 1 is exempt because a transfer can finish without reporting progress. A dispatch that throws or a host refusal fails the attempt directly, without that guard, so it never stays pending.
- A joined retry reuses a running job's id, so only an ended job id is rejected.
- The legacy (Electron) progress store is created only when a dispatch lands there; Desktop 2 never reaches it.
- A resolved `false` from the desktop bridge is a refusal, the same convention as `openModelAccessPage`.

## Template input downloads

- `templateInputDownloadStore` never moves a finished download id back to pending, because a late event would re-add a record `completeGraphSync` can no longer clear and block the filename for the session.
- `GraphView` always calls `templateInputDownloadStore.completeGraphSync` after template input transfers, even when rebinding them failed, because the transfers did finish and holding them would keep the run action stuck finalizing; the rebind failure is reported separately.
- `useTemplateInputDownloadGraphSync` keeps unbound names after a failed rebind, because the next sync is the only thing that can rebind them, and keeps reruns inside the awaited block so callers continue only after every attempt settles.

## Lookups and requirements

- `resolveTemplateInputAssets` times out, because the detail view waits on it and a silent host would otherwise leave no way to Open now.
- Template model requirements narrow selected models back to entries with a URL and directory instead of widening what the module promises.

## Picker UI

- The description clamp is measured, not counted, because clipping depends on rendered width; a description change re-measures on the next tick because a clamped paragraph keeps its height and the resize observer never fires.
- The description expand control stays rendered while expanded, or there is no way back.
- The download control hands focus to its replacement only when the user acted there, because unmounting drops focus to the body.
- The progress label is formatted with `escapeParameter: false`, because escaping turns the byte-count separator into an entity.
- `coordinateNavAndSort` mirrors nav and sort: the Popular category selects Popular sort and leaving it restores the saved sort; the e2e covers the watchers the unit test cannot.
- The template dialog's search box binds a separate `searchInput`; the `searchQuery` that `useTemplateFiltering` reads changes only after the search input's debounce settles, so search and grid re-renders stay off each keystroke.
- Runs-on selections skip the scope filtering that model and use-case selections get, because `availableRunsOn` is a fixed list (`ComfyUI`, `External or Remote API`) and so always in scope.
- The clear-filters row is keyed off active filters, not the result count, so it still shows when a filter matches every template.
- The compare slider reads its own `currentTarget` rect instead of `useMouseInElement`, which listens globally for every card.

## Partner nodes education card

- `PartnerNodesEducationCard` retires a card request as soon as its workflow stops being active, so it neither shows on another workflow nor resurfaces on returning to its own.
