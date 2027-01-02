import axios from 'axios'
import { describe, expect, it, vi } from 'vitest'

import { useNodeFrequencyStore } from '@/stores/nodeFrequencyStore'

import nodeFrequencies from '../../public/assets/sorted-custom-node-map.json' with { type: 'json' }

describe('useNodeFrequencyStore', () => {
  it('loads independent rankings for both Save Image node definitions', async () => {
    vi.spyOn(axios, 'get').mockResolvedValue({ data: nodeFrequencies })
    const store = useNodeFrequencyStore()

    await store.loadNodeFrequencies()

    expect(store.getNodeFrequencyByName('SaveImage')).toBe(1762)
    expect(store.getNodeFrequencyByName('SaveImageAdvanced')).toBe(4300)
  })

  it('weights OpenAI GPT Image 2.6 above the legacy OpenAI GPT Image node', async () => {
    vi.spyOn(axios, 'get').mockResolvedValue({ data: nodeFrequencies })
    const store = useNodeFrequencyStore()

    await store.loadNodeFrequencies()

    expect(
      store.getNodeFrequencyByName('OpenAIGPTImageNodeV3'),
    ).toBeGreaterThan(store.getNodeFrequencyByName('OpenAIGPTImageNodeV2'))
  })
})
