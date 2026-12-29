# Search ranking

Matches a query against items and orders the results. `termSearch.ts` decides which items match each term of a query, literally, with a typo, or approximately. `rankedSearch.ts` orders the matches by match quality, and `nodeRankedSearch.ts` applies that to node definitions, breaking ties by how often each node is used.

## Tuning node search ranking

Node search sorts matches by how each term matched (literal, then typo, then approximate), then by how many terms matched only loosely, then by tier (exact, prefix, word, substring, all words, all word starts, all substrings), then by how often each node is used. `defaultRankWeights` in `rankedSearch.ts` sets each tier and the penalty for deprecated nodes, so weights reorder results only within one match kind: no weight moves an approximate match above a literal one. `wordStarts` and `substrings` share a default weight, so those two tiers rank alike until one is tuned.

`__fixtures__/nodeSearchRankingCases.json` maps each query to the node that should come first, checked against the pinned core nodes and frequencies in `coreNodeSearchRanking.json`. When someone reports a bad result:

1. Add `"query": "NodeClassName"` to the cases. The node must be a key of `nodes` in `coreNodeSearchRanking.json`; any other name reports as not shown.
2. Run `pnpm search-ranking:tune`. It lists the failing cases with where the preferred node landed and what came first, then every change of one weight to a whole number from 0 to 8 that fixes or breaks a case. Tier weights stay below 9, the tier of a field the query does not match. It does not try fractions, so a case with no fix listed may still have one; check a fraction with `--weights`.
3. To see why a case ranks as it does, run `NODE_SEARCH_RANKING_DEBUG=1 pnpm test:unit src/platform/searchRanking/nodeRankingCases.test.ts`. It prints every case's top five results with their score, the match and tier behind it, and how often the node is used. `pnpm search-ranking:tune --explain` prints the same, under any `--weights`.
4. Try a combination with `pnpm search-ranking:tune --weights '{"wordStarts":4.5}'`, which also reports what it fixes and breaks against the current weights.
5. Copy weights that pass every case into `defaultRankWeights`. `src/platform/searchRanking/nodeRankingCases.test.ts` fails on any case that does not list its node first.
