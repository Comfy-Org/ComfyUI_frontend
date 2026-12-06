import { describe, expect, it } from 'vitest'

import { useNodeSearchCurationStore } from '@/stores/nodeSearchCurationStore'

describe('useNodeSearchCurationStore', () => {
  it('starts with the shipped curation', () => {
    const store = useNodeSearchCurationStore()

    expect(store.getTierShift('OpenAIGPTImageNodeV2')).toBe(2)
    expect(store.getTierShift('OpenAIGPTImageNodeV3')).toBe(0)
  })

  it('returns no tier shift for prototype keys', () => {
    const store = useNodeSearchCurationStore()
    store.setCuration({ nodes: {} })

    expect(store.getTierShift('constructor')).toBe(0)
  })

  it('rejects invalid curation and keeps the previous one', () => {
    const store = useNodeSearchCurationStore()
    store.setCuration({ nodes: { A: { tierShift: 1 } } })

    expect(() =>
      store.setCuration({ nodes: { A: { tierShift: 10 } } })
    ).toThrow()
    expect(() =>
      store.setCuration({ nodes: { A: { tierShift: 1.5 } } })
    ).toThrow()
    expect(store.getTierShift('A')).toBe(1)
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
