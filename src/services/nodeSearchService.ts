import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useNodeFrequencyStore } from '@/stores/nodeFrequencyStore'
import type { OptionFilterWithValue, RankWeights } from '@/utils/rankedSearch'
import { OptionFilter, RankedSearch } from '@/utils/rankedSearch'

type SearchableNode = Pick<
  ComfyNodeDefImpl,
  'name' | 'display_name' | 'search_aliases'
>

/** Ranks nodes for a query by match quality, breaking ties by how often each node is used. */
export function createNodeRankedSearch<T extends SearchableNode>(
  data: T[],
  frequencies: () => Record<string, number>,
  weights?: RankWeights
): RankedSearch<T> {
  return new RankedSearch(data, {
    keys: ['name', 'display_name', 'search_aliases'],
    advancedScoring: true,
    approximate: true,
    weights,
    tieBreaker: () => {
      const lookup = frequencies()
      return (node) => -(lookup[node.name] ?? 0)
    }
  })
}

export class NodeSearchService {
  public readonly nodeSearch: RankedSearch<ComfyNodeDefImpl>
  public readonly inputTypeFilter: OptionFilter<ComfyNodeDefImpl>
  public readonly outputTypeFilter: OptionFilter<ComfyNodeDefImpl>
  public readonly nodeCategoryFilter: OptionFilter<ComfyNodeDefImpl>
  public readonly nodeSourceFilter: OptionFilter<ComfyNodeDefImpl>

  constructor(data: ComfyNodeDefImpl[]) {
    this.nodeSearch = createNodeRankedSearch(
      data,
      () => useNodeFrequencyStore().nodeFrequencyLookup
    )

    this.inputTypeFilter = new OptionFilter<ComfyNodeDefImpl>(data, {
      id: 'input',
      name: 'Input Type',
      invokeSequence: 'i',
      getItemOptions: (node) => node.inputTypes
    })

    this.outputTypeFilter = new OptionFilter<ComfyNodeDefImpl>(data, {
      id: 'output',
      name: 'Output Type',
      invokeSequence: 'o',
      getItemOptions: (node) => node.outputTypes
    })

    this.nodeCategoryFilter = new OptionFilter<ComfyNodeDefImpl>(data, {
      id: 'category',
      name: 'Category',
      invokeSequence: 'c',
      getItemOptions: (node) => [node.category]
    })

    this.nodeSourceFilter = new OptionFilter<ComfyNodeDefImpl>(data, {
      id: 'source',
      name: 'Source',
      invokeSequence: 's',
      getItemOptions: (node) => [node.nodeSource.displayText]
    })
  }

  public searchNode(
    query: string,
    filters: OptionFilterWithValue<ComfyNodeDefImpl>[] = [],
    options?: { limit?: number },
    extraOptions: {
      matchWildcards?: boolean
    } = {}
  ): ComfyNodeDefImpl[] {
    const { matchWildcards = true } = extraOptions
    const wildcard = matchWildcards ? '*' : undefined
    const matchedNodes = this.nodeSearch.search(
      query,
      filters.length ? undefined : options?.limit
    )

    const results = matchedNodes.filter((node) => {
      return filters.every((filterAndValue) => {
        const { filterDef, value } = filterAndValue
        return filterDef.matches(node, value)
      })
    })
    if (matchWildcards) {
      const alreadyValid = new Set(results.map((result) => result.name))
      results.push(
        ...matchedNodes
          .filter((node) => !alreadyValid.has(node.name))
          .filter((node) => {
            return filters.every((filterAndValue) => {
              const { filterDef, value } = filterAndValue
              return filterDef.matches(node, value, { wildcard })
            })
          })
      )
    }

    return options?.limit ? results.slice(0, options.limit) : results
  }

  get nodeFilters(): OptionFilter<ComfyNodeDefImpl>[] {
    return [
      this.inputTypeFilter,
      this.outputTypeFilter,
      this.nodeCategoryFilter,
      this.nodeSourceFilter
    ]
  }
}
