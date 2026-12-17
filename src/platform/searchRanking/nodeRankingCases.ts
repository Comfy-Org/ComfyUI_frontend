import { createNodeRankedSearch } from '@/platform/searchRanking/nodeRankedSearch'
import type {
  RankedResult,
  RankWeights
} from '@/platform/searchRanking/rankedSearch'

import coreNodes from './__fixtures__/coreNodeSearchRanking.json' with { type: 'json' }
import rankingCases from './__fixtures__/nodeSearchRankingCases.json' with { type: 'json' }

const shownResults = 64

const nodes = Object.entries(coreNodes.nodes).map(([name, display_name]) => ({
  name,
  display_name
}))

interface RankingCaseResult {
  query: string
  first: string
  rank: number | undefined
  top: string | undefined
}

/** Searches the pinned core nodes as the node search box does, returning the results it shows. */
export function searchCoreNodes(weights?: RankWeights) {
  const search = createNodeRankedSearch(
    nodes,
    () => coreNodes.frequencies,
    weights
  )
  return (query: string) =>
    search.search(query, shownResults).slice(0, shownResults)
}

/** Ranks every case in `nodeSearchRankingCases.json`, giving the 1-based position of its preferred node, or `undefined` when the search does not show it. */
export function rankCoreNodeCases(weights?: RankWeights): RankingCaseResult[] {
  const search = searchCoreNodes(weights)
  return rankingCases.map(({ query, first }) => {
    const names = search(query).map(({ name }) => name)
    const index = names.indexOf(first)
    return {
      query,
      first,
      rank: index === -1 ? undefined : index + 1,
      top: names[0]
    }
  })
}

const explainedResults = 5

function describeResult(
  {
    item,
    match,
    looseTerms,
    reason,
    field,
    deprecated,
    tieBreak,
    score
  }: RankedResult<{ name: string }>,
  index: number
): string {
  const reasons = [
    `${match} match`,
    looseTerms ? `${looseTerms} loose terms` : undefined,
    reason === 'unmatched' ? 'no tier' : `${reason} on "${field}"`,
    deprecated ? 'deprecated' : undefined,
    `used ${-(tieBreak ?? 0)}`
  ].filter(Boolean)
  const rounded = score.map((value) => Math.round(value * 1000) / 1000)
  return `  ${index + 1}. ${item.name}: ${reasons.join(', ')}; score [${rounded.join(', ')}]`
}

/** Explains the top results of every ranking case: each one's score, compared value by value, and the match, tier and usage behind it. */
export function explainCoreNodeCases(weights?: RankWeights): string {
  const search = createNodeRankedSearch(
    nodes,
    () => coreNodes.frequencies,
    weights
  )
  const legend =
    'Scores compare value by value, lower first: match, loose terms, tier, negated uses, position, length, length difference.'
  const cases = rankCoreNodeCases(weights).map(({ query, first, rank }) =>
    [
      `"${query}" wants ${first}: ${rank === undefined ? 'not shown' : `rank ${rank}`}`,
      ...search
        .explain(query, shownResults)
        .slice(0, explainedResults)
        .map(describeResult)
    ].join('\n')
  )
  return [legend, ...cases].join('\n\n')
}
