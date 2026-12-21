import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { describe, expect, it } from 'vitest'

import { LGraph, LGraphNode } from './litegraph'

function attachedNode() {
  const graph = new LGraph()
  const node = new LGraphNode('Test Node')
  graph.add(node)
  return { graph, node }
}

describe('LGraphNode mode guard', () => {
  it('keeps the graph serializable when a caller writes an object as mode', () => {
    const { graph, node } = attachedNode()
    node.mode = LGraphEventMode.BYPASS

    Reflect.set(node, 'mode', { 0: { graph } })

    expect(node.mode).toBe(LGraphEventMode.BYPASS)
    expect(() => JSON.stringify(graph.serialize())).not.toThrow()
  })

  it.for([0.5, NaN, Infinity, '4', null, Object.create(null)])(
    'ignores the invalid mode %s',
    (value) => {
      const { node } = attachedNode()
      node.mode = LGraphEventMode.BYPASS

      expect(() => Reflect.set(node, 'mode', value)).not.toThrow()
      expect(node.mode).toBe(LGraphEventMode.BYPASS)
    },
  )

  it('still accepts numeric modes', () => {
    const { node } = attachedNode()
    node.mode = LGraphEventMode.NEVER
    expect(node.mode).toBe(LGraphEventMode.NEVER)
  })
})
