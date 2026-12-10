import type { NodeReplacementResponse } from './types'
import { PACK_SWAP_KINDS } from './types'

import { api } from '@/scripts/api'

export async function fetchNodeReplacements(): Promise<NodeReplacementResponse> {
  const response = await api.fetchApi(
    `/node_replacements?kinds=${PACK_SWAP_KINDS.join(',')}`
  )
  if (!response.ok) {
    throw new Error(
      `Failed to fetch node replacements: ${response.status} ${response.statusText}`
    )
  }
  return response.json()
}
