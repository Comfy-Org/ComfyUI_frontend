import { describe, expect, it } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useLayoutMutations } from '@/renderer/core/layout/operations/layoutMutations'
import { LayoutSource } from '@/renderer/core/layout/types'

import { getDomWidgetZIndex } from './domWidgetZIndex'

describe('getDomWidgetZIndex', () => {
  it('follows canvas stacking when node.order is stale', () => {
    const graph = new LGraph()
    const first = new LGraphNode('first')
    const second = new LGraphNode('second')
    graph.add(first)
    graph.add(second)

    first.order = 0
    second.order = 1

    useLayoutMutations(LayoutSource.Canvas).setNodeOrder(
      graph,
      first.id,
      'front',
    )

    expect(first.order).toBe(0)
    expect(second.order).toBe(1)

    expect(getDomWidgetZIndex(first, graph)).toBe(1)
    expect(getDomWidgetZIndex(second, graph)).toBe(0)
  })

  it('falls back to node.order when node is not in current graph', () => {
    const graph = new LGraph()
    const node = new LGraphNode('orphan')
    node.order = 7

    expect(getDomWidgetZIndex(node, graph)).toBe(7)
    expect(getDomWidgetZIndex(node, undefined)).toBe(7)
  })
})
