import { describe, expect, it, vi } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useNodeDataStore } from '@/stores/nodeDataStore'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'

const mockReportError = vi.hoisted(() => vi.fn())
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mockReportError,
}))
vi.mock(import('@/services/litegraphService'))

describe('LGraph serialize when the node data store has already diverged', () => {
  it('still emits a live node whose store record is gone, and reports the divergence', () => {
    const graph = new LGraph()
    const kept = new LGraphNode('kept')
    const divergent = new LGraphNode('divergent')
    graph.add(kept)
    graph.add(divergent)
    expect(
      useNodeDataStore().deleteNode(graphScopeOf(graph), divergent._state),
    ).toBe(true)

    const snapshot = graph.serialize()

    expect(snapshot.nodes.map((node) => String(node.id))).toEqual([
      String(kept.id),
      String(divergent.id),
    ])
    expect(mockReportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        surface: 'graph',
        errorType: 'graph_serialization_state_mismatch',
      }),
    )
  })
})
