import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

vi.mock(import('@/scripts/app'))
vi.mock(import('@/services/dialogService'))
vi.mock(import('@vueuse/router'), () => ({ useRouteHash: () => ref('') }))

import type { IContextMenuValue } from '@/lib/litegraph/src/litegraph'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { createTestSubgraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import type { ContextMenuDivElement } from '@/lib/litegraph/src/types/contextMenu'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { useFavoritedWidgetsStore } from '@/renderer/extensions/propertiesPanel/favoritedWidgetsStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { app } from '@/scripts/app'
import { useDialogService } from '@/services/dialogService'
import {
  getExtraOptionsForWidget,
  useLitegraphService
} from '@/services/litegraphService'

function createNodeWithSeed(
  graph: LGraph,
  { label }: { label?: string } = {}
): { node: LGraphNode; widget: IBaseWidget } {
  const node = new LGraphNode('Seeded')
  const onChange = vi.fn()
  const widget = node.addWidget('number', 'seed', 42, onChange)
  widget.label = label
  node.addInput('seed', 'INT')
  node.inputs[0].widget = { name: 'seed' }
  node.inputs[0].label = label
  graph.add(node)
  return { node, widget }
}

function optionLabelled(
  options: IContextMenuValue[],
  text: string
): IContextMenuValue {
  const option = options.find((o) => o.content?.startsWith(text))
  assert.exists(option, `no context menu option starting with "${text}"`)
  return option
}

async function choose(option: IContextMenuValue): Promise<void> {
  await option.callback?.call({} as ContextMenuDivElement)
}

describe('getExtraOptionsForWidget', () => {
  let graph: LGraph

  beforeEach(() => {
    graph = new LGraph()
    useCanvasStore().canvas = app.canvas
  })

  it('offers to favorite a widget that is not a favorite, by its name', () => {
    const { node, widget } = createNodeWithSeed(graph)

    const options = getExtraOptionsForWidget(node, widget)

    expect(options[0].content).toBe('Favorite Widget: seed')
  })

  it('names the widget by its label when it has one', () => {
    const { node, widget } = createNodeWithSeed(graph, { label: 'Noise seed' })

    const options = getExtraOptionsForWidget(node, widget)

    expect(options.map((o) => o.content)).toEqual([
      'Favorite Widget: Noise seed',
      'Rename Widget: Noise seed'
    ])
  })

  it('favorites the widget when chosen, then offers to unfavorite it', async () => {
    const { node, widget } = createNodeWithSeed(graph)
    const favorites = useFavoritedWidgetsStore()

    await choose(
      optionLabelled(getExtraOptionsForWidget(node, widget), 'Favorite Widget')
    )

    expect(favorites.isFavorited(node, 'seed')).toBe(true)
    expect(getExtraOptionsForWidget(node, widget)[0].content).toBe(
      'Unfavorite Widget: seed'
    )
  })

  it('offers no rename when no input is bound to the widget', () => {
    const node = new LGraphNode('Plain')
    const widget = node.addWidget('number', 'steps', 20, () => {})
    graph.add(node)

    const options = getExtraOptionsForWidget(node, widget)

    expect(options.map((o) => o.content)).toEqual(['Favorite Widget: steps'])
  })

  it('renames the widget and its input to the name the user enters', async () => {
    const { node, widget } = createNodeWithSeed(graph)
    vi.mocked(useDialogService().prompt).mockResolvedValue('Noise seed')

    await choose(
      optionLabelled(getExtraOptionsForWidget(node, widget), 'Rename Widget')
    )

    expect(widget.label).toBe('Noise seed')
    expect(node.inputs[0].label).toBe('Noise seed')
  })

  it('clears both labels when the user enters an empty name', async () => {
    const { node, widget } = createNodeWithSeed(graph, { label: 'Old' })
    vi.mocked(useDialogService().prompt).mockResolvedValue('')

    await choose(
      optionLabelled(getExtraOptionsForWidget(node, widget), 'Rename Widget')
    )

    expect(widget.label).toBeUndefined()
    expect(node.inputs[0].label).toBeUndefined()
  })

  it('keeps both labels when the user cancels the rename prompt', async () => {
    const { node, widget } = createNodeWithSeed(graph, { label: 'Original' })
    vi.mocked(useDialogService().prompt).mockResolvedValue(null)

    await choose(
      optionLabelled(getExtraOptionsForWidget(node, widget), 'Rename Widget')
    )

    expect(widget.label).toBe('Original')
    expect(node.inputs[0].label).toBe('Original')
  })

  it('adds a promotion option for a widget inside a subgraph', () => {
    const subgraph = createTestSubgraph()
    const { node, widget } = createNodeWithSeed(subgraph)

    const options = getExtraOptionsForWidget(node, widget)

    expect(options.map((o) => o.content)).toEqual(
      expect.arrayContaining([expect.stringMatching(/Promote Widget: seed$/)])
    )
  })

  it('adds no promotion option on the root graph', () => {
    const { node, widget } = createNodeWithSeed(graph)

    const options = getExtraOptionsForWidget(node, widget)

    expect(options.map((o) => o.content)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/Promote Widget/)])
    )
  })
})

describe('useLitegraphService() canvas view', () => {
  beforeEach(() => {
    useCanvasStore().canvas = app.canvas
    vi.mocked(useCanvasStore().getCanvas).mockImplementation(() => app.canvas)
  })

  it('resetView returns the canvas to scale 1 at the origin', () => {
    app.canvas.ds.scale = 2.5
    app.canvas.ds.offset = [100, 200]

    useLitegraphService().resetView()

    expect(app.canvas.ds.scale).toBe(1)
    expect(app.canvas.ds.offset).toEqual([0, 0])
  })

  it('fitView brings a far-away node into the visible area', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Far')
    node.pos = [5000, 5000]
    node.size = [200, 100]
    graph.add(node)
    app.canvas.graph = graph
    app.canvas.ds.scale = 1
    app.canvas.ds.offset = [0, 0]

    useLitegraphService().fitView()
    app.canvas.ds.computeVisibleArea(undefined)

    const [x, y, w, h] = app.canvas.ds.visible_area
    expect(x).toBeLessThanOrEqual(5000)
    expect(y).toBeLessThanOrEqual(5000)
    expect(x + w).toBeGreaterThanOrEqual(5200)
    expect(y + h).toBeGreaterThanOrEqual(5100)
  })

  it('fitView leaves the view alone when the graph is empty', () => {
    app.canvas.graph = new LGraph()
    app.canvas.ds.scale = 1.5
    app.canvas.ds.offset = [12, 34]

    useLitegraphService().fitView()

    expect(app.canvas.ds.scale).toBe(1.5)
    expect(app.canvas.ds.offset).toEqual([12, 34])
  })
})
