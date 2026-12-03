import { screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LGraph, LGraphCanvas, LiteGraph } from '@/lib/litegraph/src/litegraph'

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

  it.for([
    {
      name: 'Mode › Never changes every selected node',
      open: (event: MouseEvent, node: LGraphNode) => {
        const parent = new LiteGraph.ContextMenu([], { event })
        LGraphCanvas.onMenuNodeMode(
          { content: 'Mode' },
          {},
          event,
          parent,
          node
        )
        return parent
      },
      item: 'Never',
      read: (node: LGraphNode) => node.mode,
      expected: [2, 2, 0]
    },
    {
      name: 'Colors › red colours every selected node',
      open: (event: MouseEvent, node: LGraphNode) => {
        const parent = new LiteGraph.ContextMenu<string | null>([], { event })
        LGraphCanvas.onMenuNodeColors(
          { content: 'Colors' },
          {},
          event,
          parent,
          node
        )
        return parent
      },
      item: 'red',
      read: (node: LGraphNode) => node.color,
      expected: ['#322', '#322', undefined]
    },
    {
      name: 'Align Selected To › Top aligns the selection to the menu node',
      open: (event: MouseEvent, node: LGraphNode) => {
        const parent = new LiteGraph.ContextMenu<string>([], { event })
        LGraphCanvas.onNodeAlign({ content: 'Align' }, {}, event, parent, node)
        return parent
      },
      item: 'Top',
      read: (node: LGraphNode) => node.pos[1],
      expected: [120, 120, 240]
    }
  ])('$name', async ({ open, item, read, expected }) => {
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

    const menu = open(new MouseEvent('contextmenu'), nodes[1])
    onTestFinished(() => menu.close())
    await userEvent.click(screen.getByRole('menuitem', { name: item }))

    expect(nodes.map((node) => read(node))).toEqual(expected)
  })
})
