import { afterEach, assert, describe, expect, it } from 'vitest'

import { createTestNode } from '@/lib/litegraph/src/__fixtures__/nodeHelpers'
import { LGraph, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { NodeSlotType } from '@comfyorg/graph-model/globalEnums'
import { toLinkId } from '@comfyorg/graph-model/linkId'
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
  it('reports a repeated missing target once per graph', () => {
    const { source } = sourceAndTarget()

    source.connect(0, toNodeId(999), 0)
    source.connect(0, toNodeId(999), 0)

    expect(reportError).toHaveBeenCalledTimes(1)
  })

  describe('single-link event outputs', () => {
    const original = LiteGraph.allow_multi_output_for_events
    afterEach(() => {
      LiteGraph.allow_multi_output_for_events = original
    })

    function eventSetup() {
      LiteGraph.allow_multi_output_for_events = false
      const graph = new LGraph()
      const source = createTestNode(graph, [], [LiteGraph.EVENT], 'Source')
      const a = createTestNode(graph, [LiteGraph.ACTION], [], 'A')
      const b = createTestNode(graph, [LiteGraph.ACTION], [], 'B')
      const clip = createTestNode(graph, ['CLIP'], [], 'Clip')
      return { source, a, b, clip }
    }

    it('keeps the existing link when the replacement type is refused', () => {
      const { source, a, clip } = eventSetup()
      const existing = source.connect(0, a, 0)
      assert.exists(existing)

      const refused = source.connect(0, clip.id, 0)

      expect(refused).toBeNull()
      expect(a.getInputLink(0)).toBe(existing)
      expect(source.outputs[0].links).toEqual([existing.id])
    })

    it('keeps the existing link when the target refuses the connection', () => {
      const { source, a, b } = eventSetup()
      const existing = source.connect(0, a, 0)
      assert.exists(existing)
      b.onConnectInput = () => false

      expect(source.connect(0, b.id, 0)).toBeNull()
      expect(a.getInputLink(0)).toBe(existing)
    })

    it('keeps the existing link when the requested link id is taken', () => {
      const { source, a, b } = eventSetup()
      const existing = source.connect(0, a, 0)
      assert.exists(existing)

      expect(
        source.connect(0, b.id, 0, undefined, { requestedId: existing.id })
      ).toBeNull()
      expect(a.getInputLink(0)).toBe(existing)
    })

    it('keeps the existing link when the requested link id is the sentinel', () => {
      const { source, a, b } = eventSetup()
      const existing = source.connect(0, a, 0)
      assert.exists(existing)

      expect(
        source.connect(0, b.id, 0, undefined, { requestedId: toLinkId(-1) })
      ).toBeNull()
      expect(a.getInputLink(0)).toBe(existing)
      expect(source.outputs[0].links).toEqual([existing.id])
    })

    it('refuses instead of connecting the wrong output when a disconnect callback removes a slot', () => {
      LiteGraph.allow_multi_output_for_events = false
      const graph = new LGraph()
      const source = createTestNode(
        graph,
        [],
        [LiteGraph.EVENT, LiteGraph.EVENT],
        'Source'
      )
      const a = createTestNode(graph, [LiteGraph.ACTION], [], 'A')
      const b = createTestNode(graph, [LiteGraph.ACTION], [], 'B')
      const kept = source.outputs[1]
      assert.exists(source.connect(0, a, 0))
      source.onConnectionsChange = (type, index, connected) => {
        if (type === NodeSlotType.OUTPUT && index === 0 && !connected)
          source.removeOutput(0)
      }

      expect(source.connect(0, b.id, 0)).toBeNull()

      expect(source.outputs).toEqual([kept])
      expect(kept.links ?? []).toEqual([])
      expect(b.getInputLink(0)).toBeFalsy()
      expect(graph.links.size).toBe(0)
    })

    it('still replaces the link when the replacement is valid', () => {
      const { source, a, b } = eventSetup()
      const existing = source.connect(0, a, 0)
      assert.exists(existing)

      const replacement = source.connect(0, b.id, 0)

      assert.exists(replacement)
      expect(a.getInputLink(0)).toBeFalsy()
      expect(b.getInputLink(0)).toBe(replacement)
      expect(source.outputs[0].links).toEqual([replacement.id])
    })
  })
})
