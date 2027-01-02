# ADR-TEMPLATES-SEARCH-template-search-tokenizing-and-ranking: Template search tokenizing and ranking

Date: 2026-12-05

## Status

Accepted

## Context

Template search (`templateSearch.ts`, `templateRanking.ts`) runs MiniSearch over the template catalog and orders hits by relevance, curation and usage. The constants were tuned and constrained by the library. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Index and query options

MiniSearch serialises the index but not the search options, so the tokenizer and field list are module constants used at index and query time. Usage and `searchRank` are stored on hits to avoid a second lookup. Localized strings are indexed so a match explains a visible result. Templates are deduplicated by name before indexing: custom-node templates are named by file and can collide, and a duplicate id makes MiniSearch throw, leaving search showing everything.

### Tokenizing

CJK detection is by script extension so spaced scripts such as Korean use the word tokenizer. Unspaced CJK runs emit unigrams and bigrams so any substring matches, and pure-CJK runs emit no whole-word token. Fuzziness is off for terms of three characters or fewer and for terms with digits, and 20% otherwise, so `upscale` cannot match `scale`. Description is boosted below default so an incidental prose mention weighs less than a title or model match; term rarity, field length and curated `searchRank` can still put it higher.

### Ranking

Usage reorders hits only within 5% of the top score (tuned empirically). Curation weight is 0.3, about six tiebreak bands: enough to lift a near-equal match, never a weak one. Scores are bucketed so ordering is a stable total order; a pairwise relative-band compare is intransitive. `log1p` dampens heavy-tailed usage.

### Curation (`searchRankBoost`)

The authored range saturates at 1000 (workflow_templates SPEC). Ranks within ±5 are neutral because most of the catalog ships `searchRank: 0` meaning "not curated", and the dead zone spans the retired 1–10 scale's demote band so no legacy value flips to a promotion.

## Consequences

Changing a constant shifts every ranking; re-check `templateSearch.test.ts` and docs/TEMPLATE_RANKING.md.
