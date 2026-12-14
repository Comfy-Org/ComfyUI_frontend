import type { FuseSearchOptions } from 'fuse.js'

import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useNodeSearchCurationStore } from '@/stores/nodeSearchCurationStore'
import type { FuseFilterWithValue } from '@/utils/fuseUtil'
import { FuseFilter, FuseSearch } from '@/utils/fuseUtil'

function leadWithPins(
  pinnedNames: string[],
  nodes: ComfyNodeDefImpl[]
): ComfyNodeDefImpl[] {
  if (pinnedNames.length === 0) return nodes
  const pinned = new Set(pinnedNames)
  const byName = new Map(nodes.map((node) => [node.name, node]))
  const leading = [...pinned].flatMap((name) => {
    const node = byName.get(name)
    return node ? [node] : []
  })
  return [...leading, ...nodes.filter((node) => !pinned.has(node.name))]
}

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
    const pinnedNames = useNodeSearchCurationStore().getPinnedNodeNames(query)
    const matchedNodes = this.admitPins(
      pinnedNames,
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

    const ordered = leadWithPins(pinnedNames, results)
    return options?.limit ? ordered.slice(0, options.limit) : ordered
  }

  private admitPins(
    pinnedNames: string[],
    matchedNodes: ComfyNodeDefImpl[]
  ): ComfyNodeDefImpl[] {
    if (pinnedNames.length === 0) return matchedNodes
    const matchedNames = new Set(matchedNodes.map((node) => node.name))
    const unmatchedPins = this.nodeFuseSearch.data.filter(
      (node) => pinnedNames.includes(node.name) && !matchedNames.has(node.name)
    )
    return [...matchedNodes, ...unmatchedPins]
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
