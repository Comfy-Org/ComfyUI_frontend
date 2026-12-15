import { expect, it, vi } from 'vitest'

import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { LGraph, LGraphNode } from './litegraph'

const reportError = vi.hoisted(() => vi.fn())
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({ reportError }))

it('reports a rejected mode whose constructor getter throws', () => {
  const graph = new LGraph()
  const node = new LGraphNode('Test Node')
  graph.add(node)
  const getter = vi.fn(() => {
    throw new Error('no')
  })
  const hostile = Object.defineProperty({}, 'constructor', {
    get: getter
  }) as LGraphEventMode

  expect(() => (node.mode = hostile)).not.toThrow()
  expect(getter).toHaveBeenCalled()
  expect(node.mode).toBe(LGraphEventMode.ALWAYS)
  expect(reportError).toHaveBeenCalledWith(
    expect.any(Error),
    expect.objectContaining({
      errorType: 'invalid_node_mode',
      context: expect.objectContaining({
        valueType: 'object',
        valueConstructor: undefined
      })
    })
  )
})
