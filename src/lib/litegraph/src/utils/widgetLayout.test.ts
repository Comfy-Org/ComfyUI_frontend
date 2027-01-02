import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { expect, it, vi } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'

import { getWidgetSizing } from './widgetLayout'

it('builds diagnostic context once while retrying measurement and allowing recovery', () => {
  const node = new LGraphNode('Throwing widget')
  const nodeType = vi.fn(() => 'ThrowingWidgetNode')
  Object.defineProperty(node, 'type', { get: nodeType })
  const computeSize = vi.fn<NonNullable<IBaseWidget['computeSize']>>(() => {
    throw new Error('Extension measurement failed')
  })
  const widget: IBaseWidget = {
    name: 'test',
    type: 'diagnostic-context-once',
    value: 0,
    options: {},
    y: 0,
    computeSize,
  }

  expect(getWidgetSizing(widget, node)).toBeUndefined()
  expect(getWidgetSizing(widget, node)).toBeUndefined()
  expect(computeSize).toHaveBeenCalledTimes(2)
  expect(nodeType).toHaveBeenCalledOnce()

  computeSize.mockReturnValue([83, 37])
  expect(getWidgetSizing(widget, node)).toEqual({ kind: 'fixed', height: 37 })
})
