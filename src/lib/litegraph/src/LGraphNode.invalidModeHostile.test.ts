import { expect, it, vi } from 'vitest'

import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { LGraph, LGraphNode } from './litegraph'

const reportError = vi.hoisted(() => vi.fn())
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({ reportError }))

it('reports only the first rejected mode, even when its constructor getter throws', () => {
  const graph = new LGraph()
  const node = new LGraphNode('Test Node')
  graph.add(node)
  const getter = vi.fn(() => {
    throw new Error('no')
  })
  const hostile = Object.defineProperty({}, 'constructor', { get: getter })

  expect(() => Reflect.set(node, 'mode', hostile)).not.toThrow()
  Reflect.set(node, 'mode', { 0: { graph } })
  expect(getter).toHaveBeenCalled()
  expect(node.mode).toBe(LGraphEventMode.ALWAYS)
  expect(reportError).toHaveBeenCalledOnce()
  expect(reportError).toHaveBeenCalledWith(
    expect.any(Error),
    expect.objectContaining({
      errorType: 'invalid_node_mode',
      context: expect.objectContaining({
        valueType: 'object',
        valueConstructor: undefined,
      }),
    }),
  )
})
