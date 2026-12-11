import { describe, expect, it, vi } from 'vitest'

import { useSetWidgetValue } from '@/composables/graph/widgetValue'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'

vi.mock(import('@/scripts/app'))

describe('useSetWidgetValue', () => {
  it('reports a panel write to the node as an inline edit does', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Target')
    node.properties.bound = 20
    const steps = node.addWidget('number', 'steps', 20, () => {}, {
      property: 'bound'
    })
    const onWidgetChanged = vi.fn()
    node.onWidgetChanged = onWidgetChanged
    graph.add(node)
    const versionBefore = graph._version

    useSetWidgetValue()(node, steps, 30)

    expect(steps.value).toBe(30)
    expect(onWidgetChanged).toHaveBeenCalledExactlyOnceWith(
      'steps',
      30,
      20,
      steps
    )
    expect(graph._version).toBeGreaterThan(versionBefore)
    expect(node.properties.bound).toBe(30)
  })
})
