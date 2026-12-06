import { describe, expect, it, onTestFinished, vi } from 'vitest'

import { LGraph, LGraphCanvas, LiteGraph } from '@/lib/litegraph/src/litegraph'

import { addNode, createCanvas } from './__fixtures__/canvasHarness'

vi.mock(import('@/renderer/core/layout/store/layoutStore'))

describe('LGraphCanvas native node menu targets', () => {
  it.for([
    {
      name: 'the whole selection when it holds several nodes',
      selected: ['A', 'B'],
      expected: [true, true, false]
    },
    {
      name: 'only the menu node when one other node is selected',
      selected: ['C'],
      expected: [true, false, false]
    },
    {
      name: 'only the menu node when nothing is selected',
      selected: [],
      expected: [true, false, false]
    }
  ])('collapse applies to $name', ({ selected, expected }) => {
    const graph = new LGraph()
    const canvas = createCanvas(graph)
    onTestFinished(() => {
      canvas.unbindEvents()
      canvas.canvas.remove()
    })
    LGraphCanvas.active_canvas = canvas
    const nodes = [
      addNode(graph, 'A', 0, 0),
      addNode(graph, 'B', 200, 0),
      addNode(graph, 'C', 400, 0)
    ]
    canvas.selectNodes(nodes.filter((node) => selected.includes(node.title)))

    const event = new MouseEvent('contextmenu')
    const menu = new LiteGraph.ContextMenu([], { event })
    onTestFinished(() => menu.close())

    LGraphCanvas.onMenuNodeCollapse(
      { content: 'Collapse' },
      {},
      event,
      menu,
      nodes[0]
    )

    expect(nodes.map((node) => node.collapsed)).toEqual(expected)
  })
})
