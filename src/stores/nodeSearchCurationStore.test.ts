import { reportError } from '@comfyorg/telemetry/reportError'
import { describe, expect, it } from 'vitest'

import { useNodeSearchCurationStore } from '@/stores/nodeSearchCurationStore'

describe('useNodeSearchCurationStore', () => {
  it('starts with the shipped curation', () => {
    const store = useNodeSearchCurationStore()

    expect(store.getTierShift('OpenAIGPTImageNodeV2')).toBe(2)
    expect(store.getTierShift('OpenAIGPTImageNodeV3')).toBe(0)
    expect(reportError).not.toHaveBeenCalled()
  })

  it('returns no tier shift for prototype keys', () => {
    const store = useNodeSearchCurationStore()
    store.setCuration({ nodes: {} })

    expect(store.getTierShift('constructor')).toBe(0)
  })

  it('rejects invalid curation and keeps the previous one', () => {
    const store = useNodeSearchCurationStore()
    expect(store.setCuration({ nodes: { A: { tierShift: 1 } } })).toBe(true)

    expect(store.setCuration({ nodes: { A: { tierShift: 10 } } })).toBe(false)
    expect(store.setCuration({ nodes: { A: { tierShift: 1.5 } } })).toBe(false)
    expect(store.getTierShift('A')).toBe(1)
    expect(reportError).toHaveBeenCalledTimes(2)
    expect(reportError).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ errorType: 'invalid_node_search_curation' })
    )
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
    expect(store.getPinnedNodeNames('GPT IMAGE')).toEqual(['B', 'A'])
    expect(store.getPinnedNodeNames('gpt')).toEqual([])
    expect(store.getPinnedNodeNames('')).toEqual([])
  })
})
