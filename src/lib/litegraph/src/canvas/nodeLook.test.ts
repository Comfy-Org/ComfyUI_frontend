import { beforeEach, describe, expect, it } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { nodeLook } from '@/lib/litegraph/src/canvas/nodeLook'
import { LGraphBadge } from '@/lib/litegraph/src/LGraphBadge'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas
} from '@/utils/__tests__/canvasTestUtils'

function createNode(graph: LGraph): LGraphNode {
  const node = new LGraphNode('Sampler')
  node.pos = [100, 100]
  node.size = [200, 120]
  node.addWidget('number', 'steps', 20, null)
  node.addInput('model', 'MODEL')
  node.addOutput('latent', 'LATENT')
  node.addWidget('text', 'prompt', `${'a'.repeat(16)}X${'z'.repeat(16)}`, null)
  node.badges.push(new LGraphBadge({ text: 'v1', fontSize: 12 }))
  graph.add(node)
  return node
}

describe('nodeLook', () => {
  let graph: LGraph
  let canvas: LGraphCanvas

  beforeEach(() => {
    graph = new LGraph()
    canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
  })

  it('stays the same while nothing drawn on the node changes', () => {
    const node = createNode(graph)
    expect(nodeLook(canvas, node)).toBe(nodeLook(canvas, node))
  })

  it('moving a node does not change its look', () => {
    const node = createNode(graph)
    const before = nodeLook(canvas, node)
    node.pos = [500, 700]
    expect(nodeLook(canvas, node)).toBe(before)
  })

  it.for([
    {
      change: 'a widget value',
      apply: (node: LGraphNode) => {
        node.widgets![0].value = 30
      }
    },
    {
      change: 'the title',
      apply: (node: LGraphNode) => {
        node.title = 'KSampler (fast)'
      }
    },
    {
      change: 'the size',
      apply: (node: LGraphNode) => {
        node.size = [260, 120]
      }
    },
    {
      change: 'the colour',
      apply: (node: LGraphNode) => {
        node.bgcolor = '#335'
      }
    },
    {
      change: 'the mode',
      apply: (node: LGraphNode) => {
        node.mode = 4
      }
    },
    {
      change: 'an input link',
      apply: (node: LGraphNode) => {
        const loader = new LGraphNode('Loader')
        loader.addOutput('model', 'MODEL')
        node.graph?.add(loader)
        loader.connect(0, node, 0)
      }
    },
    {
      change: 'the hovered slot',
      apply: (node: LGraphNode) => {
        node.mouseOver = { inputId: 0 }
      }
    },
    {
      change: 'a new preview image',
      apply: (node: LGraphNode) => {
        const image = new Image()
        image.src = 'http://localhost/view?filename=next.png'
        node.imgs = [image]
      }
    },
    {
      change: 'the selected preview image',
      apply: (node: LGraphNode) => {
        node.imageIndex = 1
      }
    },
    {
      change: 'the middle of a long widget text',
      apply: (node: LGraphNode) => {
        node.widgets![1].value = `${'a'.repeat(16)}Y${'z'.repeat(16)}`
      }
    },
    {
      change: 'a badge font size',
      apply: (node: LGraphNode) => {
        node.badges[0] = new LGraphBadge({ text: 'v1', fontSize: 24 })
      }
    },
    {
      change: 'where a badge centers its text',
      apply: (node: LGraphNode) => {
        node.badges[0] = new LGraphBadge({
          text: 'v1',
          fontSize: 12,
          centerOnCapHeight: true
        })
      }
    },
    {
      change: 'the precision of a number widget',
      apply: (node: LGraphNode) => {
        node.widgets![0].options.precision = 2
      }
    },
    {
      change: 'execution progress',
      apply: (node: LGraphNode) => {
        node.progress = 0.5
      }
    }
  ])('changes with $change', ({ apply }) => {
    const node = createNode(graph)
    const before = nodeLook(canvas, node)
    apply(node)
    expect(nodeLook(canvas, node)).not.toBe(before)
  })

  it.for([
    {
      case: 'a widget value that cannot be serialized',
      apply: (node: LGraphNode) => {
        const cyclic: Record<string, unknown> = {}
        cyclic.self = cyclic
        node.widgets![1].value = cyclic
      }
    },
    {
      case: 'a stroke style that throws',
      apply: (node: LGraphNode) => {
        node.strokeStyles.broken = () => {
          throw new Error('broken stroke')
        }
      }
    },
    {
      case: 'a badge callback that throws',
      apply: (node: LGraphNode) => {
        node.badges.push(() => {
          throw new Error('broken badge')
        })
      }
    }
  ])('has no look, so it is drawn live, with $case', ({ apply }) => {
    const node = createNode(graph)
    apply(node)

    expect(nodeLook(canvas, node)).toBeUndefined()
  })
})
