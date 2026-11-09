import { CanvasItem } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { renameNamedLinks } from '@/core/graph/namedOutputs/namedOutputs'
import {
  nameFieldValue,
  submitNameField,
} from '@/core/graph/namedOutputs/nameField'
import { useNameFieldStore } from '@/core/graph/namedOutputs/nameFieldStore'
import {
  BADGE_GAP,
  queryLinkBadgeAtPoint,
} from '@/lib/litegraph/src/canvas/linkBadges'
import {
  clearRootLinkHideTransitions,
  startLinkHideTransitions,
} from '@/lib/litegraph/src/canvas/linkHideTransition'
import {
  clearRootLinkReveals,
  isLinkRevealed,
  setRevealedLinks,
} from '@/lib/litegraph/src/canvas/linkRevealState'
import {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  LiteGraph,
} from '@/lib/litegraph/src/litegraph'
import type { CanvasPointerEvent } from '@/lib/litegraph/src/litegraph'
import type { LLink } from '@/lib/litegraph/src/LLink'
import { createTestSubgraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas,
} from '@/utils/__tests__/canvasTestUtils'
import { createTestLink } from '@/utils/__tests__/litegraphTestUtils'

vi.mock(import('@/renderer/core/layout/store/layoutStore'))

function createMockCtx(): CanvasRenderingContext2D {
  return createMockCanvasRenderingContext2D({
    translate: vi.fn(),
    scale: vi.fn(),
    drawImage: vi.fn(),
    fillText: vi.fn(),
    measureText: vi
      .fn()
      .mockReturnValue({ width: 50, actualBoundingBoxAscent: 8 }),
    closePath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    setTransform: vi.fn(),
    roundRect: vi.fn(),
    getTransform: vi
      .fn()
      .mockReturnValue({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    createLinearGradient: vi.fn().mockReturnValue({
      addColorStop: vi.fn(),
    }),
    bezierCurveTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    isPointInStroke: vi.fn().mockReturnValue(false),
    globalAlpha: 1,
    textAlign: 'left' as CanvasTextAlign,
    textBaseline: 'alphabetic' as CanvasTextBaseline,
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    imageSmoothingEnabled: true,
  })
}

describe('drawConnections', () => {
  let graph: LGraph
  let canvas: LGraphCanvas
  let canvasElement: HTMLCanvasElement

  beforeEach(() => {
    canvasElement = document.createElement('canvas')
    canvasElement.width = 800
    canvasElement.height = 600
    canvasElement.getContext = vi.fn().mockReturnValue(createMockCtx())
    canvasElement.getBoundingClientRect = vi.fn().mockReturnValue({
      left: 0,
      top: 0,
      width: 800,
      height: 600,
    })

    graph = new LGraph()
    canvas = new LGraphCanvas(canvasElement, graph, {
      skip_render: true,
    })
    Object.defineProperty(canvas.ctx, 'canvas', { value: canvasElement })
    canvas.bgctx = createMockCtx()
    Object.defineProperty(canvas.bgctx, 'canvas', { value: canvas.bgcanvas })

    LiteGraph.vueNodesMode = false
    vi.mocked(layoutStore.getNodeLayout).mockReturnValue(null)
  })

  afterEach(() => {
    LiteGraph.vueNodesMode = false
  })

  it('arranges widget-input slots before rendering links', () => {
    const sourceNode = new LGraphNode('Source')
    sourceNode.pos = [0, 100]
    sourceNode.size = [150, 60]
    sourceNode.addOutput('out', 'STRING')
    graph.add(sourceNode)

    const targetNode = new LGraphNode('Target')
    targetNode.pos = [300, 100]
    targetNode.size = [200, 120]
    const widget = targetNode.addWidget('text', 'value', '', null)
    const input = targetNode.addInput('value', 'STRING')
    input.widget = { name: 'value' }
    graph.add(targetNode)

    createTestLink(graph, sourceNode, 0, targetNode, 0)

    // Before drawConnections, input.pos should not be set
    expect(input.pos).toBeUndefined()

    canvas.drawConnections(createMockCtx())

    // After drawConnections, input.pos should be set to the widget row
    expect(input.pos).toBeDefined()
    expect(input.pos![1]).toBeGreaterThan(0)

    const offset = LiteGraph.NODE_SLOT_HEIGHT * 0.5
    expect(input.pos![1]).toBe(widget.y + offset)
  })

  it('clears the pass link render context when the pass throws', () => {
    const node = new LGraphNode('Throws')
    node.addWidget('text', 'value', '', null)
    node.addInput('value', 'STRING').widget = { name: 'value' }
    node.arrange = () => {
      throw new Error('arrange failed')
    }
    graph.add(node)

    expect(() => canvas.drawConnections(createMockCtx())).toThrow(
      'arrange failed',
    )

    expect(canvas['_passLinkRenderContext']).toBeNull()
  })

  it('does not re-arrange nodes whose widget-input slots already have positions', () => {
    const sourceNode = new LGraphNode('Source')
    sourceNode.pos = [0, 100]
    sourceNode.size = [150, 60]
    sourceNode.addOutput('out', 'STRING')
    graph.add(sourceNode)

    const targetNode = new LGraphNode('Target')
    targetNode.pos = [300, 100]
    targetNode.size = [200, 120]
    targetNode.addWidget('text', 'value', '', null)
    const input = targetNode.addInput('value', 'STRING')
    input.widget = { name: 'value' }
    graph.add(targetNode)

    createTestLink(graph, sourceNode, 0, targetNode, 0)

    // Pre-arrange so input.pos is already set
    targetNode._setConcreteSlots()
    targetNode.arrange()
    expect(input.pos).toBeDefined()

    const arrangeSpy = vi.spyOn(targetNode, 'arrange')

    canvas.drawConnections(createMockCtx())

    expect(arrangeSpy).not.toHaveBeenCalled()
  })

  it('preserves target z-order for standalone and both-layer draws', () => {
    const sourceNode = new LGraphNode('Source')
    sourceNode.pos = [100, 100]
    sourceNode.addOutput('out', 'STRING')
    graph.add(sourceNode)

    const firstTarget = new LGraphNode('First target')
    firstTarget.pos = [300, 100]
    firstTarget.addInput('in', 'STRING')
    graph.add(firstTarget)

    const secondTarget = new LGraphNode('Second target')
    secondTarget.pos = [300, 200]
    secondTarget.addInput('in', 'STRING')
    graph.add(secondTarget)

    const secondLink = createTestLink(graph, sourceNode, 0, secondTarget, 0)
    const firstLink = createTestLink(graph, sourceNode, 0, firstTarget, 0)
    vi.mocked(layoutStore.getNodeLayout).mockImplementation(
      (_graphId, nodeId) => ({
        id: nodeId,
        position: { x: 0, y: 0 },
        size: { width: 100, height: 100 },
        zIndex: nodeId === firstTarget.id ? 2 : 1,
        visible: true,
        bounds: { x: 0, y: 0, width: 100, height: 100 },
      }),
    )
    canvas.visible_area[2] = 800
    canvas.visible_area[3] = 600
    vi.spyOn(canvas, 'renderLink').mockImplementation(() => {})

    canvas.drawConnections(createMockCtx())

    expect([...canvas.renderedPaths]).toEqual([secondLink, firstLink])

    canvas.draw(true, true)

    expect([...canvas.renderedPaths]).toEqual([secondLink, firstLink])
  })

  it('uses the new graph render order when a render callback swaps graphs', () => {
    const oldSource = new LGraphNode('Old source')
    oldSource.addOutput('out', 'STRING')
    graph.add(oldSource)
    const oldTarget = new LGraphNode('Old target')
    oldTarget.addInput('in', 'STRING')
    graph.add(oldTarget)
    createTestLink(graph, oldSource, 0, oldTarget, 0)

    const newGraph = new LGraph()
    const newSource = new LGraphNode('New source')
    newSource.addOutput('out', 'STRING')
    newGraph.add(newSource)
    const newTarget = new LGraphNode('New target')
    newTarget.addInput('in', 'STRING')
    newGraph.add(newTarget)
    createTestLink(newGraph, newSource, 0, newTarget, 0)

    const oldTargetPosition = vi.spyOn(oldTarget, 'getInputPos')
    const newTargetPosition = vi.spyOn(newTarget, 'getInputPos')
    vi.spyOn(canvas, 'renderLink').mockImplementation(() => {})
    const drawNode = vi.spyOn(canvas, 'drawNode').mockImplementation(() => {})
    canvas.bgcanvas = canvas.canvas
    canvas.bgctx = canvas.ctx
    canvas.visible_area.set([0, 0, 800, 600])
    canvas.onRenderBackground = () => {
      canvas.setGraph(newGraph)
      return false
    }

    canvas.draw(true, true)

    expect(oldTargetPosition).not.toHaveBeenCalled()
    expect(newTargetPosition).toHaveBeenCalled()
    expect(drawNode.mock.calls.map(([node]) => node)).toEqual([
      newSource,
      newTarget,
    ])
  })

  it('defers a graph swap in onRender until its background can be drawn', () => {
    const oldSource = new LGraphNode('Old source')
    oldSource.addOutput('out', 'STRING')
    graph.add(oldSource)
    const oldTarget = new LGraphNode('Old target')
    oldTarget.addInput('in', 'STRING')
    graph.add(oldTarget)
    createTestLink(graph, oldSource, 0, oldTarget, 0)

    const newGraph = new LGraph()
    const newSource = new LGraphNode('New source')
    newSource.addOutput('out', 'STRING')
    newGraph.add(newSource)
    const newTarget = new LGraphNode('New target')
    newTarget.addInput('in', 'STRING')
    newGraph.add(newTarget)
    createTestLink(newGraph, newSource, 0, newTarget, 0)
    const oldTargetPosition = vi.spyOn(oldTarget, 'getInputPos')
    const newTargetPosition = vi.spyOn(newTarget, 'getInputPos')
    vi.spyOn(canvas, 'renderLink').mockImplementation(() => {})
    const drawNode = vi.spyOn(canvas, 'drawNode').mockImplementation(() => {})
    canvas.visible_area.set([0, 0, 800, 600])
    canvas.onRender = () => canvas.setGraph(newGraph)

    canvas.draw(true, true)

    expect(oldTargetPosition).toHaveBeenCalled()
    expect(newTargetPosition).not.toHaveBeenCalled()
    expect(drawNode).not.toHaveBeenCalled()

    oldTargetPosition.mockClear()
    drawNode.mockClear()
    canvas.draw(true, true)

    expect(oldTargetPosition).not.toHaveBeenCalled()
    expect(newTargetPosition).toHaveBeenCalled()
    expect(drawNode.mock.calls.map(([node]) => node)).toEqual([
      newSource,
      newTarget,
    ])
  })

  it('rejects a cached render order from a replaced graph', () => {
    const oldSource = new LGraphNode('Old source')
    oldSource.id = toNodeId(1)
    oldSource.addOutput('out', 'STRING')
    graph.add(oldSource)
    const oldTarget = new LGraphNode('Old target')
    oldTarget.id = toNodeId(2)
    oldTarget.addInput('in', 'STRING')
    graph.add(oldTarget)
    createTestLink(graph, oldSource, 0, oldTarget, 0)

    const newGraph = new LGraph()
    const newSource = new LGraphNode('New source')
    newSource.id = toNodeId(1)
    newSource.addOutput('out', 'STRING')
    newGraph.add(newSource)
    const newTarget = new LGraphNode('New target')
    newTarget.id = toNodeId(2)
    newTarget.addInput('in', 'STRING')
    newGraph.add(newTarget)
    createTestLink(newGraph, newSource, 0, newTarget, 0)

    const oldTargetPosition = vi.spyOn(oldTarget, 'getInputPos')
    const newTargetPosition = vi.spyOn(newTarget, 'getInputPos')
    vi.spyOn(canvas, 'renderLink').mockImplementation(() => {})
    canvas.setGraph(newGraph)

    canvas.drawConnections(createMockCtx(), [oldSource, oldTarget], graph)

    expect(oldTargetPosition).not.toHaveBeenCalled()
    expect(newTargetPosition).toHaveBeenCalled()
  })

  it.for([245, 500, 1_000])(
    'builds render order once for a both-layer draw at %i nodes',
    { timeout: 10_000 },
    (nodeCount) => {
      for (let index = 0; index < nodeCount; index++) {
        const node = new LGraphNode(`Node ${index}`)
        vi.spyOn(node, 'updateArea').mockImplementation(() => {})
        graph.add(node)
      }
      canvas.visible_area.set([0, 0, 800, 600])
      vi.mocked(layoutStore.getNodeLayout).mockClear()
      const sort = vi.spyOn(Array.prototype, 'sort')

      canvas.draw(true, true)

      expect(layoutStore.getNodeLayout).toHaveBeenCalledTimes(nodeCount)
      expect(
        sort.mock.instances.filter(
          (items) => Array.isArray(items) && items.length === nodeCount,
        ),
      ).toHaveLength(1)
    },
  )

  it('shares render order with same-canvas and links-on-top passes', () => {
    const sourceNode = new LGraphNode('Source')
    sourceNode.addOutput('out', 'STRING')
    graph.add(sourceNode)
    const firstTarget = new LGraphNode('First target')
    firstTarget.addInput('in', 'STRING')
    graph.add(firstTarget)
    const secondTarget = new LGraphNode('Second target')
    secondTarget.addInput('in', 'STRING')
    graph.add(secondTarget)
    const secondLink = createTestLink(graph, sourceNode, 0, secondTarget, 0)
    const firstLink = createTestLink(graph, sourceNode, 0, firstTarget, 0)
    vi.mocked(layoutStore.getNodeLayout).mockImplementation(
      (_graphId, nodeId) => ({
        id: nodeId,
        position: { x: 0, y: 0 },
        size: { width: 100, height: 100 },
        zIndex: nodeId === firstTarget.id ? 2 : 1,
        visible: true,
        bounds: { x: 0, y: 0, width: 100, height: 100 },
      }),
    )
    canvas.bgcanvas = canvas.canvas
    canvas.bgctx = canvas.ctx
    graph.config.links_ontop = true
    canvas.visible_area.set([0, 0, 800, 600])
    vi.mocked(layoutStore.getNodeLayout).mockClear()
    vi.spyOn(canvas, 'renderLink').mockImplementation(() => {})

    canvas.draw(true, true)

    expect(layoutStore.getNodeLayout).toHaveBeenCalledTimes(3)
    expect([...canvas.renderedPaths]).toEqual([secondLink, firstLink])
  })

  it('resolves each connected link once and preserves rendered link identity', () => {
    const source = new LGraphNode('Source')
    source.addOutput('out', 'INT')
    graph.add(source)

    const targets = Array.from({ length: 2 }, (_, index) => {
      const target = new LGraphNode(`Target ${index}`)
      target.addInput('connected', 'INT')
      target.addInput('unconnected', 'INT')
      graph.add(target)
      return target
    })
    const expectedLinks = targets.map((target) =>
      createTestLink(graph, source, 0, target, 0),
    )
    const topologyScan = vi.spyOn(useLinkStore(), 'graphTopologies')
    const resolveLink = vi.spyOn(graph, 'getLink')
    canvas.visible_area.set([0, 0, 800, 600])
    vi.spyOn(canvas, 'renderLink').mockImplementation(() => {})

    canvas.drawConnections(createMockCtx())

    expect(resolveLink).toHaveBeenCalledTimes(2)
    const renderedLinks = [...canvas.renderedPaths]
    expect(renderedLinks).toHaveLength(expectedLinks.length)
    for (const [index, expectedLink] of expectedLinks.entries()) {
      expect(renderedLinks[index]).toBe(expectedLink)
    }

    expect(topologyScan).toHaveBeenCalledWith(graphScopeOf(graph))
  })

  it.for([245, 500, 1_000])(
    'reuses render order across both passes at %i nodes',
    { timeout: 10_000 },
    (nodeCount) => {
      for (let index = 0; index < nodeCount; index++) {
        const node = new LGraphNode(`Node ${index}`)
        vi.spyOn(node, 'updateArea').mockImplementation(() => {})
        graph.add(node)
      }
      canvas.visible_area.set([0, 0, 800, 600])
      vi.mocked(layoutStore.getNodeLayout).mockClear()
      const sort = vi.spyOn(Array.prototype, 'sort')

      canvas.computeVisibleNodes()
      const foregroundLayoutReads = vi.mocked(layoutStore.getNodeLayout).mock
        .calls.length
      const foregroundSorts = sort.mock.calls.length

      canvas.drawConnections(createMockCtx())
      const totalLayoutReads = vi.mocked(layoutStore.getNodeLayout).mock.calls
        .length

      expect(foregroundLayoutReads).toBe(nodeCount)
      expect(totalLayoutReads - foregroundLayoutReads).toBe(0)
      expect(foregroundSorts).toBe(1)
      expect(
        sort.mock.instances.filter(
          (items) => Array.isArray(items) && items.length === nodeCount,
        ),
      ).toHaveLength(1)
    },
  )

  it.for([
    { connectedRatio: 0, fanOut: 1, hiddenEvery: 0 },
    { connectedRatio: 0.25, fanOut: 1, hiddenEvery: 2 },
    { connectedRatio: 1, fanOut: 8, hiddenEvery: 3 },
  ])(
    'resolves each connected link once and preserves rendered link identity at $connectedRatio occupancy and $fanOut fan-out',
    ({ connectedRatio, fanOut, hiddenEvery }) => {
      const nodeCount = 8
      const inputsPerNode = 4
      const targets = Array.from({ length: nodeCount }, (_, nodeIndex) => {
        const target = new LGraphNode(`Target ${nodeIndex}`)
        target.pos = [300, nodeIndex * 80]
        for (let slot = 0; slot < inputsPerNode; slot++) {
          target.addInput(`in ${slot}`, 'INT')
        }
        graph.add(target)
        return target
      })
      const allInputs = targets.flatMap((target) =>
        target.inputs.map((_, slot) => ({ target, slot })),
      )
      const connectedCount = Math.floor(allInputs.length * connectedRatio)
      const sources = Array.from(
        { length: Math.ceil(connectedCount / fanOut) },
        (_, sourceIndex) => {
          const source = new LGraphNode(`Source ${sourceIndex}`)
          source.pos = [0, sourceIndex * 80]
          source.addOutput('out', 'INT')
          graph.add(source)
          return source
        },
      )
      const expectedLinks = allInputs
        .slice(0, connectedCount)
        .map(({ target, slot }, index) =>
          createTestLink(
            graph,
            sources[Math.floor(index / fanOut)],
            0,
            target,
            slot,
          ),
        )

      vi.mocked(layoutStore.getNodeLayout).mockImplementation(
        (_graphId, nodeId) => {
          const nodeIndex = targets.findIndex((node) => node.id === nodeId)
          return {
            id: nodeId,
            position: { x: 0, y: 0 },
            size: { width: 100, height: 100 },
            zIndex: nodeIndex,
            visible:
              !hiddenEvery || nodeIndex < 0 || nodeIndex % hiddenEvery !== 0,
            bounds: { x: 0, y: 0, width: 100, height: 100 },
          }
        },
      )
      const topologyScan = vi.spyOn(useLinkStore(), 'graphTopologies')
      const resolveLink = vi.spyOn(graph, 'getLink')
      canvas.visible_area.set([0, 0, 800, 3_000])
      vi.spyOn(canvas, 'renderLink').mockImplementation(() => {})

      canvas.drawConnections(createMockCtx())

      expect(resolveLink).toHaveBeenCalledTimes(connectedCount)
      expect([...canvas.renderedPaths]).toEqual(expectedLinks)
      expect(topologyScan).toHaveBeenCalledWith(graphScopeOf(graph))
      expect(new Set(expectedLinks.map((link) => link.origin_id)).size).toBe(
        connectedCount ? Math.ceil(connectedCount / fanOut) : 0,
      )

      const compatibilityIds = allInputs.map(
        ({ target, slot }) => target.inputs[slot].link,
      )
      expect(compatibilityIds.filter((id) => id != null)).toEqual(
        expectedLinks.map((link) => link.id),
      )
    },
  )

  it('connects, draws, and serializes without deprecation warnings', () => {
    const sourceNode = new LGraphNode('Source')
    sourceNode.pos = [100, 100]
    sourceNode.addOutput('out', 'STRING')
    graph.add(sourceNode)

    const targetNode = new LGraphNode('Target')
    targetNode.pos = [300, 100]
    targetNode.addInput('in', 'STRING')
    graph.add(targetNode)

    const onWarning = vi.fn()
    const warningCallbacks = vi
      .spyOn(LiteGraph, 'onDeprecationWarning', 'get')
      .mockReturnValue([onWarning])

    try {
      const link = sourceNode.connect(0, targetNode, 0)
      canvas.visible_area.set([0, 0, 800, 600])
      vi.spyOn(canvas, 'renderLink').mockImplementation(() => {})

      canvas.drawConnections(createMockCtx())
      const serialized = graph.serialize()

      expect(link).not.toBeNull()
      expect([...canvas.renderedPaths]).toEqual([link])
      expect(serialized.links).toHaveLength(1)
      expect(onWarning).not.toHaveBeenCalled()
    } finally {
      warningCallbacks.mockRestore()
    }
  })

  it('isolates subgraph rendering from root-graph topology', () => {
    const subgraph = createTestSubgraph({ nodeCount: 2 })
    const [subgraphSource, subgraphTarget] = subgraph.nodes
    const subgraphLink = subgraphSource.connect(0, subgraphTarget, 0)!

    const rootSource = new LGraphNode('Root source')
    rootSource.addOutput('out', '*')
    subgraph.rootGraph.add(rootSource)
    const rootTarget = new LGraphNode('Root target')
    rootTarget.addInput('in', '*')
    subgraph.rootGraph.add(rootTarget)
    const rootLink = rootSource.connect(0, rootTarget, 0)!
    canvas.setGraph(subgraph)
    canvas.visible_area.set([0, 0, 800, 600])
    const topologyScan = vi.spyOn(useLinkStore(), 'graphTopologies')
    vi.spyOn(canvas, 'renderLink').mockImplementation(() => {})
    topologyScan.mockClear()

    canvas.drawConnections(createMockCtx())

    expect([...canvas.renderedPaths]).toEqual([subgraphLink])
    expect(canvas.renderedPaths).not.toContain(rootLink)
    expect(
      new Set(topologyScan.mock.calls.map(([scope]) => scope.owningGraphId))
    ).toEqual(new Set([subgraph.id]))
  })
  it('positions widget-input slots when display name differs from slot.widget.name', () => {
    const sourceNode = new LGraphNode('Source')
    sourceNode.pos = [0, 100]
    sourceNode.size = [150, 60]
    sourceNode.addOutput('out', 'STRING')
    graph.add(sourceNode)

    const targetNode = new LGraphNode('Target')
    targetNode.pos = [300, 100]
    targetNode.size = [200, 120]

    // Widget has a display name that differs from the slot's widget.name
    // (simulates a renamed subgraph label)
    const widget = targetNode.addWidget('text', 'renamed_label', '', null)
    const input = targetNode.addInput('renamed_label', 'STRING')
    input.widget = { name: 'original_name' }

    // Bind the widget as the slot's _widget (preferred over name-map lookup)
    input._widget = widget

    graph.add(targetNode)
    createTestLink(graph, sourceNode, 0, targetNode, 0)

    canvas.drawConnections(createMockCtx())

    expect(input.pos).toBeDefined()
    const offset = LiteGraph.NODE_SLOT_HEIGHT * 0.5
    expect(input.pos![1]).toBe(widget.y + offset)
  })
})

describe('drawConnections hidden links', () => {
  let graph: LGraph
  let canvas: LGraphCanvas

  beforeEach(() => {
    graph = new LGraph()
    canvas = createTestCanvas(graph, createMockCtx())
    canvas.visible_area.set([0, 0, 800, 600])
    LiteGraph.vueNodesMode = false
  })

  afterEach(() => {
    LiteGraph.vueNodesMode = false
    clearRootLinkReveals(graphScopeOf(graph).rootGraphId)
    clearRootLinkHideTransitions(graphScopeOf(graph).rootGraphId)
  })

  function createHiddenLink(sourceId?: string): LLink {
    const sourceNode = new LGraphNode('Source')
    if (sourceId !== undefined) sourceNode.id = toNodeId(sourceId)
    sourceNode.pos = [0, 100]
    sourceNode.size = [150, 60]
    sourceNode.addOutput('out', 'STRING')
    graph.add(sourceNode)

    const targetNode = new LGraphNode('Target')
    targetNode.pos = [300, 100]
    targetNode.size = [150, 60]
    targetNode.addInput('in', 'STRING')
    graph.add(targetNode)

    const link = createTestLink(graph, sourceNode, 0, targetNode, 0)
    useLinkPresentationStore().patch(graphScopeOf(graph), link.id, {
      hidden: true,
    })
    return link
  }

  function outputBadgePoint(link: LLink): Point {
    const source = graph.getNodeById(link.origin_id)
    if (!source) throw new Error('Missing hidden link source node')
    const [x, y] = source.getOutputPos(link.origin_slot)
    return [x + BADGE_GAP + 4, y]
  }

  it('draws two endpoint badges instead of a curve', () => {
    const link = createHiddenLink()

    const ctx = createMockCtx()
    canvas.drawConnections(ctx)

    expect(canvas.renderedPaths.has(link)).toBe(false)
    expect(queryLinkBadgeAtPoint(canvas, ...outputBadgePoint(link))).toBe(
      link.id,
    )
    expect(ctx.fillText).toHaveBeenCalledTimes(2)
  })

  it.for([
    ['10', '2'],
    ['ä', 'z'],
  ])('orders overlapping badges for node IDs %s and %s', ([later, earlier]) => {
    createHiddenLink(later)
    const firstLink = createHiddenLink(earlier)

    canvas.drawConnections(createMockCtx())

    expect(queryLinkBadgeAtPoint(canvas, ...outputBadgePoint(firstLink))).toBe(
      firstLink.id,
    )
  })

  it('keeps offscreen badge rows for stable stacking but skips their paint', () => {
    const link = createHiddenLink()
    const source = graph.getNodeById(link.origin_id)
    const target = graph.getNodeById(link.target_id)
    assert.exists(source, 'Missing hidden link test nodes')
    assert.exists(target, 'Missing hidden link test nodes')
    source.pos = [-1000, -1000]
    target.pos = [-700, -1000]

    const ctx = createMockCtx()
    canvas.drawConnections(ctx)

    expect(queryLinkBadgeAtPoint(canvas, ...outputBadgePoint(link))).toBe(
      link.id,
    )
    expect(ctx.fillText).not.toHaveBeenCalled()
  })

  it('places badges at the rendered sockets when a Vue node overrides its classic socket positions', () => {
    LiteGraph.vueNodesMode = true
    const link = createHiddenLink()
    const source = graph.getNodeById(link.origin_id)
    const target = graph.getNodeById(link.target_id)
    assert.exists(source)
    assert.exists(target)
    target.pos = [600, 100]
    const [outputX, outputY] = source.getOutputPos(link.origin_slot)
    const [inputX, inputY] = target.getInputPos(link.target_slot)
    vi.spyOn(source, 'getOutputPos').mockReturnValue([outputX, outputY + 200])
    vi.spyOn(target, 'getInputPos').mockReturnValue([inputX, inputY + 200])

    canvas.drawConnections(createMockCtx())

    expect(
      queryLinkBadgeAtPoint(canvas, outputX + BADGE_GAP + 4, outputY),
    ).toBe(link.id)
    expect(queryLinkBadgeAtPoint(canvas, inputX - BADGE_GAP - 4, inputY)).toBe(
      link.id,
    )
  })

  it('reveals on badge hover and clears the reveal on canvas leave', () => {
    const link = createHiddenLink()
    canvas.drawConnections(createMockCtx())
    const [badgeX, badgeY] = outputBadgePoint(link)

    canvas.processMouseMove(
      new PointerEvent('pointermove', {
        clientX: badgeX,
        clientY: badgeY,
        isPrimary: false,
      }),
    )

    expect(isLinkRevealed(graphScopeOf(graph).rootGraphId, link.id)).toBe(true)

    canvas.processMouseOut(new PointerEvent('pointerout'))

    expect(isLinkRevealed(graphScopeOf(graph).rootGraphId, link.id)).toBe(false)
  })

  it('reveals every stacked link while the stack is hovered', () => {
    const link = createHiddenLink()
    const source = graph.getNodeById(link.origin_id)
    assert.exists(source)
    const secondTarget = new LGraphNode('Second target')
    secondTarget.pos = [300, 300]
    secondTarget.addInput('in', 'STRING')
    graph.add(secondTarget)
    const stackedLink = createTestLink(graph, source, 0, secondTarget, 0)
    useLinkPresentationStore().patch(graphScopeOf(graph), stackedLink.id, {
      hidden: true,
    })
    canvas.drawConnections(createMockCtx())
    const [badgeX, badgeY] = outputBadgePoint(link)

    canvas.processMouseMove(
      new PointerEvent('pointermove', { clientX: badgeX, clientY: badgeY }),
    )

    const { rootGraphId } = graphScopeOf(graph)
    expect(isLinkRevealed(rootGraphId, link.id)).toBe(true)
    expect(isLinkRevealed(rootGraphId, stackedLink.id)).toBe(true)
  })

  it('clears a badge-hover reveal and invalidates the background on pointer cancel', () => {
    const link = createHiddenLink()
    canvas.drawConnections(createMockCtx())
    const [badgeX, badgeY] = outputBadgePoint(link)
    canvas.processMouseMove(
      new PointerEvent('pointermove', {
        clientX: badgeX,
        clientY: badgeY,
        isPrimary: false,
      }),
    )
    const scope = graphScopeOf(graph)
    expect(isLinkRevealed(scope.rootGraphId, link.id)).toBe(true)
    canvas.dirty_bgcanvas = false

    canvas.processMouseCancel()

    expect(isLinkRevealed(scope.rootGraphId, link.id)).toBe(false)
    expect(canvas.dirty_bgcanvas).toBe(true)
  })

  it('releases the badge-hover reveal after the last badge disappears', () => {
    const link = createHiddenLink()
    canvas.drawConnections(createMockCtx())
    const [badgeX, badgeY] = outputBadgePoint(link)
    canvas.processMouseMove(
      new PointerEvent('pointermove', {
        clientX: badgeX,
        clientY: badgeY,
        isPrimary: false,
      }),
    )
    expect(isLinkRevealed(graphScopeOf(graph).rootGraphId, link.id)).toBe(true)

    useLinkPresentationStore().patch(graphScopeOf(graph), link.id, {
      hidden: false,
    })
    canvas.drawConnections(createMockCtx())
    canvas.processMouseMove(
      new PointerEvent('pointermove', {
        clientX: 500,
        clientY: 500,
        isPrimary: false,
      }),
    )

    expect(isLinkRevealed(graphScopeOf(graph).rootGraphId, link.id)).toBe(false)
  })

  it('does not reveal an occluded badge', () => {
    const link = createHiddenLink()
    canvas.drawConnections(createMockCtx())
    const [badgeX, badgeY] = outputBadgePoint(link)
    const source = graph.getNodeById(link.origin_id)
    assert.exists(source, 'Missing hidden link source node')
    vi.spyOn(graph, 'getNodeOnPos').mockReturnValue(source)

    canvas.processMouseMove(
      new PointerEvent('pointermove', {
        clientX: badgeX,
        clientY: badgeY,
        isPrimary: false,
      }),
    )

    expect(isLinkRevealed(graphScopeOf(graph).rootGraphId, link.id)).toBe(false)
  })

  it.for([
    { renderer: 'legacy', vueNodesMode: false, nodeCursor: true },
    { renderer: 'Vue', vueNodesMode: true, nodeCursor: false },
  ])(
    'sets node hover cursors at a node corner only for $renderer nodes',
    ({ vueNodesMode, nodeCursor }) => {
      LiteGraph.vueNodesMode = vueNodesMode
      const node = new LGraphNode('Node')
      node.pos = [100, 100]
      node.size = [150, 80]
      node.updateArea()
      graph.add(node)
      canvas.visible_nodes = [node]

      canvas.processMouseMove(
        new PointerEvent('pointermove', {
          clientX: 248,
          clientY: 178,
          isPrimary: false,
        }),
      )

      expect(canvas.pointer.resizeDirection !== undefined).toBe(nodeCursor)
      expect((canvas.state.hoveringOver & CanvasItem.Node) !== 0).toBe(
        nodeCursor,
      )
    },
  )

  it('previews the input socket when its label overlaps an output socket', () => {
    const source = new LGraphNode('Source')
    source.pos = [0, 100]
    source.size = [150, 60]
    source.addOutput('out', 'STRING')
    graph.add(source)
    const target = new LGraphNode('Target')
    target.pos = [300, 100]
    target.size = [150, 60]
    target.addInput('a_very_long_input_label_name', 'STRING')
    target.addOutput('out', 'INT')
    target.updateArea()
    graph.add(target)
    canvas.visible_nodes = [source, target]
    canvas.linkConnector.dragNewFromOutput(graph, source, source.outputs[0])

    const [outputX, outputY] = target.getOutputPos(0)
    canvas.processMouseMove(
      new PointerEvent('pointermove', {
        clientX: outputX,
        clientY: outputY,
        isPrimary: false,
      }),
    )

    expect(canvas._highlight_pos).toEqual(target.getInputPos(0))
  })

  it('keeps legacy node hit testing active when badges exist', () => {
    createHiddenLink()
    canvas.drawConnections(createMockCtx())
    const getNodeOnPos = vi.spyOn(graph, 'getNodeOnPos')

    canvas.processMouseMove(
      new PointerEvent('pointermove', {
        clientX: 100,
        clientY: 100,
        isPrimary: false,
      }),
    )

    expect(getNodeOnPos).toHaveBeenCalled()
  })

  it('opens the name field from a badge double-click', () => {
    const link = createHiddenLink()
    canvas.drawConnections(createMockCtx())
    const [badgeX, badgeY] = outputBadgePoint(link)
    const event = new PointerEvent('pointerdown', {
      button: 0,
      clientX: badgeX,
      clientY: badgeY,
      isPrimary: false,
    })

    canvas.processMouseDown(event)
    canvas.pointer.onDoubleClick?.(event as CanvasPointerEvent)

    const target = useNameFieldStore().target
    assert.exists(target)
    expect(target).toMatchObject({ kind: 'links', linkIds: [link.id] })
    expect(nameFieldValue(graph, target)).toBe('')
    submitNameField(canvas, graph, target, 'Checkpoint')
    expect(
      useLinkPresentationStore().getPresentation(graphScopeOf(graph), link.id)
        ?.label,
    ).toBe('Checkpoint')
  })

  it('pans when dragging from a badge', () => {
    const link = createHiddenLink()
    canvas.drawConnections(createMockCtx())
    const [badgeX, badgeY] = outputBadgePoint(link)
    const event = new PointerEvent('pointerdown', {
      button: 0,
      clientX: badgeX,
      clientY: badgeY,
      isPrimary: false,
    })

    canvas.processMouseDown(event)
    canvas.pointer.onDragStart?.(canvas.pointer)

    expect(canvas.dragging_canvas).toBe(true)
    canvas.pointer.finally?.()
    expect(canvas.dragging_canvas).toBe(false)
  })

  it('hides a revealed link when the same graph instance is reset', () => {
    const link = createHiddenLink()
    const scope = graphScopeOf(graph)
    setRevealedLinks(scope.rootGraphId, [link.id], {})
    canvas.drawConnections(createMockCtx())
    expect(canvas.renderedPaths.has(link)).toBe(true)
    canvas.dirty_bgcanvas = false

    canvas.setGraph(graph)
    expect(canvas.dirty_bgcanvas).toBe(true)
    const [clientX, clientY] = outputBadgePoint(link)
    canvas.processMouseMove(
      new PointerEvent('pointermove', { clientX, clientY, isPrimary: false }),
    )
    canvas.drawConnections(createMockCtx())

    expect(isLinkRevealed(scope.rootGraphId, link.id)).toBe(false)
    expect(canvas.renderedPaths.has(link)).toBe(false)
    expect(useLinkPresentationStore().getPresentation(scope, link.id)).toEqual({
      hidden: true,
    })
  })

  it('invalidates revealed links when canvas events are unbound', () => {
    const link = createHiddenLink()
    const scope = graphScopeOf(graph)
    setRevealedLinks(scope.rootGraphId, [link.id], canvas)
    canvas.dirty_bgcanvas = false

    canvas.unbindEvents()

    expect(isLinkRevealed(scope.rootGraphId, link.id)).toBe(false)
    expect(canvas.dirty_bgcanvas).toBe(true)
  })

  it('rebuilds badge hit areas after a same-graph reset without a reveal', () => {
    const link = createHiddenLink()
    canvas.drawConnections(createMockCtx())
    canvas.dirty_bgcanvas = false

    canvas.setGraph(graph)

    expect(canvas.dirty_bgcanvas).toBe(true)
    expect(
      queryLinkBadgeAtPoint(canvas, ...outputBadgePoint(link)),
    ).toBeUndefined()

    canvas.drawConnections(createMockCtx())

    expect(queryLinkBadgeAtPoint(canvas, ...outputBadgePoint(link))).toBe(
      link.id,
    )
  })

  it('clears slot-owned reveals and badge hit areas when the graph changes', () => {
    const link = createHiddenLink()
    canvas.drawConnections(createMockCtx())
    setRevealedLinks(graphScopeOf(graph).rootGraphId, [link.id], {})
    expect(queryLinkBadgeAtPoint(canvas, ...outputBadgePoint(link))).toBe(
      link.id,
    )

    canvas.setGraph(new LGraph())

    expect(isLinkRevealed(graphScopeOf(graph).rootGraphId, link.id)).toBe(false)
    expect(
      queryLinkBadgeAtPoint(canvas, ...outputBadgePoint(link)),
    ).toBeUndefined()
  })

  it('groups output badges by source slot regardless of target node order', () => {
    const sourceNode = new LGraphNode('Source')
    sourceNode.pos = [0, 100]
    sourceNode.size = [150, 80]
    sourceNode.addOutput('image', 'IMAGE')
    sourceNode.addOutput('mask', 'MASK')
    graph.add(sourceNode)

    const firstImageTarget = new LGraphNode('First image target')
    firstImageTarget.pos = [500, 100]
    firstImageTarget.addInput('image', 'IMAGE')
    graph.add(firstImageTarget)
    const firstImageLink = createTestLink(
      graph,
      sourceNode,
      0,
      firstImageTarget,
      0,
    )

    const maskTarget = new LGraphNode('Mask target')
    maskTarget.pos = [500, 200]
    maskTarget.addInput('mask', 'MASK')
    graph.add(maskTarget)
    const maskLink = createTestLink(graph, sourceNode, 1, maskTarget, 0)

    const secondImageTarget = new LGraphNode('Second image target')
    secondImageTarget.pos = [500, 300]
    secondImageTarget.addInput('image', 'IMAGE')
    graph.add(secondImageTarget)
    const secondImageLink = createTestLink(
      graph,
      sourceNode,
      0,
      secondImageTarget,
      0,
    )

    const thirdImageTarget = new LGraphNode('Third image target')
    thirdImageTarget.pos = [500, 400]
    thirdImageTarget.addInput('image', 'IMAGE')
    graph.add(thirdImageTarget)
    const thirdImageLink = createTestLink(
      graph,
      sourceNode,
      0,
      thirdImageTarget,
      0,
    )
    const scope = graphScopeOf(graph)
    const presentationStore = useLinkPresentationStore()
    for (const link of [
      thirdImageLink,
      secondImageLink,
      maskLink,
      firstImageLink,
    ]) {
      presentationStore.patch(scope, link.id, {
        hidden: true,
        label: `link ${link.id}`,
      })
    }

    const ctx = createMockCtx()
    canvas.drawConnections(ctx)

    const outputSocketX = sourceNode.getOutputPos(0)[0]
    const inputSocketX = firstImageTarget.getInputPos(0)[0]
    const outputBadgeLinkIds = vi
      .mocked(ctx.fillText)
      .mock.calls.filter(
        ([, x]) => Math.abs(x - outputSocketX) < Math.abs(x - inputSocketX),
      )
      .sort((first, second) => first[2] - second[2])
      .map(([, x, y]) => queryLinkBadgeAtPoint(canvas, x, y))

    expect(outputBadgeLinkIds).toEqual([
      firstImageLink.id,
      secondImageLink.id,
      thirdImageLink.id,
      maskLink.id,
    ])
  })

  it.for([false, true])(
    'orders both ends by displayed slot position with reversed creation %s',
    (reverseCreation) => {
      const source = new LGraphNode('Source')
      source.pos = [0, 100]
      source.addOutput('upper', 'STRING').pos = [150, 10]
      source.addOutput('lower', 'STRING').pos = [150, 20]
      graph.add(source)
      const target = new LGraphNode('Target')
      target.pos = [400, 100]
      target.addInput('upper', 'STRING').pos = [0, 10]
      target.addInput('lower', 'STRING').pos = [0, 20]
      graph.add(target)

      const slots = reverseCreation ? [1, 0] : [0, 1]
      const links = slots.map((slot) =>
        createTestLink(graph, source, slot, target, 1 - slot),
      )
      const upperOutputLink = links.find((link) => link.origin_slot === 0)
      const upperInputLink = links.find((link) => link.target_slot === 0)
      assert.exists(upperOutputLink, 'Missing crossed links')
      assert.exists(upperInputLink, 'Missing crossed links')
      const scope = graphScopeOf(graph)
      const presentationStore = useLinkPresentationStore()
      for (const link of links.toReversed()) {
        presentationStore.patch(scope, link.id, { hidden: true })
      }

      canvas.drawConnections(createMockCtx())

      expect(queryLinkBadgeAtPoint(canvas, 170, 110)).toBe(upperOutputLink.id)
      expect(queryLinkBadgeAtPoint(canvas, 170, 132)).toBe(upperInputLink.id)
      expect(queryLinkBadgeAtPoint(canvas, 380, 110)).toBe(upperInputLink.id)
      expect(queryLinkBadgeAtPoint(canvas, 380, 132)).toBe(upperOutputLink.id)

      canvas.processMouseMove(
        new PointerEvent('pointermove', {
          clientX: 380,
          clientY: 132,
          isPrimary: false,
        }),
      )
      expect(isLinkRevealed(scope.rootGraphId, upperOutputLink.id)).toBe(true)
      const renderLink = vi.spyOn(canvas, 'renderLink')
      const ctx = createMockCtx()

      canvas.drawConnections(ctx)

      const inputBadge = vi
        .mocked(ctx.roundRect)
        .mock.calls.find(
          ([x, y, width, height]) =>
            x < 380 && x + width > 380 && y < 132 && y + height > 132,
        )
      expect(inputBadge).toBeDefined()
      expect(renderLink).toHaveBeenCalledOnce()
      expect(renderLink.mock.calls[0][2]).toEqual([inputBadge?.[0], 132])
    },
  )

  it('follows widget rows when their input slot indices run in reverse', () => {
    const source = new LGraphNode('Source')
    source.pos = [0, 100]
    source.addOutput('first', 'STRING')
    source.addOutput('second', 'STRING')
    graph.add(source)
    const target = new LGraphNode('Target')
    target.pos = [400, 100]
    const upperWidget = target.addWidget('text', 'upper', '', null)
    upperWidget.computeSize = () => [100, 6]
    const lowerWidget = target.addWidget('text', 'lower', '', null)
    target.addInput('lower', 'STRING').widget = { name: 'lower' }
    target.addInput('upper', 'STRING').widget = { name: 'upper' }
    graph.add(target)
    const lowerLink = createTestLink(graph, source, 0, target, 0)
    const upperLink = createTestLink(graph, source, 1, target, 1)
    const presentationStore = useLinkPresentationStore()
    for (const link of [lowerLink, upperLink]) {
      presentationStore.patch(graphScopeOf(graph), link.id, { hidden: true })
    }

    const ctx = createMockCtx()
    canvas.drawConnections(ctx)

    expect(upperWidget.y).toBeLessThan(lowerWidget.y)
    const [socketX, socketY] = target.getInputPos(1)
    const badgeX = socketX - BADGE_GAP - 4
    expect(queryLinkBadgeAtPoint(canvas, badgeX, socketY)).toBe(upperLink.id)
    expect(queryLinkBadgeAtPoint(canvas, badgeX, socketY + 22)).toBe(
      lowerLink.id,
    )
  })

  it('suppresses reroutes until the full routed link is revealed', () => {
    const link = createHiddenLink()
    const reroute = graph.createReroute([225, 150], link)
    assert.exists(reroute, 'Failed to create hidden link test reroute')
    const drawReroute = vi.spyOn(reroute, 'draw')
    const renderLink = vi.spyOn(canvas, 'renderLink')

    canvas.drawConnections(createMockCtx())

    expect(queryLinkBadgeAtPoint(canvas, ...outputBadgePoint(link))).toBe(
      link.id,
    )
    expect(canvas.renderedPaths.has(link)).toBe(false)
    expect(drawReroute).not.toHaveBeenCalled()
    expect(renderLink).not.toHaveBeenCalled()

    const revealOwner = {}
    setRevealedLinks(graphScopeOf(graph).rootGraphId, [link.id], revealOwner)
    const ctx = createMockCtx()
    canvas.drawConnections(ctx)

    expect(queryLinkBadgeAtPoint(canvas, ...outputBadgePoint(link))).toBe(
      link.id,
    )
    expect(canvas.renderedPaths.has(link)).toBe(true)
    expect(canvas.renderedPaths.has(reroute)).toBe(true)
    expect(drawReroute).toHaveBeenCalledOnce()
    expect(renderLink).toHaveBeenCalledTimes(2)

    const [outputBadge, inputBadge] = vi.mocked(ctx.roundRect).mock.calls
    const outputTip = [
      outputBadge[0] + outputBadge[2],
      outputBadge[1] + outputBadge[3] / 2,
    ]
    const inputTip = [inputBadge[0], inputBadge[1] + inputBadge[3] / 2]
    const firstRender = renderLink.mock.calls[0]
    const lastRender = renderLink.mock.calls.at(-1)
    expect(firstRender[1]).toEqual(outputTip)
    expect(lastRender?.[2]).toEqual(inputTip)
  })

  it.for([
    { name: 'all hidden', hidden: [true, true, true] },
    { name: 'hidden first', hidden: [true, false, false] },
    { name: 'visible first', hidden: [false, true, false] },
    { name: 'all visible', hidden: [false, false, false] },
  ])(
    'draws badge entries and deduplicates shared reroute segments: $name',
    ({ hidden }) => {
      const firstLink = createHiddenLink()
      const source = graph.getNodeById(firstLink.origin_id)
      assert.exists(source, 'Missing source node')
      const firstReroute = graph.createReroute([230, 170], firstLink)
      const lastReroute = graph.createReroute([270, 170], firstLink)
      assert.exists(firstReroute, 'Missing reroutes')
      assert.exists(lastReroute, 'Missing reroutes')
      const links = [firstLink]
      for (const y of [250, 400]) {
        const target = new LGraphNode('Target')
        target.pos = [500, y]
        target.addInput('in', 'STRING')
        graph.add(target)
        const link = createTestLink(graph, source, 0, target, 0)
        link.parentId = lastReroute.id
        links.push(link)
      }
      const scope = graphScopeOf(graph)
      links.forEach((link, index) => {
        const label = `link ${index}`
        if (hidden[index]) {
          useLinkPresentationStore().patch(scope, link.id, { hidden: true })
          renameNamedLinks(canvas, graph, [link.id], label)
        } else
          useLinkPresentationStore().patch(scope, link.id, {
            hidden: false,
            label,
          })
      })
      setRevealedLinks(
        scope.rootGraphId,
        links.map((link) => link.id),
        canvas,
      )
      const renderLink = vi.spyOn(canvas, 'renderLink')
      const ctx = createMockCtx()

      canvas.drawConnections(ctx)

      const expectedStarts: Point[] = vi
        .mocked(ctx.roundRect)
        .mock.calls.filter(([x]) => x < firstReroute.pos[0])
        .map(([x, y, width, height]) => [x + width, y + height / 2])
      expect(expectedStarts).toHaveLength(hidden.filter(Boolean).length)
      if (hidden.includes(false)) expectedStarts.push(source.getOutputPos(0))
      const entryStarts = renderLink.mock.calls
        .filter(([, , end]) => end === firstReroute.pos)
        .map(([, start]) => start)
      expect(entryStarts).toHaveLength(expectedStarts.length)
      expect(entryStarts).toEqual(expect.arrayContaining(expectedStarts))
      expect(
        renderLink.mock.calls.filter(([, , end]) => end === lastReroute.pos),
      ).toHaveLength(1)
    },
  )

  it.for([
    { name: 'hiding link first', hidingIndex: 0 },
    { name: 'visible link first', hidingIndex: 1 },
  ])(
    'snaps a hiding link back without taking a shared reroute: $name',
    ({ hidingIndex }) => {
      const firstLink = createHiddenLink()
      const source = graph.getNodeById(firstLink.origin_id)
      assert.exists(source, 'Missing source node')
      const reroute = graph.createReroute([230, 170], firstLink)
      assert.exists(reroute, 'Missing reroute')
      const target = new LGraphNode('Target')
      target.pos = [500, 250]
      target.addInput('in', 'STRING')
      graph.add(target)
      const secondLink = createTestLink(graph, source, 0, target, 0)
      secondLink.parentId = reroute.id
      const links = [firstLink, secondLink]
      const hiding = links[hidingIndex]
      const visible = links[1 - hidingIndex]
      const scope = graphScopeOf(graph)
      useLinkPresentationStore().patch(scope, visible.id, { hidden: false })
      useLinkPresentationStore().patch(scope, hiding.id, { hidden: true })
      startLinkHideTransitions(
        scope.rootGraphId,
        [hiding.id],
        performance.now(),
      )
      const drawReroute = vi.spyOn(reroute, 'draw')
      const ctx = createMockCtx()

      canvas.drawConnections(ctx)

      expect(canvas.renderedPaths.has(visible)).toBe(true)
      expect(canvas.renderedPaths.has(reroute)).toBe(true)
      expect(canvas.renderedPaths.has(hiding)).toBe(false)
      expect(drawReroute).toHaveBeenCalledOnce()
      expect(ctx.bezierCurveTo).toHaveBeenCalledTimes(6)
      expect(queryLinkBadgeAtPoint(canvas, ...outputBadgePoint(hiding))).toBe(
        hiding.id,
      )
      expect(canvas.dirty_bgcanvas).toBe(true)
    },
  )
})
