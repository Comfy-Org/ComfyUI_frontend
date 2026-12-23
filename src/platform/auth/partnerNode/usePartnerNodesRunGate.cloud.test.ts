import { describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

import {
  partnerRunGateBlocksAutoQueue,
  usePartnerNodesRunGate,
} from './usePartnerNodesRunGate'

vi.mock(import('@/platform/distribution/types'), () => ({ isCloud: true }))

const partnerNodesInGraph = vi.fn()
const scanPartnerNodes = vi.fn(() => [])
vi.mock(import('@/composables/node/usePartnerNodesInGraph'), () => ({
  usePartnerNodesInGraph: () => partnerNodesInGraph(),
  scanPartnerNodesInGraph: () => scanPartnerNodes(),
}))

describe('usePartnerNodesRunGate on cloud, where CloudRunButtonWrapper gates instead', () => {
  it('stays inert and never scans the graph', () => {
    const scope = effectScope()
    const { gate, partnerNodes } = scope.run(() => usePartnerNodesRunGate())!

    expect(gate.value).toBe('none')
    expect(partnerNodes.value).toEqual([])
    expect(partnerNodesInGraph).not.toHaveBeenCalled()

    scope.stop()
  })

  it('never blocks auto-queue and never scans the graph', () => {
    expect(partnerRunGateBlocksAutoQueue()).toBe(false)
    expect(scanPartnerNodes).not.toHaveBeenCalled()
  })
})
