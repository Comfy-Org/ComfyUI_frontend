import type { FuseSearchOptions } from 'fuse.js'

import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import type { FuseFilterWithValue } from '@/utils/fuseUtil'
import { FuseFilter, FuseSearch } from '@/utils/fuseUtil'

type SupersedableNode = { name: string; superseded_by?: string }

function findReplacementRoot<T extends SupersedableNode>(
  node: T,
  byName: Map<string, T>
): T | undefined {
  const visited = new Set([node.name])
  let current = node
  for (;;) {
    const replacementName = current.superseded_by
    const replacement = replacementName
      ? byName.get(replacementName)
      : undefined
    if (!replacement) return current === node ? undefined : current
    if (visited.has(replacement.name)) return undefined
    visited.add(replacement.name)
    current = replacement
  }
}

export function placeSupersededBelowReplacements<T extends SupersedableNode>(
  nodes: T[]
): T[] {
  const byName = new Map(nodes.map((node) => [node.name, node]))
  const dependents = new Map<string, T[]>()
  const attached = new Set<string>()

  for (const node of nodes) {
    if (!node.superseded_by || !findReplacementRoot(node, byName)) continue
    attached.add(node.name)
    dependents.set(node.superseded_by, [
      ...(dependents.get(node.superseded_by) ?? []),
      node
    ])
  }

  const result: T[] = []
  const emit = (node: T) => {
    result.push(node)
    dependents.get(node.name)?.forEach(emit)
  }
  for (const node of nodes) {
    if (!attached.has(node.name)) emit(node)
  }
  return result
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
      include?: (node: ComfyNodeDefImpl) => boolean
    } = {}
  ): ComfyNodeDefImpl[] {
    const { matchWildcards = true, include } = extraOptions
    const wildcard = matchWildcards ? '*' : undefined
    const searched = this.nodeFuseSearch.search(query)
    const matchedNodes = include ? searched.filter(include) : searched

    const exactMatches = matchedNodes.filter((node) => {
      return filters.every((filterAndValue) => {
        const { filterDef, value } = filterAndValue
        return filterDef.matches(node, value)
      })
    })
    const wildcardMatches: ComfyNodeDefImpl[] = []
    if (matchWildcards) {
      const alreadyValid = new Set(exactMatches.map((result) => result.name))
      wildcardMatches.push(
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

    const limit = options?.limit
    const limitedExact = limit ? exactMatches.slice(0, limit) : exactMatches
    const limitedWildcard = limit
      ? wildcardMatches.slice(0, Math.max(0, limit - limitedExact.length))
      : wildcardMatches
    return [
      ...placeSupersededBelowReplacements(limitedExact),
      ...placeSupersededBelowReplacements(limitedWildcard)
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
