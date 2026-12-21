import { nodeHeightsWithoutWidgets } from '@e2e/fixtures/helpers/nodeHeightsWithoutWidgets'
import { describe, expect, it, vi } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'

describe('nodeHeightsWithoutWidgets', () => {
  it('measures the node without the named widgets, then gives it all of them back', () => {
    const node = new LGraphNode('Image Adjuster')
    for (const name of ['Hue', 'hue', 'saturation', 'Reset'])
      node.addWidget('number', name, 0, () => {})
    vi.stubGlobal('app', { graph: { getNodeById: () => node } })

    const [withWidgets, withoutWidgets] = nodeHeightsWithoutWidgets({
      nodeId: node.id,
      names: ['hue', 'saturation'],
    })

    expect(withoutWidgets).toBeLessThan(withWidgets)
    expect(node.widgets!.map((widget) => widget.name)).toEqual([
      'Hue',
      'hue',
      'saturation',
      'Reset',
    ])
  })
})
