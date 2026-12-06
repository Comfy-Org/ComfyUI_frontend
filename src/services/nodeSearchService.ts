import type { FuseSearchOptions } from 'fuse.js'

import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useNodeSearchCurationStore } from '@/stores/nodeSearchCurationStore'
import type { FuseFilterWithValue } from '@/utils/fuseUtil'
import { FuseFilter, FuseSearch } from '@/utils/fuseUtil'

export class NodeSearchService {
  public readonly nodeFuseSearch: FuseSearch<ComfyNodeDefImpl>
  public readonly inputTypeFilter: FuseFilter<ComfyNodeDefImpl>
  public readonly outputTypeFilter: FuseFilter<ComfyNodeDefImpl>
  public readonly nodeCategoryFilter: FuseFilter<ComfyNodeDefImpl>
  public readonly nodeSourceFilter: FuseFilter<ComfyNodeDefImpl>

  constructor(data: ComfyNodeDefImpl[]) {
    this.nodeFuseSearch = new FuseSearch(data, {
      fuseOptions: {
        keys: ['name', 'display_name', 'search_aliases'],
        includeScore: true,
        threshold: 0.3,
        shouldSort: false,
        useExtendedSearch: true
      },
      createIndex: true,
      advancedScoring: true
    })

    const fuseOptions = {
      includeScore: true,
      threshold: 0.3,
      shouldSort: true
    }

    this.inputTypeFilter = new FuseFilter<ComfyNodeDefImpl>(data, {
      id: 'input',
      name: 'Input Type',
      invokeSequence: 'i',
      getItemOptions: (node) => node.inputTypes,
      fuseOptions
    })

    this.outputTypeFilter = new FuseFilter<ComfyNodeDefImpl>(data, {
      id: 'output',
      name: 'Output Type',
      invokeSequence: 'o',
      getItemOptions: (node) => node.outputTypes,
      fuseOptions
    })

    this.nodeCategoryFilter = new FuseFilter<ComfyNodeDefImpl>(data, {
      id: 'category',
      name: 'Category',
      invokeSequence: 'c',
      getItemOptions: (node) => [node.category],
      fuseOptions
    })

    this.nodeSourceFilter = new FuseFilter<ComfyNodeDefImpl>(data, {
      id: 'source',
      name: 'Source',
      invokeSequence: 's',
      getItemOptions: (node) => [node.nodeSource.displayText],
      fuseOptions
    })
  }

  public searchNode(
    query: string,
    filters: FuseFilterWithValue<ComfyNodeDefImpl>[] = [],
    options?: FuseSearchOptions,
    extraOptions: {
      matchWildcards?: boolean
    } = {}
  ): ComfyNodeDefImpl[] {
    const { matchWildcards = true } = extraOptions
    const wildcard = matchWildcards ? '*' : undefined
    const matchedNodes = this.applyPins(
      query,
      this.nodeFuseSearch.search(query)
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

  private applyPins(
    query: string,
    matchedNodes: ComfyNodeDefImpl[]
  ): ComfyNodeDefImpl[] {
    const pinnedNames = new Set(
      useNodeSearchCurationStore().getPinnedNodeNames(query)
    )
    if (pinnedNames.size === 0) return matchedNodes

    const pinned = [...pinnedNames].flatMap((name) => {
      const node = this.nodeFuseSearch.data.find((n) => n.name === name)
      return node ? [node] : []
    })
    return [
      ...pinned,
      ...matchedNodes.filter((node) => !pinnedNames.has(node.name))
    ]
  }

  get nodeFilters(): FuseFilter<ComfyNodeDefImpl>[] {
    return [
      this.inputTypeFilter,
      this.outputTypeFilter,
      this.nodeCategoryFilter,
      this.nodeSourceFilter
    ]
  }
}
