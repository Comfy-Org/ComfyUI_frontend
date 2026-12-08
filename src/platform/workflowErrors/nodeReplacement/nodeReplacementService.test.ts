import { describe, expect, it, vi } from 'vitest'

import { api } from '@/scripts/api'

import { fetchNodeReplacements } from './nodeReplacementService'

vi.mock(import('@/scripts/api'))

describe('fetchNodeReplacements', () => {
  it('asks the server for the installed-node swap kinds too', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(Response.json({}))

    await fetchNodeReplacements()

    expect(api.fetchApi).toHaveBeenCalledWith(
      '/node_replacements?kinds=compatibility,restore'
    )
  })
})
