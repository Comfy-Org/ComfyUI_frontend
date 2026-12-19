import type { RankWeights } from '@/platform/searchRanking/rankedSearch'
import { RankedSearch } from '@/platform/searchRanking/rankedSearch'

interface SearchableNode {
  name: string
  display_name: string
  search_aliases?: string[]
}

/** Ranks nodes for a query by match quality, breaking ties by how often each node is used. */
export function createNodeRankedSearch<T extends SearchableNode>(
  data: T[],
  frequencies: () => Record<string, number>,
  weights?: RankWeights,
): RankedSearch<T> {
  return new RankedSearch(data, {
    keys: ['name', 'display_name', 'search_aliases'],
    advancedScoring: true,
    approximate: true,
    weights,
    tieBreaker: () => {
      const lookup = frequencies()
      return (node) => -(lookup[node.name] ?? 0)
    },
  })
}
