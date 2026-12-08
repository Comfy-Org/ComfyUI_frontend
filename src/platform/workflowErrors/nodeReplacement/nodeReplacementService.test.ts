import { describe, expect, it, vi } from 'vitest'

import { api } from '@/scripts/api'

import { fetchNodeReplacements } from './nodeReplacementService'

describe('fetchNodeReplacements', () => {
  it('asks for the pack swap kinds as well', async () => {
    const fetchApi = vi
      .spyOn(api, 'fetchApi')
      .mockResolvedValue(new Response(JSON.stringify({})))

    await fetchNodeReplacements()

    expect(fetchApi).toHaveBeenCalledWith(
      '/node_replacements?kinds=compatibility,restore'
    )
  })
})
