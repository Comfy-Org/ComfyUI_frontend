import { assert, describe, expect, it } from 'vitest'

import { createTestNode } from '@/lib/litegraph/src/__fixtures__/nodeHelpers'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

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
  })

  it('still accepts a numeric id', () => {
    const { source, target } = sourceAndTarget()

    const link = source.connect(0, Number(target.id), 0)

    expect(link?.target_id).toBe(target.id)
  })

  it('refuses an id with no node by returning null, leaving links unchanged', () => {
    const { graph, source, target } = sourceAndTarget()
    const saved = source.connect(0, target, 0)
    assert.exists(saved)

    expect(source.connect(0, toNodeId(999), 0)).toBeNull()
    expect(source.connect(0, 999, 0)).toBeNull()
    expect(source.connect(0, null, 0)).toBeNull()

    expect(graph.getLink(saved.id)).toBe(saved)
    expect(target.getInputLink(0)).toBe(saved)
    expect(console.error).toHaveBeenCalledWith(
      'Connect: no node with id 999 in this graph'
    )
  })
})
