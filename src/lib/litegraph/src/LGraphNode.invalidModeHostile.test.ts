import { expect, it, vi } from 'vitest'

import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { LGraph, LGraphNode } from './litegraph'

vi.unmock(import('@comfyorg/telemetry/reportError'))
const { configureErrorReporter } =
  await import('@comfyorg/telemetry/reportError')

it('reports only the first rejected mode, even when its constructor getter throws', () => {
  const captureException = vi.fn(() => '')
  configureErrorReporter({
    captureException,
    isSentryEnabled: () => true,
    isCloud: () => false,
    isHostTelemetryEnabled: () => false,
    getDesktopTelemetry: () => undefined
  })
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
  expect(console.error).toHaveBeenCalledOnce()
  expect(captureException).toHaveBeenCalledOnce()
  expect(captureException).toHaveBeenCalledWith(
    expect.any(Error),
    expect.objectContaining({
      tags: expect.objectContaining({ error_type: 'invalid_node_mode' }),
      extra: { nodeType: node.type, valueType: 'object' }
    })
  )
})
