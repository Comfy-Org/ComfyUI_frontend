import { describe, expect, it } from 'vitest'

import { isAutomaticWidgetWrite } from '@/core/graph/widgets/automaticWidgetWrite'
import { addValueControlWidget } from '@/core/graph/widgets/valueControlWidgets'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'

describe('value control after queueing', () => {
  it('writes the next value as an automatic widget write', () => {
    const graph = new LGraph()
    const node = new LGraphNode('PrimitiveInt')
    graph.add(node)
    const seen: boolean[] = []
    const target = node.addWidget(
      'number',
      'value',
      1,
      () => seen.push(isAutomaticWidgetWrite()),
      { min: 0, max: 100, step2: 1 },
    )
    const control = addValueControlWidget(node, target, 'increment')
    target.linkedWidgets = [control]

    control.afterQueued?.()

    expect(target.value).toBe(2)
    expect(seen).toEqual([true])
    expect(isAutomaticWidgetWrite()).toBe(false)
  })
})
