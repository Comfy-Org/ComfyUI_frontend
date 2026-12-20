import type { SearchNodePacksParams } from '@/types/algoliaTypes'
import type { components } from '@/types/comfyRegistryTypes'

type RegistryNodePack = components['schemas']['Node']

export type SearchMode = 'nodes' | 'packs'
export type QuerySuggestion = {
  query: string
  popularity: number
}

export interface SearchPacksResult {
  nodePacks: RegistryNodePack[]
  querySuggestions: QuerySuggestion[]
  hasMore?: boolean
  rawResultsEmpty?: boolean
}

export type SearchPacksOutcome =
  | { ok: true; result: SearchPacksResult }
  | { ok: false; cause: unknown }

export interface NodePackSearchProvider {
  searchPacks(
    query: string,
    params: SearchNodePacksParams,
  ): Promise<SearchPacksOutcome>

  clearSearchCache(): void
}
