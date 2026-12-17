import { createNodeRankedSearch } from '@/services/nodeSearchService'
import type { RankWeights } from '@/utils/rankedSearch'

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
