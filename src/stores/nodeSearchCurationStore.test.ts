import axios from 'axios'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import { useNodeSearchCurationStore } from '@/stores/nodeSearchCurationStore'

describe('useNodeSearchCurationStore', () => {
  it('loads the shipped curation file', async () => {
    const curation: unknown = JSON.parse(
      readFileSync(resolve('public/assets/node-search-curation.json'), 'utf8')
    )
    vi.spyOn(axios, 'get').mockResolvedValue({ data: curation })
    const store = useNodeSearchCurationStore()

    await store.loadNodeSearchCuration()

    expect(store.isLoaded).toBe(true)
    expect(store.getTierShift('OpenAIGPTImageNodeV2')).toBe(2)
    expect(store.getTierShift('OpenAIGPTImageNodeV3')).toBe(0)
  })

  it('loads the curation file on first use', async () => {
    const get = vi.spyOn(axios, 'get').mockResolvedValue({
      data: { nodes: { A: { tierShift: 1 } } }
    })
    const store = useNodeSearchCurationStore()

    expect(store.getTierShift('A')).toBe(0)
    await vi.waitFor(() => expect(store.isLoaded).toBe(true))

    expect(store.getTierShift('A')).toBe(1)
    store.getPinnedNodeNames('a')
    expect(get).toHaveBeenCalledOnce()
  })

  it('returns no tier shift for prototype keys', () => {
    const store = useNodeSearchCurationStore()
    store.setCuration({ nodes: {} })

    expect(store.getTierShift('constructor')).toBe(0)
  })

  it('rejects tier shifts outside the allowed range', () => {
    const store = useNodeSearchCurationStore()

    expect(() =>
      store.setCuration({ nodes: { A: { tierShift: 10 } } })
    ).toThrow()
    expect(() =>
      store.setCuration({ nodes: { A: { tierShift: 1.5 } } })
    ).toThrow()
  })

  it('keeps the previous curation when loading fails', async () => {
    vi.spyOn(axios, 'get').mockResolvedValue({
      data: { nodes: { A: { tierShift: 99 } } }
    })
    const store = useNodeSearchCurationStore()

    await store.loadNodeSearchCuration()

    expect(store.isLoaded).toBe(false)
    expect(store.getTierShift('A')).toBe(0)
    expect(console.error).toHaveBeenCalled()
  })

  it('matches pins on normalized queries', () => {
    const store = useNodeSearchCurationStore()
    store.setCuration({
      pins: [
        { query: 'GPT image', nodes: ['B', 'A'] },
        { query: 'other', nodes: ['C'] }
      ]
    })

    expect(store.getPinnedNodeNames('  gpt   IMAGE ')).toEqual(['B', 'A'])
    expect(store.getPinnedNodeNames('gpt')).toEqual([])
    expect(store.getPinnedNodeNames('')).toEqual([])
  })
})
