import { describe, expect, it, onTestFinished, vi } from 'vitest'

import type { ContextMenu, LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  LGraph,
  LGraphCanvas,
  LGraphEventMode,
  LiteGraph
} from '@/lib/litegraph/src/litegraph'

import { addNode, createCanvas } from './__fixtures__/canvasHarness'

vi.mock(import('@/renderer/core/layout/store/layoutStore'))

function clickSubmenuEntry(menu: ContextMenu, label: string) {
  const entry = [
    ...(menu.current_submenu?.root.querySelectorAll('.litemenu-entry') ?? [])
  ].find((element) => element.textContent.trim() === label)
  entry?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
}

describe.for([
  {
    action: 'collapse',
    run: (event: MouseEvent, menu: ContextMenu, node: LGraphNode) =>
      LGraphCanvas.onMenuNodeCollapse(
        { content: 'Collapse' },
        {},
        event,
        menu,
        node
      ),
    applied: (node: LGraphNode) => node.collapsed
  },
  {
    action: 'mode',
    run: (event: MouseEvent, menu: ContextMenu, node: LGraphNode) => {
      LGraphCanvas.onMenuNodeMode({ content: 'Mode' }, {}, event, menu, node)
      clickSubmenuEntry(menu, 'Never')
    },
    applied: (node: LGraphNode) => node.mode === LGraphEventMode.NEVER
  },
  {
    action: 'colors',
    run: (event: MouseEvent, menu: ContextMenu, node: LGraphNode) => {
      LGraphCanvas.onMenuNodeColors(
        { content: 'Colors' },
        {},
        event,
        menu,
        node
      )
      clickSubmenuEntry(menu, 'red')
    },
    applied: (node: LGraphNode) =>
      node.color === LGraphCanvas.node_colors.red.color
  }
])('LGraphCanvas native node menu $action', ({ run, applied }) => {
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
  ])('applies to $name', ({ selected, expected }) => {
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

    run(event, menu, nodes[0])

    expect(nodes.map(applied)).toEqual(expected)
  })
})

describe('LGraphCanvas native node menu align', () => {
  it('aligns the selection to the menu node', () => {
    const graph = new LGraph()
    const canvas = createCanvas(graph)
    onTestFinished(() => {
      canvas.unbindEvents()
      canvas.canvas.remove()
    })
    LGraphCanvas.active_canvas = canvas
    const nodes = [
      addNode(graph, 'A', 0, 0),
      addNode(graph, 'B', 200, 120),
      addNode(graph, 'C', 400, 240)
    ]
    canvas.selectNodes([nodes[0], nodes[1]])

    const event = new MouseEvent('contextmenu')
    const menu = new LiteGraph.ContextMenu([], { event })
    onTestFinished(() => menu.close())
    LGraphCanvas.onNodeAlign({ content: 'Align' }, {}, event, menu, nodes[1])
    clickSubmenuEntry(menu, 'Top')

    expect(nodes.map((node) => node.pos[1])).toEqual([120, 120, 240])
  })
})
