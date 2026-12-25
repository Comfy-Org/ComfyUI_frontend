import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { expect, it, vi } from 'vitest'

import type { ISerialisedNode } from './litegraph'
import { LGraph, LGraphNode } from './litegraph'

const reportError = vi.hoisted(() => vi.fn())
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({ reportError }))

it('reports a saved mode that matches a widget option as a warning, without the value', () => {
  const graph = new LGraph()
  const node = new LGraphNode('Test Node')
  node.addWidget('combo', 'mode', 'SRC_OVER', null, {
    values: ['SRC_OVER', 'DST_PRIVATE_TOKEN'],
  })
  graph.add(node)
  const info: Partial<ISerialisedNode> = { id: node.id, type: node.type }
  Reflect.set(info, 'mode', 'DST_PRIVATE_TOKEN')

  node.configure(info as ISerialisedNode)

  expect(node.mode).toBe(LGraphEventMode.ALWAYS)
  expect(reportError).toHaveBeenCalledOnce()
  expect(reportError).toHaveBeenCalledWith(
    expect.any(Error),
    expect.objectContaining({
      errorType: 'invalid_node_mode',
      level: 'warning',
      tags: { outcome: 'ignored', source: 'configure' },
      context: expect.objectContaining({
        valueType: 'string',
        valueShape: 'widget_option',
        matchesModeWidget: true,
        valueLength: 17,
      }),
    }),
  )
  expect(JSON.stringify(reportError.mock.calls[0][1])).not.toContain(
    'DST_PRIVATE_TOKEN',
  )
})
