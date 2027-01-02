import { beforeEach, describe, expect, test, vi } from 'vitest'

import {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  LiteGraph,
} from '@/lib/litegraph/src/litegraph'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'
import { reloadSerializedGraph } from '@/utils/__tests__/litegraphTestUtils'
import { renameWidget } from '@/utils/widgetUtil'

class ClipTextEncodeLikeNode extends LGraphNode {
  static override title = 'CLIPTextEncodeLike'
  constructor() {
    super('CLIPTextEncodeLike')
    this.serialize_widgets = true
    this.addWidget('text', 'text', 'a cat', null)
    const input = this.addInput('text', 'STRING')
    input.widget = { name: 'text' }
  }
}

describe('renameWidget label persistence via input lookup (regression #13861)', () => {
  beforeEach(() => {
    LiteGraph.registerNodeType(
      'test/CLIPTextEncodeLike',
      ClipTextEncodeLikeNode,
    )
    Object.assign(LiteGraph, {
      NODE_TITLE_HEIGHT: 20,
      NODE_SLOT_HEIGHT: 15,
      NODE_TEXT_SIZE: 14,
      isValidConnection: vi.fn().mockReturnValue(true),
    })
  })

  function addClipNode(graph: LGraph): LGraphNode {
    const node = LiteGraph.createNode('test/CLIPTextEncodeLike')!
    graph.add(node)
    return node
  }

  function createCanvas(graph: LGraph): LGraphCanvas {
    const el = document.createElement('canvas')
    el.width = 800
    el.height = 600
    el.getContext = vi
      .fn()
      .mockReturnValue(createMockCanvasRenderingContext2D())
    el.getBoundingClientRect = vi
      .fn()
      .mockReturnValue({ left: 0, top: 0, width: 800, height: 600 })
    return new LGraphCanvas(el, graph, { skip_render: true })
  }

  test('renameWidget writes the label onto the normal-node backing input', () => {
    const graph = new LGraph()
    const node = addClipNode(graph)
    const widget = node.widgets![0]
    const input = node.inputs[0]

    expect(
      widget.widgetId,
      'this registered widget has a widgetId',
    ).toBeTruthy()
    expect(
      input.widgetId,
      'a normal-node input never gets a widgetId; only subgraph promotion inputs do',
    ).toBeUndefined()
    expect(input.widget?.name).toBe('text')

    renameWidget(widget, node, 'Positive Prompt')

    expect(input.label).toBe('Positive Prompt')
  })

  test('label survives a full graph serialize -> configure round-trip', () => {
    const graph = new LGraph()
    const node = addClipNode(graph)
    renameWidget(node.widgets![0], node, 'Positive Prompt')

    const restored = reloadSerializedGraph(
      graph.serialize(),
      () => new LGraph(),
    )

    const restoredNode = restored.getNodeById(node.id)!
    expect(restoredNode.widgets![0].label).toBe('Positive Prompt')
  })

  test('label survives delete -> undo', () => {
    const graph = new LGraph()
    const node = addClipNode(graph)
    renameWidget(node.widgets![0], node, 'Positive Prompt')

    const undoSnapshot = graph.serialize()
    graph.remove(node)
    expect(graph.getNodeById(node.id)).toBeFalsy()

    const restored = reloadSerializedGraph(undoSnapshot, () => new LGraph())

    expect(restored.getNodeById(node.id)!.widgets![0].label).toBe(
      'Positive Prompt',
    )
  })

  test('clearing a rename reverts the label to its default after round-trip', () => {
    const graph = new LGraph()
    const cleared = addClipNode(graph)
    renameWidget(cleared.widgets![0], cleared, 'Positive Prompt')
    renameWidget(cleared.widgets![0], cleared, '')

    const kept = addClipNode(graph)
    renameWidget(kept.widgets![0], kept, 'Negative Prompt')

    expect(cleared.inputs[0].label).toBeUndefined()

    const restored = reloadSerializedGraph(
      graph.serialize(),
      () => new LGraph(),
    )

    expect(restored.getNodeById(cleared.id)!.widgets![0].label).toBeUndefined()
    expect(restored.getNodeById(kept.id)!.widgets![0].label).toBe(
      'Negative Prompt',
    )
  })

  test('label survives copy -> paste', () => {
    const graph = new LGraph()
    const canvas = createCanvas(graph)
    const node = addClipNode(graph)
    renameWidget(node.widgets![0], node, 'Positive Prompt')

    const pasted = canvas._deserializeItems(canvas._serializeItems([node]), {
      position: [50, 50],
    })!

    const pastedNode = [...pasted.nodes.values()][0]
    expect(pastedNode.widgets![0].label).toBe('Positive Prompt')
  })
})
