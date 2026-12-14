import { assert, describe, expect, it } from 'vitest'

import { createTestNode } from '@/lib/litegraph/src/__fixtures__/nodeHelpers'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { reportError } from '@comfyorg/telemetry/reportError'

function sourceAndTarget() {
  const graph = new LGraph()
  const source = createTestNode(graph, [], ['CLIP'], 'Source')
  const target = createTestNode(graph, ['CLIP'], [], 'Target')
  return { graph, source, target }
}

describe('LGraphNode.connect by target node id', () => {
  it('rewires to the id remembered from a link after a disconnect', () => {
    const { source, target } = sourceAndTarget()
    const original = source.connect(0, target, 0)
    assert.exists(original)
    const targetId = original.target_id
    const targetSlot = original.target_slot
    expect(typeof targetId).toBe('string')

    source.disconnectOutput(0)
    expect(target.getInputLink(0)).toBeFalsy()

    const restored = source.connect(0, targetId, targetSlot)

    expect(restored?.target_id).toBe(target.id)
    expect(target.getInputLink(0)).toBe(restored)
    expect(reportError).not.toHaveBeenCalled()
  })

  it('still accepts a numeric id', () => {
    const { source, target } = sourceAndTarget()

    const link = source.connect(0, Number(target.id), 0)

    expect(link?.target_id).toBe(target.id)
  })

  it.for([
    {
      name: 'unknown string id',
      targetId: toNodeId(999),
      reportedTargetId: '999',
      message: 'Connect: no node with id 999 in this graph'
    },
    {
      name: 'unknown numeric id',
      targetId: 999,
      reportedTargetId: '999',
      message: 'Connect: no node with id 999 in this graph'
    },
    {
      name: 'null target',
      targetId: null,
      reportedTargetId: null,
      message: 'Connect: target node is null'
    }
  ])(
    'reports and refuses $name, leaving links unchanged',
    ({ targetId, reportedTargetId, message }) => {
      const { graph, source, target } = sourceAndTarget()
      const saved = source.connect(0, target, 0)
      assert.exists(saved)

      expect(source.connect(0, targetId, 0)).toBeNull()

      expect(graph.getLink(saved.id)).toBe(saved)
      expect(target.getInputLink(0)).toBe(saved)
      expect(reportError).toHaveBeenCalledExactlyOnceWith(new Error(message), {
        errorType: 'error_connecting_node',
        surface: 'graph',
        context: { sourceNodeId: source.id, targetNodeId: reportedTargetId }
      })
    }
  )
})
