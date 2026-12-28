import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import { reportError } from '@comfyorg/telemetry/reportError'
import { expect, it } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'

it('reports failed accessor rollbacks once per page and keeps each write error', () => {
  const graph = new LGraph()
  const node = new LGraphNode('Node')
  const original = node.addInput('original', 'INT')
  graph.add(node)
  const swapped = new LGraphNode('Source').addInput('swapped', 'FLOAT')
  const failures: RangeError[] = []
  let current: INodeInputSlot = original
  Object.defineProperty(node.inputs, '0', {
    configurable: true,
    get: () => current,
    set: (value: INodeInputSlot) => {
      current = value
      const failure = new RangeError(`write ${failures.length}`)
      failures.push(failure)
      throw failure
    },
  })

  expect(() => {
    node.inputs[0] = swapped
  }).toThrow(expect.toSatisfy((error: unknown) => error === failures[0]))
  expect(() => {
    node.inputs[0] = swapped
  }).toThrow(expect.toSatisfy((error: unknown) => error === failures[2]))

  expect(reportError).toHaveBeenCalledExactlyOnceWith(
    failures[1],
    expect.objectContaining({
      errorType: 'failure_restoring_slot_accessor',
      level: 'warning',
    }),
  )
  expect(node.inputs[0]).toBe(original)
})
