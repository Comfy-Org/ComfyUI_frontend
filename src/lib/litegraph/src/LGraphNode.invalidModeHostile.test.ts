import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { expect, it, vi } from 'vitest'

import { reportedError } from '@/testing/reportedError'

import { LGraph, LGraphNode } from './litegraph'

vi.unmock(import('@comfyorg/telemetry/reportError'))
const { configureErrorReporter } =
  await import('@comfyorg/telemetry/reportError')

it('inspects only the first rejected mode when its constructor getter reenters and throws', () => {
  const captureException = vi.fn(() => '')
  configureErrorReporter({
    captureException,
    isSentryEnabled: () => true,
    isCloud: () => false,
    isHostTelemetryEnabled: () => false,
    getDesktopTelemetry: () => undefined,
  })
  const graph = new LGraph()
  const node = new LGraphNode('Test Node')
  graph.add(node)
  const nestedGetter = vi.fn(() => Object)
  const nested = Object.defineProperty({}, 'constructor', { get: nestedGetter })
  const getter = vi.fn(() => {
    Reflect.set(node, 'mode', nested)
    throw new Error('no')
  })
  const hostile = Object.defineProperty({}, 'constructor', { get: getter })

  expect(() => Reflect.set(node, 'mode', hostile)).not.toThrow()
  Reflect.set(node, 'mode', nested)
  expect(getter).toHaveBeenCalledOnce()
  expect(nestedGetter).not.toHaveBeenCalled()
  expect(node.mode).toBe(LGraphEventMode.ALWAYS)
  expect(captureException).toHaveBeenCalledExactlyOnceWith(
    ...reportedError(expect.any(Error), {
      errorType: 'invalid_node_mode',
      surface: 'graph',
      level: 'warning',
      tags: { source: 'runtime', outcome: 'ignored' },
      context: { nodeType: node.type, valueType: 'object' },
    }),
  )
})
