import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  LiteGraph,
} from '@/lib/litegraph/src/litegraph'
import { useThemeStore } from '@/platform/theme/themeStore'
import { arrangeChangedNode } from '@/renderer/core/canvas/litegraph/arrangeChangedNode'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import { bindMountedNodeSize } from '@/renderer/core/layout/store/mountedNodeSizes'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'

function widgetAt(node: LGraphNode, index: number): IBaseWidget {
  const widget = node.widgets?.[index]
  assert.exists(widget)
  return widget
}

function createNode(): LGraphNode {
  const node = new LGraphNode('Sampler')
  node.addInput('model', 'MODEL')
  node.addOutput('latent', 'LATENT')
  node.addWidget('number', 'seed', 0, null)
  node.addWidget('number', 'steps', 20, null)
  node.addInput('steps', 'INT').widget = { name: 'steps' }
  new LGraph().add(node)
  node.pos = [100, 100]
  node.size = [200, 300]
  return node
}

function layoutOf(node: LGraphNode) {
  return {
    freeSpace: node.freeWidgetSpace,
    rows: node.widgets?.map(({ y, computedHeight }) => [y, computedHeight]),
    inputs: node.inputs.map(({ pos, boundingRect }) => [
      pos && [...pos],
      [...boundingRect],
    ]),
    outputs: node.outputs.map(({ boundingRect }) => [...boundingRect]),
  }
}

function drawFrames(node: LGraphNode, count: number) {
  for (let frame = 0; frame < count; frame++) arrangeChangedNode(node)
}

function createCanvas(node: LGraphNode): LGraphCanvas {
  const element = document.createElement('canvas')
  element.width = 800
  element.height = 600
  const context = createMockCanvasRenderingContext2D()
  Object.defineProperty(context, 'canvas', { value: element })
  context.drawImage = vi.fn()
  element.getContext = vi.fn().mockReturnValue(context)
  assert.exists(node.graph)
  const canvas = new LGraphCanvas(element, node.graph, { skip_render: true })
  canvas.bgctx = context
  return canvas
}

function panFrames(canvas: LGraphCanvas, count: number) {
  for (let frame = 0; frame < count; frame++) {
    canvas.ds.offset[0] += 1
    canvas.draw(true, true)
  }
}

describe('arrangeChangedNode', () => {
  beforeEach(() => {
    LiteGraph.vueNodesMode = true
    onTestFinished(() => {
      LiteGraph.vueNodesMode = false
    })
  })

  it('does not lay a node out again while nothing about it changes', () => {
    const node = createNode()
    drawFrames(node, 3)
    const settled = layoutOf(node)
    const publishFacts = vi
      .spyOn(useWidgetValueStore(), 'setWidgetRenderFacts')
      .mockClear()

    drawFrames(node, 5)

    expect(publishFacts).not.toHaveBeenCalled()
    expect(layoutOf(node)).toEqual(settled)
  })

  it.for<{ change: string; apply: (node: LGraphNode) => void }>([
    {
      change: 'a widget is added to node.widgets',
      apply: (node) => {
        node.widgets?.unshift({
          name: 'added',
          type: 'custom',
          value: 0,
          options: {},
          y: 0,
        })
      },
    },
    {
      change: 'a widget is removed',
      apply: (node) => node.removeWidget(widgetAt(node, 0)),
    },
    {
      change: 'a widget is hidden',
      apply: (node) => {
        widgetAt(node, 0).hidden = true
      },
    },
    {
      change: 'computeSize starts returning another height',
      apply: (node) => {
        widgetAt(node, 0).computeSize = () => [200, 90]
      },
    },
    {
      change: 'computeLayoutSize starts returning another height',
      apply: (node) => {
        widgetAt(node, 0).computeLayoutSize = () => ({
          minHeight: 120,
          minWidth: 0,
        })
      },
    },
    {
      change: 'node.size is assigned',
      apply: (node) => {
        node.size = [320, 400]
      },
    },
    {
      change: 'node.setSize is called',
      apply: (node) => node.setSize([320, 400]),
    },
    {
      change: 'the node moves',
      apply: (node) => {
        node.pos = [140, 160]
      },
    },
    {
      change: 'widgets_start_y is set',
      apply: (node) => {
        node.widgets_start_y = 70
      },
    },
    {
      change: 'an output is added',
      apply: (node) => {
        node.addOutput('mask', 'MASK')
      },
    },
    {
      change: 'the mounted view reports a larger body',
      apply: (node) => {
        assert.exists(node.graph)
        bindMountedNodeSize(node.graph, node.id, () => {}).report(
          { width: 380, height: 500 },
          false,
        )
      },
    },
    {
      change: 'the mounted view publishes slot anchors',
      apply: (node) => {
        assert.exists(node.graph)
        layoutStore.setDerivedSlotAnchors(node.graph.rootGraph.id, node.id, {
          input: new Map([[0, { x: 7, y: 33 }]]),
          output: new Map([[0, { x: 190, y: 33 }]]),
        })
      },
    },
  ])('lays the node out on the next frame when $change', ({ apply }) => {
    const node = createNode()
    drawFrames(node, 3)
    const before = layoutOf(node)

    apply(node)
    drawFrames(node, 1)
    const drawn = layoutOf(node)
    node._setConcreteSlots()
    node.arrange()

    expect(drawn).not.toEqual(before)
    expect(drawn).toEqual(layoutOf(node))
  })

  it('follows a widget whose computeSize result changes', () => {
    const node = createNode()
    let height = 40
    widgetAt(node, 0).computeSize = () => [200, height]
    drawFrames(node, 3)
    const secondRowY = widgetAt(node, 1).y

    height = 65
    drawFrames(node, 1)

    expect(widgetAt(node, 1).y).toBe(secondRowY + 25)
  })

  it('measures a plain slot that replaces an input', () => {
    const node = createNode()
    drawFrames(node, 3)
    const settled = layoutOf(node)

    node.inputs[0] = {
      name: 'replaced',
      type: 'MODEL',
      link: null,
      boundingRect: [0, 0, 0, 0],
    }
    drawFrames(node, 1)

    expect(layoutOf(node)).toEqual(settled)
  })

  it('restores a row that other code moved after it was drawn', () => {
    const node = createNode()
    drawFrames(node, 3)
    const { y } = widgetAt(node, 1)

    widgetAt(node, 1).y = 999
    drawFrames(node, 1)

    expect(widgetAt(node, 1).y).toBe(y)
  })

  it('restores Vue slot bounds after the classic renderer arranged the node', () => {
    const node = createNode()
    drawFrames(node, 3)
    const vueLayout = layoutOf(node)

    LiteGraph.vueNodesMode = false
    node.arrange()
    expect(layoutOf(node)).not.toEqual(vueLayout)
    LiteGraph.vueNodesMode = true
    drawFrames(node, 1)

    expect(layoutOf(node)).toEqual(vueLayout)
  })

  it('lays the node out again when the theme changes', () => {
    const node = createNode()
    drawFrames(node, 3)
    const publishFacts = vi
      .spyOn(useWidgetValueStore(), 'setWidgetRenderFacts')
      .mockClear()

    useThemeStore().activePresetId = 'light'
    drawFrames(node, 1)

    expect(publishFacts).toHaveBeenCalled()
  })

  it.for([
    'arrange',
    'getInputPos',
    'getOutputPos',
    'getLayoutWidgets',
  ] as const)('calls an extension override of %s on every frame', (method) => {
    const node = createNode()
    const override = vi.fn(node[method].bind(node))
    Object.assign(node, { [method]: override })
    drawFrames(node, 3)
    override.mockClear()

    drawFrames(node, 1)

    expect(override).toHaveBeenCalled()
  })

  it('leaves a collapsed node alone and lays it out once expanded', () => {
    const node = createNode()
    drawFrames(node, 3)
    node.flags.collapsed = true
    widgetAt(node, 0).computeSize = () => [200, 90]
    const collapsed = layoutOf(node)

    drawFrames(node, 1)
    expect(layoutOf(node)).toEqual(collapsed)

    node.flags.collapsed = false
    drawFrames(node, 1)
    expect(widgetAt(node, 0).computedHeight).toBe(
      90 + LiteGraph.NODE_WIDGET_GAP,
    )
  })

  it('keeps the layout of an unchanged node while the camera pans', () => {
    const node = createNode()
    const canvas = createCanvas(node)
    panFrames(canvas, 3)
    const settled = layoutOf(node)
    const publishFacts = vi
      .spyOn(useWidgetValueStore(), 'setWidgetRenderFacts')
      .mockClear()

    panFrames(canvas, 1)

    expect(canvas.visible_nodes).toContain(node)
    expect(publishFacts).not.toHaveBeenCalled()
    expect(layoutOf(node)).toEqual(settled)
  })

  it.for([
    { renderer: 'Vue', vueNodesMode: true },
    { renderer: 'classic', vueNodesMode: false },
  ])(
    'follows a widget that grows while the $renderer canvas pans',
    ({ vueNodesMode }) => {
      LiteGraph.vueNodesMode = vueNodesMode
      const node = createNode()
      const canvas = createCanvas(node)
      let height = 40
      widgetAt(node, 0).computeSize = () => [200, height]
      panFrames(canvas, 3)
      const rowY = widgetAt(node, 1).y

      height = 65
      panFrames(canvas, 1)

      expect(widgetAt(node, 1).y).toBe(rowY + 25)
    },
  )
})
