import { createMockCanvas } from '@comfyorg/litegraph/__fixtures__/canvasTestUtils'
import { createTestLink } from '@comfyorg/litegraph/__fixtures__/litegraphTestUtils'
import { LGraph, LGraphGroup, LGraphNode } from '@comfyorg/litegraph/litegraph'
import { createTestSubgraph } from '@comfyorg/litegraph/subgraph/__fixtures__/subgraphHelpers'
import { describe, expect, it } from 'vitest'

import { createSmartGuidesProvider } from './dragSnapSession'
import type { SmartGuidesConfig } from './dragSnapSession'

const defaults: SmartGuidesConfig = {
  enabled: true,
  edges: true,
  wires: true,
  spacing: true,
  distance: 8,
  gap: 0,
}

const wiresOnly = { ...defaults, edges: false, spacing: false }

function providerWith(config: SmartGuidesConfig) {
  return createSmartGuidesProvider(() => config)
}

const free = { snapToGrid: false }

function canvasFor(graph: LGraph, scale = 1) {
  return createMockCanvas({
    graph,
    ds: { scale },
    visible_area: new Float32Array([-1000, -1000, 3000, 3000]),
  })
}

function routedGraph() {
  const graph = new LGraph()
  const source = new LGraphNode('Source')
  source.pos = [0, 100]
  source.size = [150, 60]
  source.addOutput('out', 'STRING')
  graph.add(source)

  const target = new LGraphNode('Target')
  target.pos = [600, 900]
  target.size = [150, 60]
  target.addInput('in', 'STRING')
  graph.add(target)

  for (const node of [source, target]) node.updateArea()

  const link = createTestLink(graph, source, 0, target, 0)
  const reroute = graph.createReroute([300, source.getOutputPos(0)[1]], link)
  if (!reroute) throw new Error('Failed to create reroute')
  return { canvas: canvasFor(graph), source, reroute }
}

function groupScene() {
  const graph = new LGraph()
  const group = new LGraphGroup('G')
  group.pos = [0, 0]
  group.size = [400, 400]
  graph.add(group)

  const otherGroup = new LGraphGroup('Other')
  otherGroup.pos = [2000, 2000]
  otherGroup.size = [300, 250]
  graph.add(otherGroup)

  const child = new LGraphNode('Child')
  child.pos = [50, 100]
  child.size = [150, 60]
  child.addInput('in', 'STRING')
  graph.add(child)

  const dragged = new LGraphNode('Dragged')
  dragged.pos = [600, 105]
  dragged.size = [150, 60]
  dragged.addOutput('out', 'STRING')
  graph.add(dragged)

  const outside = new LGraphNode('Outside')
  outside.pos = [-400, 103]
  outside.size = [150, 60]
  outside.addOutput('out', 'STRING')
  graph.add(outside)

  for (const node of [child, dragged, outside]) node.updateArea()
  group.recomputeInsideNodes()
  return { graph, group, child, dragged, outside, canvas: canvasFor(graph) }
}

function subgraphScene(side: 'input' | 'output') {
  const slot = [{ name: 'io', type: 'STRING' }]
  const subgraph = createTestSubgraph(
    side === 'input' ? { inputs: slot } : { outputs: slot },
  )
  const bar = side === 'input' ? subgraph.inputNode : subgraph.outputNode
  bar.pos = [0, 0]
  bar.arrange()

  const wired = new LGraphNode('Wired')
  wired.size = [150, 60]
  subgraph.add(wired)
  if (side === 'input') {
    wired.addInput('in', 'STRING')
    subgraph.inputNode.slots[0].connect(wired.inputs[0], wired)
  } else {
    wired.addOutput('out', 'STRING')
    subgraph.outputNode.slots[0].connect(wired.outputs[0], wired)
  }
  const wiredSlotY = () =>
    (side === 'input' ? wired.getInputPos(0) : wired.getOutputPos(0))[1]

  const neighbor = new LGraphNode('Neighbour')
  neighbor.pos = [-400, bar.boundingRect[1] + 3]
  neighbor.size = [150, 60]
  subgraph.add(neighbor)

  function placeWired(slotOffset: number) {
    wired.pos = [600, 0]
    wired.updateArea()
    wired.pos = [600, bar.slots[0].pos[1] - wiredSlotY() + slotOffset]
    wired.updateArea()
  }
  return { bar, placeWired, canvas: canvasFor(subgraph) }
}

describe.for(['input', 'output'] as const)('a subgraph %s bar', (side) => {
  it('snaps to straighten its wire', () => {
    const { canvas, bar, placeWired } = subgraphScene(side)
    placeWired(250)
    const snap = providerWith(defaults).move(canvas, [bar])
    expect(snap?.offset({ x: 0, y: 246 }, free).y).toBe(250)
  })

  it('does not snap to node edges', () => {
    const { canvas, bar, placeWired } = subgraphScene(side)
    placeWired(500)
    const snap = providerWith(defaults).move(canvas, [bar])
    expect(snap?.offset({ x: 0, y: 0 }, free).y).toBe(0)
  })

  it.for(['panel', 'node'] as const)(
    'repeats a 30 px horizontal gap when dragging the %s',
    (dragged) => {
      const subgraph = createTestSubgraph({})
      const bar = side === 'input' ? subgraph.inputNode : subgraph.outputNode
      const other = side === 'input' ? subgraph.outputNode : subgraph.inputNode
      other.pos = [4000, 4000]
      bar.pos = [0, 0]
      bar.arrange()
      const [x, y, width] = bar.boundingRect
      const first = new LGraphNode('First')
      const second = new LGraphNode('Second')
      first.pos = [x + width + 30, y]
      second.pos = [first.pos[0] + 150 + 30, y]
      for (const node of [first, second]) {
        node.size = [150, 60]
        subgraph.add(node)
        node.updateArea()
      }

      const item = dragged === 'panel' ? bar : second
      const canvas = canvasFor(subgraph)
      const snap = providerWith(defaults).move(canvas, [item])
      expect(snap?.offset({ x: 4, y: 0 }, free).x).toBe(0)
      const unsnapped = providerWith({ ...defaults, spacing: false }).move(
        canvas,
        [item],
      )
      expect(unsnapped?.offset({ x: 4, y: 0 }, free).x).toBe(4)
    },
  )
})

describe('createSmartGuidesProvider move', () => {
  it('snaps a node to straighten its wire to a fixed reroute', () => {
    const { canvas, source } = routedGraph()
    const snap = providerWith(defaults).move(canvas, [source])
    expect(snap?.offset({ x: 0, y: 5 }, free).y).toBe(0)
  })

  it('ignores the wire to a reroute that moves with the node', () => {
    const { canvas, source, reroute } = routedGraph()
    const snap = providerWith(defaults).move(canvas, [source, reroute])
    expect(snap?.offset({ x: 0, y: 5 }, free).y).toBe(5)
  })

  it('leaves the offset alone while grid snapping is held', () => {
    const { canvas, source } = routedGraph()
    const snap = providerWith(defaults).move(canvas, [source])
    expect(snap?.offset({ x: 0, y: 5 }, { snapToGrid: true }).y).toBe(5)
  })

  it('measures the snap distance in screen pixels', () => {
    const { canvas, source } = routedGraph()
    canvas.ds.scale = 2
    const snap = providerWith(defaults).move(canvas, [source])
    expect(snap?.offset({ x: 0, y: 5 }, free).y).toBe(5)
    expect(snap?.offset({ x: 0, y: 3 }, free).y).toBe(0)
  })

  it('does not snap when disabled', () => {
    const { canvas, source } = routedGraph()
    expect(
      providerWith({ ...defaults, enabled: false }).move(canvas, [source]),
    ).toBeUndefined()
  })

  it('treats the children of a group dragged without them as fixed targets', () => {
    const { graph, group, child, dragged, canvas } = groupScene()
    createTestLink(graph, dragged, 0, child, 0)
    const snap = providerWith(wiresOnly).move(canvas, [dragged, group])
    expect(snap?.offset({ x: 0, y: 0 }, free).y).toBe(-5)
  })

  it('ignores wires between stationary nodes when only the group moves', () => {
    const { graph, group, child, dragged, outside, canvas } = groupScene()
    createTestLink(graph, outside, 0, child, 0)
    const snap = providerWith(wiresOnly).move(canvas, [dragged, group])
    expect(snap?.offset({ x: 0, y: 0 }, free).y).toBe(0)
  })
})

describe('createSmartGuidesProvider resize', () => {
  it('snaps a resized group edge to a node inside it', () => {
    const { group, canvas } = groupScene()
    const snap = providerWith(defaults).resize(canvas, group)
    const out = snap?.resize({ x: 0, y: 0, width: 205, height: 400 }, 'SE', {
      ...free,
      min: { width: 0, height: 0 },
    })
    expect(out?.width).toBe(200)
  })

  it.for([
    {
      name: 'a group matches another group',
      resized: 'group',
      bounds: { x: 0, y: 0, width: 297, height: 400 },
      width: 300,
    },
    {
      name: 'a group ignores a node',
      resized: 'group',
      bounds: { x: 0, y: 0, width: 152, height: 400 },
      width: 152,
    },
    {
      name: 'a node matches another node',
      resized: 'dragged',
      bounds: { x: 600, y: 105, width: 147, height: 60 },
      width: 150,
    },
    {
      name: 'a node ignores a group',
      resized: 'dragged',
      bounds: { x: 600, y: 105, width: 297, height: 60 },
      width: 297,
    },
  ] as const)(
    'matches widths of its own kind only: $name',
    ({ resized, bounds, width }) => {
      const scene = groupScene()
      const snap = providerWith(defaults).resize(scene.canvas, scene[resized])
      const out = snap?.resize(bounds, 'SE', {
        ...free,
        min: { width: 0, height: 0 },
      })
      expect(out?.width).toBe(width)
    },
  )
})
