import { describe, expect, it, vi } from 'vitest'

import { useSetWidgetValue } from '@/composables/graph/widgetValue'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { app } from '@/scripts/app'

vi.mock(import('@/scripts/app'))

describe('useSetWidgetValue', () => {
  it('reports a panel write to the node as an inline edit does', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Target')
    node.properties.bound = 20
    const callback = vi.fn()
    const steps = node.addWidget('number', 'steps', 20, callback, {
      property: 'bound'
    })
    const onWidgetChanged = vi.fn()
    node.onWidgetChanged = onWidgetChanged
    graph.add(node)
    const versionBefore = graph._version

    useSetWidgetValue()(node, steps, 30)

    expect(steps.value).toBe(30)
    expect(callback).toHaveBeenCalledExactlyOnceWith(
      30,
      app.canvas,
      node,
      undefined,
      undefined
    )
    expect(onWidgetChanged).toHaveBeenCalledExactlyOnceWith(
      'steps',
      30,
      20,
      steps
    )
    expect(graph._version).toBeGreaterThan(versionBefore)
    expect(node.properties.bound).toBe(30)
  })

  it('leaves a bound property the node never set unset', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Target')
    const steps = node.addWidget('number', 'steps', 20, () => {}, {
      property: 'bound'
    })
    graph.add(node)

    useSetWidgetValue()(node, steps, 30)

    expect(node.properties).not.toHaveProperty('bound')
  })
})
