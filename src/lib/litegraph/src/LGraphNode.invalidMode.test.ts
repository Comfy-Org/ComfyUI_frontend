import { describe, expect, it, vi } from 'vitest'

import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { LGraph, LGraphNode } from './litegraph'

const reportError = vi.hoisted(() => vi.fn())
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({ reportError }))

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

    const modeReferencingGraph = { 0: { graph } } as unknown as LGraphEventMode
    node.mode = modeReferencingGraph

    expect(node.mode).toBe(LGraphEventMode.BYPASS)
    expect(() => JSON.stringify(graph.serialize())).not.toThrow()
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        surface: 'graph',
        errorType: 'invalid_node_mode',
        context: expect.objectContaining({ valueType: 'object' })
      })
    )
  })

  it('ignores a prototype-less object without throwing', () => {
    const { node } = attachedNode()
    const bare = Object.create(null) as LGraphEventMode
    expect(() => (node.mode = bare)).not.toThrow()
    expect(node.mode).toBe(LGraphEventMode.ALWAYS)
  })

  it('ignores an object whose constructor getter throws', () => {
    const { node } = attachedNode()
    const hostile = Object.defineProperty({}, 'constructor', {
      get() {
        throw new Error('no')
      }
    }) as LGraphEventMode
    expect(() => (node.mode = hostile)).not.toThrow()
    expect(node.mode).toBe(LGraphEventMode.ALWAYS)
  })

  it('still accepts numeric modes', () => {
    const { node } = attachedNode()
    node.mode = LGraphEventMode.NEVER
    expect(node.mode).toBe(LGraphEventMode.NEVER)
  })
})
