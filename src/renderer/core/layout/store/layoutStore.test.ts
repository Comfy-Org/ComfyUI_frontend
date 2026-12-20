import { toGroupId } from '@comfyorg/graph-model/groupId'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { toRerouteId } from '@comfyorg/graph-model/rerouteId'
import { createUuidv4 } from '@/utils/uuid'
import type { UUID } from '@/utils/uuid'

import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import { LayoutSource } from '@/renderer/core/layout/types'
import type {
  LayoutChange,
  LayoutOperation,
} from '@/renderer/core/layout/types'
import type { NodeLayout } from '@comfyorg/graph-model/layout'
import type { Bounds } from '@comfyorg/shared-frontend-utils/geometry'

const mockReportError = vi.hoisted(() => vi.fn())
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mockReportError,
}))

const GRAPH = createUuidv4()

describe('layoutStore CRDT operations', () => {
  beforeEach(() => {
    // Clear the store before each test
    layoutStore.resetForTests()
  })
  // Helper to create test node data
  const createTestNode = (id: NodeId): NodeLayout => ({
    id,
    position: { x: 100, y: 100 },
    size: { width: 200, height: 100 },
    zIndex: 0,
    visible: true,
    bounds: { x: 100, y: 100, width: 200, height: 100 },
  })

  it('should create and retrieve nodes', () => {
    const nodeId = toNodeId('test-node-1')
    const layout = createTestNode(nodeId)

    // Create node
    layoutStore.applyOperation({
      type: 'createNode',
      graphId: GRAPH,
      nodeId,
      layout,
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    // Retrieve node
    const nodeRef = layoutStore.getNodeLayoutRef(GRAPH, nodeId)
    expect(nodeRef.value).toEqual(layout)
  })

  it('does not create a node when reading a missing layout', () => {
    const nodeRef = layoutStore.getNodeLayoutRef(GRAPH, toNodeId('missing'))

    expect(nodeRef.value).toBeNull()
    expect(layoutStore.nodeCount).toBe(0)
  })

  it('should move nodes', () => {
    const nodeId = toNodeId('test-node-2')
    const layout = createTestNode(nodeId)

    // Create node first
    layoutStore.applyOperation({
      type: 'createNode',
      graphId: GRAPH,
      nodeId,
      layout,
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    // Move node
    const newPosition = { x: 200, y: 300 }
    layoutStore.applyOperation({
      type: 'moveNode',
      graphId: GRAPH,
      nodeId,
      position: newPosition,
      timestamp: Date.now(),
      source: LayoutSource.Vue,
      actor: 'test',
    })

    // Verify position updated
    const nodeRef = layoutStore.getNodeLayoutRef(GRAPH, nodeId)
    expect(nodeRef.value?.position).toEqual(newPosition)
  })

  it('should resize nodes', () => {
    const nodeId = toNodeId('test-node-3')
    const layout = createTestNode(nodeId)

    // Create node
    layoutStore.applyOperation({
      type: 'createNode',
      graphId: GRAPH,
      nodeId,
      layout,
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    // Resize node
    const newSize = { width: 300, height: 150 }
    layoutStore.applyOperation({
      type: 'resizeNode',
      graphId: GRAPH,
      nodeId,
      size: newSize,
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    // Verify size updated
    const nodeRef = layoutStore.getNodeLayoutRef(GRAPH, nodeId)
    expect(nodeRef.value?.size).toEqual(newSize)
  })

  it('should delete nodes', () => {
    const nodeId = toNodeId('test-node-4')
    const layout = createTestNode(nodeId)

    // Create node
    layoutStore.applyOperation({
      type: 'createNode',
      graphId: GRAPH,
      nodeId,
      layout,
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    // Delete node
    layoutStore.applyOperation({
      type: 'deleteNode',
      graphId: GRAPH,
      nodeId,
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    // Verify node deleted
    const nodeRef = layoutStore.getNodeLayoutRef(GRAPH, nodeId)
    expect(nodeRef.value).toBeNull()
  })

  it('carries the operation source and stamps one session actor', async () => {
    const changes: LayoutChange[] = []
    const unsubscribe = layoutStore.onChange((change) => {
      changes.push(change)
    })

    for (const nodeId of [toNodeId('test-node-5a'), toNodeId('test-node-5b')]) {
      layoutStore.applyOperation({
        type: 'createNode',
        graphId: GRAPH,
        nodeId,
        layout: createTestNode(nodeId),
        timestamp: Date.now(),
        source: LayoutSource.Vue,
      })
    }

    // onChange notifications are deferred to a microtask.
    await vi.waitFor(() => {
      expect(changes.length).toBe(2)
    })

    const [first, second] = changes
    expect(first.source).toBe(LayoutSource.Vue)
    expect(first.operation.actor).toEqual(expect.any(String))
    expect(second.operation.actor).toBe(first.operation.actor)

    unsubscribe()
  })

  it('should only notify node-scoped listeners for their node', async () => {
    const nodeA = toNodeId('scoped-node-a')
    const nodeB = toNodeId('scoped-node-b')
    const layoutA = createTestNode(nodeA)
    const layoutB = createTestNode(nodeB)

    layoutStore.applyOperation({
      type: 'createNode',
      graphId: GRAPH,
      nodeId: nodeA,
      layout: layoutA,
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    layoutStore.applyOperation({
      type: 'createNode',
      graphId: GRAPH,
      nodeId: nodeB,
      layout: layoutB,
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    const scopedChanges: LayoutChange[] = []
    const unsubscribeScoped = layoutStore.onNodeChange(
      GRAPH,
      nodeA,
      (change) => {
        scopedChanges.push(change)
      },
    )

    layoutStore.applyOperation({
      type: 'moveNode',
      graphId: GRAPH,
      nodeId: nodeB,
      position: { x: 400, y: 400 },
      timestamp: Date.now(),
      source: LayoutSource.Vue,
      actor: 'test',
    })

    await vi.waitFor(() => {
      expect(scopedChanges.length).toBe(0)
    })

    layoutStore.applyOperation({
      type: 'moveNode',
      graphId: GRAPH,
      nodeId: nodeA,
      position: { x: 200, y: 250 },
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    await vi.waitFor(() => {
      expect(scopedChanges.length).toBe(1)
    })

    expect(scopedChanges[0].nodeIds).toContain(nodeA)
    unsubscribeScoped()
  })

  it('defers node-scoped and global listeners', async () => {
    const nodeId = toNodeId('dispatch-order-node')
    const layout = createTestNode(nodeId)

    layoutStore.applyOperation({
      type: 'createNode',
      graphId: GRAPH,
      nodeId,
      layout,
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    const callOrder: string[] = []
    const unsubscribeNode = layoutStore.onNodeChange(GRAPH, nodeId, () => {
      callOrder.push('node')
    })
    const unsubscribeGlobal = layoutStore.onChange(() => {
      callOrder.push('global')
    })

    layoutStore.applyOperation({
      type: 'moveNode',
      graphId: GRAPH,
      nodeId,
      position: { x: 320, y: 180 },
      timestamp: Date.now(),
      source: LayoutSource.Vue,
      actor: 'test',
    })

    expect(callOrder).toEqual([])

    await Promise.resolve()

    expect(callOrder).toEqual(['node', 'global'])

    unsubscribeNode()
    unsubscribeGlobal()
  })

  it('reports listener failures by scope and continues fan-out', async () => {
    const nodeId = toNodeId('failing-listener-node')
    const layout = createTestNode(nodeId)

    layoutStore.applyOperation({
      type: 'createNode',
      graphId: GRAPH,
      nodeId,
      layout,
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    const errors = {
      geometry: new Error('geometry listener failed'),
      global: new Error('global listener failed'),
      node: new Error('node listener failed'),
    }
    const listenersBefore = {
      geometry: vi.fn(),
      global: vi.fn(),
      node: vi.fn(),
    }
    const listenersAfter = {
      geometry: vi.fn(),
      global: vi.fn(),
      node: vi.fn(),
    }
    const stopBeforeGeometry = layoutStore.onGeometryChange(
      listenersBefore.geometry,
    )
    const stopFailingGeometry = layoutStore.onGeometryChange(() => {
      throw errors.geometry
    })
    const stopAfterGeometry = layoutStore.onGeometryChange(
      listenersAfter.geometry,
    )
    const stopBeforeGlobal = layoutStore.onChange(listenersBefore.global)
    const stopFailingGlobal = layoutStore.onChange(() => {
      throw errors.global
    })
    const stopAfterGlobal = layoutStore.onChange(listenersAfter.global)
    const stopBeforeNode = layoutStore.onNodeChange(
      GRAPH,
      nodeId,
      listenersBefore.node,
    )
    const stopFailingNode = layoutStore.onNodeChange(GRAPH, nodeId, () => {
      throw errors.node
    })
    const stopAfterNode = layoutStore.onNodeChange(
      GRAPH,
      nodeId,
      listenersAfter.node,
    )
    onTestFinished(() => {
      stopBeforeGeometry()
      stopFailingGeometry()
      stopAfterGeometry()
      stopBeforeGlobal()
      stopFailingGlobal()
      stopAfterGlobal()
      stopBeforeNode()
      stopFailingNode()
      stopAfterNode()
    })

    layoutStore.applyOperation({
      type: 'moveNode',
      graphId: GRAPH,
      nodeId,
      position: { x: 300, y: 200 },
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    await vi.waitFor(() => {
      expect(mockReportError).toHaveBeenCalledTimes(3)
    })

    for (const listener of Object.values(listenersBefore)) {
      expect(listener).toHaveBeenCalledOnce()
    }
    for (const listener of Object.values(listenersAfter)) {
      expect(listener).toHaveBeenCalledOnce()
    }
    for (const scope of ['geometry', 'global', 'node'] as const) {
      expect(mockReportError).toHaveBeenCalledWith(errors[scope], {
        surface: 'platform',
        errorType: 'canvas_layout_listener_failed',
        tags: {
          failure_kind: 'caught_unexpected',
          feature_area: 'canvas',
          operation: 'sync',
          outcome: 'failed',
          listener_scope: scope,
        },
        level: 'error',
      })
    }

    layoutStore.applyOperation({
      type: 'moveNode',
      graphId: GRAPH,
      nodeId,
      position: { x: 400, y: 300 },
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    await vi.waitFor(() => {
      expect(listenersAfter.geometry).toHaveBeenCalledTimes(2)
    })
    expect(mockReportError).toHaveBeenCalledTimes(3)
    for (const listener of Object.values(listenersBefore)) {
      expect(listener).toHaveBeenCalledTimes(2)
    }
    for (const listener of Object.values(listenersAfter)) {
      expect(listener).toHaveBeenCalledTimes(2)
    }
  })

  it('clears node-scoped listeners when the viewed graph changes', () => {
    const nodeId = toNodeId('reinit-node')
    const staleListener = vi.fn()

    layoutStore.onNodeChange(GRAPH, nodeId, staleListener)

    layoutStore.clearViewGeometry()
    layoutStore.applyOperation({
      type: 'createNode',
      graphId: GRAPH,
      nodeId,
      layout: createTestNode(nodeId),
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
    })

    layoutStore.applyOperation({
      type: 'moveNode',
      graphId: GRAPH,
      nodeId,
      position: { x: 10, y: 20 },
      timestamp: Date.now(),
      source: LayoutSource.Vue,
      actor: 'test',
    })

    expect(staleListener).not.toHaveBeenCalled()
  })

  it('defers global listener fan-out until the microtask boundary', async () => {
    const nodeId = toNodeId('global-fanout-node')
    const layout = createTestNode(nodeId)

    layoutStore.applyOperation({
      type: 'createNode',
      graphId: GRAPH,
      nodeId,
      layout,
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    const globalChanges: LayoutChange[] = []
    const unsubscribe = layoutStore.onChange((change) => {
      globalChanges.push(change)
    })

    layoutStore.applyOperation({
      type: 'moveNode',
      graphId: GRAPH,
      nodeId,
      position: { x: 120, y: 110 },
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })
    layoutStore.applyOperation({
      type: 'moveNode',
      graphId: GRAPH,
      nodeId,
      position: { x: 150, y: 140 },
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    expect(globalChanges).toHaveLength(0)

    await Promise.resolve()

    expect(globalChanges).toHaveLength(2)
    expect(globalChanges.map((change) => change.operation.type)).toEqual([
      'moveNode',
      'moveNode',
    ])

    unsubscribe()
  })

  it('should emit change when batch updating node bounds', async () => {
    const nodeId = toNodeId('test-node-6')
    const layout = createTestNode(nodeId)

    layoutStore.applyOperation({
      type: 'createNode',
      graphId: GRAPH,
      nodeId,
      layout,
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    const changes: LayoutChange[] = []
    const unsubscribe = layoutStore.onChange((change) => {
      changes.push(change)
    })

    const newBounds = { x: 40, y: 60, width: 220, height: 120 }
    layoutStore.batchUpdateNodeBounds(GRAPH, [{ nodeId, bounds: newBounds }], {
      source: LayoutSource.Vue,
    })

    // onChange notifications are deferred to a microtask.
    await vi.waitFor(() => {
      expect(changes.length).toBeGreaterThan(0)
      const lastChange = changes[changes.length - 1]
      expect(lastChange.operation.type).toBe('batchUpdateBounds')
    })

    const lastChange = changes[changes.length - 1]
    if (lastChange.operation.type === 'batchUpdateBounds') {
      expect(lastChange.nodeIds).toContain(nodeId)
      expect(lastChange.operation.bounds[nodeId]).toEqual(newBounds)
    }

    const nodeRef = layoutStore.getNodeLayoutRef(GRAPH, nodeId)
    expect(nodeRef.value?.position).toEqual({ x: 40, y: 60 })
    expect(nodeRef.value?.size).toEqual({ width: 220, height: 120 })

    unsubscribe()
  })

  it('normalizes DOM-sourced heights before storing', () => {
    const nodeId = toNodeId('dom-node')
    const layout = createTestNode(nodeId)

    layoutStore.applyOperation({
      type: 'createNode',
      graphId: GRAPH,
      nodeId,
      layout,
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    layoutStore.batchUpdateNodeBounds(
      GRAPH,
      [
        {
          nodeId,
          bounds: {
            x: layout.bounds.x,
            y: layout.bounds.y,
            width: layout.size.width,
            height: layout.size.height + LiteGraph.NODE_TITLE_HEIGHT,
          },
        },
      ],
      { source: LayoutSource.Vue, boundsIncludeTitleHeight: true },
    )

    const nodeRef = layoutStore.getNodeLayoutRef(GRAPH, nodeId)
    expect(nodeRef.value?.size.height).toBe(layout.size.height)
    expect(nodeRef.value?.size.width).toBe(layout.size.width)
    expect(nodeRef.value?.position).toEqual(layout.position)
  })

  it('normalizes very small DOM-sourced heights safely', () => {
    const nodeId = toNodeId('small-dom-node')
    const layout = createTestNode(nodeId)
    layout.size.height = 10

    layoutStore.applyOperation({
      type: 'createNode',
      graphId: GRAPH,
      nodeId,
      layout,
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    layoutStore.batchUpdateNodeBounds(
      GRAPH,
      [
        {
          nodeId,
          bounds: {
            x: layout.bounds.x,
            y: layout.bounds.y,
            width: layout.size.width,
            height: layout.size.height + LiteGraph.NODE_TITLE_HEIGHT,
          },
        },
      ],
      { source: LayoutSource.Vue, boundsIncludeTitleHeight: true },
    )

    const nodeRef = layoutStore.getNodeLayoutRef(GRAPH, nodeId)
    expect(nodeRef.value?.size.height).toBeGreaterThanOrEqual(0)
  })

  it('handles undefined NODE_TITLE_HEIGHT without NaN results', () => {
    const nodeId = toNodeId('undefined-title-height')
    const layout = createTestNode(nodeId)

    layoutStore.applyOperation({
      type: 'createNode',
      graphId: GRAPH,
      nodeId,
      layout,
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    const originalTitleHeightDescriptor = Object.getOwnPropertyDescriptor(
      LiteGraph,
      'NODE_TITLE_HEIGHT',
    )
    Object.defineProperty(LiteGraph, 'NODE_TITLE_HEIGHT', {
      configurable: true,
      value: undefined,
      writable: true,
    })

    try {
      layoutStore.batchUpdateNodeBounds(
        GRAPH,
        [
          {
            nodeId,
            bounds: {
              x: layout.bounds.x,
              y: layout.bounds.y,
              width: layout.size.width,
              height: layout.size.height,
            },
          },
        ],
        { source: LayoutSource.Vue, boundsIncludeTitleHeight: true },
      )

      const nodeRef = layoutStore.getNodeLayoutRef(GRAPH, nodeId)
      expect(nodeRef.value?.size.height).toBe(layout.size.height)
    } finally {
      if (originalTitleHeightDescriptor) {
        Object.defineProperty(
          LiteGraph,
          'NODE_TITLE_HEIGHT',
          originalTitleHeightDescriptor,
        )
      }
    }
  })

  async function batchChange(
    updates: { nodeId: NodeId; bounds: Bounds }[]
  ): Promise<LayoutChange> {
    const changes: LayoutChange[] = []
    const unsubscribe = layoutStore.onChange((change) => changes.push(change))
    layoutStore.batchUpdateNodeBounds(GRAPH, updates, {
      source: LayoutSource.Vue
    })
    await vi.waitFor(() => expect(changes.length).toBeGreaterThan(0))
    unsubscribe()
    return changes[changes.length - 1]
  }

  it('batchUpdateNodeBounds reports no position change for unchanged coordinates', async () => {
    const nodeId = toNodeId('batch-position-unchanged')
    layoutStore.applyOperation({
      type: 'createNode',
      graphId: GRAPH,
      nodeId,
      layout: createTestNode(nodeId),
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test'
    })

    const change = await batchChange([
      { nodeId, bounds: { x: 100, y: 100, width: 200, height: 100 } }
    ])
    expect(change.positionChangedNodeIds).toEqual([])
  })

  it('batchUpdateNodeBounds reports x-only position changes', async () => {
    const nodeId = toNodeId('batch-position-x')
    layoutStore.applyOperation({
      type: 'createNode',
      graphId: GRAPH,
      nodeId,
      layout: createTestNode(nodeId),
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test'
    })

    const change = await batchChange([
      { nodeId, bounds: { x: 150, y: 100, width: 200, height: 100 } }
    ])
    expect(change.positionChangedNodeIds).toContain(nodeId)
    expect(change.sizeChangedNodeIds).toEqual([])
  })

  it('batchUpdateNodeBounds reports y-only position changes', async () => {
    const nodeId = toNodeId('batch-position-y')
    layoutStore.applyOperation({
      type: 'createNode',
      graphId: GRAPH,
      nodeId,
      layout: createTestNode(nodeId),
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test'
    })

    const change = await batchChange([
      { nodeId, bounds: { x: 100, y: 160, width: 200, height: 100 } }
    ])
    expect(change.positionChangedNodeIds).toContain(nodeId)
    expect(change.sizeChangedNodeIds).toEqual([])
  })

  it('batchUpdateNodeBounds excludes position changes for size-only updates', async () => {
    const nodeId = toNodeId('batch-size-only')
    layoutStore.applyOperation({
      type: 'createNode',
      graphId: GRAPH,
      nodeId,
      layout: createTestNode(nodeId),
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test'
    })

    const change = await batchChange([
      { nodeId, bounds: { x: 100, y: 100, width: 260, height: 140 } }
    ])
    expect(change.positionChangedNodeIds).toEqual([])
    expect(change.sizeChangedNodeIds).toContain(nodeId)
  })

  it('batchUpdateNodeBounds reports position and size changes independently', async () => {
    const nodeId = toNodeId('batch-position-and-size')
    layoutStore.applyOperation({
      type: 'createNode',
      graphId: GRAPH,
      nodeId,
      layout: createTestNode(nodeId),
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test'
    })

    const change = await batchChange([
      { nodeId, bounds: { x: 140, y: 150, width: 260, height: 140 } }
    ])
    expect(change.positionChangedNodeIds).toContain(nodeId)
    expect(change.sizeChangedNodeIds).toContain(nodeId)
  })

  it('batchUpdateNodeBounds reports only changed positions in mixed updates', async () => {
    const movedX = toNodeId('batch-mixed-moved-x')
    const resized = toNodeId('batch-mixed-resized')
    const movedY = toNodeId('batch-mixed-moved-y')
    for (const nodeId of [movedX, resized, movedY]) {
      layoutStore.applyOperation({
        type: 'createNode',
        graphId: GRAPH,
        nodeId,
        layout: createTestNode(nodeId),
        timestamp: Date.now(),
        source: LayoutSource.Canvas,
        actor: 'test'
      })
    }

    const change = await batchChange([
      { nodeId: movedX, bounds: { x: 110, y: 100, width: 200, height: 100 } },
      { nodeId: resized, bounds: { x: 100, y: 100, width: 300, height: 100 } },
      { nodeId: movedY, bounds: { x: 100, y: 130, width: 200, height: 100 } }
    ])
    expect(change.positionChangedNodeIds).toEqual([movedX, movedY])
    expect(change.sizeChangedNodeIds).toEqual([resized])
  })
})

describe('reroute layouts outlive an active-graph reseed', () => {
  const GRAPH_ID = createUuidv4()
  const REROUTE = toRerouteId(4242)
  const POSITION = { x: 372, y: 415 }

  function createReroute() {
    layoutStore.applyOperation({
      type: 'createReroute',
      graphId: GRAPH_ID,
      rerouteId: REROUTE,
      position: POSITION,
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })
  }

  it('survives the view change that follows subgraph navigation', () => {
    createReroute()

    layoutStore.clearViewGeometry()

    expect(layoutStore.getRerouteLayout(GRAPH_ID, REROUTE)?.position).toEqual(
      POSITION,
    )
    expect(layoutStore.queryRerouteAtPoint(GRAPH_ID, POSITION)?.id).toBe(
      REROUTE,
    )
  })

  it('drops layout and spatial index together on delete', () => {
    createReroute()

    layoutStore.applyOperation({
      type: 'deleteReroute',
      graphId: GRAPH_ID,
      rerouteId: REROUTE,
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    expect(layoutStore.getRerouteLayout(GRAPH_ID, REROUTE)).toBeNull()
    expect(layoutStore.queryRerouteAtPoint(GRAPH_ID, POSITION)).toBeNull()
  })
})

describe('root-scoped group and reroute layouts', () => {
  const FIRST_GRAPH = createUuidv4()
  const SECOND_GRAPH = createUuidv4()
  const GROUP_ID = toGroupId(77)
  const REROUTE_ID = toRerouteId(88)

  function apply(operation: LayoutOperation): void {
    layoutStore.applyOperation(operation)
  }

  function metadata() {
    return {
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    } as const
  }

  it('isolates colliding local IDs across reads, moves, queries, deletes, and clears', () => {
    for (const [graphId, offset] of [
      [FIRST_GRAPH, 10],
      [SECOND_GRAPH, 100],
    ] as const) {
      apply({
        ...metadata(),
        type: 'createGroup',
        graphId,
        groupId: GROUP_ID,
        layout: {
          id: GROUP_ID,
          position: { x: offset, y: offset },
          size: { width: 40, height: 40 },
        },
      })
      apply({
        ...metadata(),
        type: 'createReroute',
        graphId,
        rerouteId: REROUTE_ID,
        position: { x: offset + 5, y: offset + 5 },
      })
    }

    apply({
      ...metadata(),
      type: 'setGroupBounds',
      graphId: FIRST_GRAPH,
      groupId: GROUP_ID,
      position: { x: 20, y: 30 },
      size: { width: 50, height: 60 },
    })
    apply({
      ...metadata(),
      type: 'moveReroute',
      graphId: FIRST_GRAPH,
      rerouteId: REROUTE_ID,
      position: { x: 25, y: 35 },
    })

    expect(layoutStore.getGroupLayout(FIRST_GRAPH, GROUP_ID)?.position).toEqual(
      { x: 20, y: 30 },
    )
    expect(
      layoutStore.getGroupLayout(SECOND_GRAPH, GROUP_ID)?.position,
    ).toEqual({ x: 100, y: 100 })
    expect(layoutStore.getAllGroups(FIRST_GRAPH).value.size).toBe(1)
    expect(layoutStore.getAllGroups(SECOND_GRAPH).value.size).toBe(1)
    expect(
      layoutStore.getRerouteLayout(FIRST_GRAPH, REROUTE_ID)?.position,
    ).toEqual({ x: 25, y: 35 })
    expect(
      layoutStore.getRerouteLayout(SECOND_GRAPH, REROUTE_ID)?.position,
    ).toEqual({ x: 105, y: 105 })
    expect(
      layoutStore.queryRerouteAtPoint(FIRST_GRAPH, { x: 25, y: 35 })?.id,
    ).toBe(REROUTE_ID)
    expect(
      layoutStore.queryRerouteAtPoint(SECOND_GRAPH, { x: 25, y: 35 }),
    ).toBeNull()

    apply({
      ...metadata(),
      type: 'deleteGroup',
      graphId: FIRST_GRAPH,
      groupId: GROUP_ID,
    })
    apply({
      ...metadata(),
      type: 'deleteReroute',
      graphId: FIRST_GRAPH,
      rerouteId: REROUTE_ID,
    })
    expect(layoutStore.getGroupLayout(FIRST_GRAPH, GROUP_ID)).toBeNull()
    expect(layoutStore.getRerouteLayout(FIRST_GRAPH, REROUTE_ID)).toBeNull()
    expect(layoutStore.getGroupLayout(SECOND_GRAPH, GROUP_ID)).not.toBeNull()
    expect(
      layoutStore.getRerouteLayout(SECOND_GRAPH, REROUTE_ID),
    ).not.toBeNull()
  })
})
describe('root-scoped node layouts', () => {
  const FIRST_GRAPH = createUuidv4()
  const SECOND_GRAPH = createUuidv4()
  const GROUP_ID = toGroupId(3)
  const REROUTE_ID = toRerouteId(4)

  beforeEach(() => {
    layoutStore.resetForTests()
  })

  function seedNode(graphId: UUID, nodeId: NodeId, x: number): void {
    layoutStore.applyOperation({
      type: 'createNode',
      graphId,
      nodeId,
      layout: {
        id: nodeId,
        position: { x, y: 0 },
        size: { width: 10, height: 10 },
        zIndex: 0,
        visible: true,
        bounds: { x, y: 0, width: 10, height: 10 },
      },
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })
  }

  it('isolates colliding node IDs across root graphs', () => {
    const nodeId = toNodeId('1')
    seedNode(FIRST_GRAPH, nodeId, 10)
    seedNode(SECOND_GRAPH, nodeId, 100)
    layoutStore.reportContentSize(FIRST_GRAPH, nodeId, {
      width: 20,
      height: 20,
    })
    layoutStore.reportContentSize(SECOND_GRAPH, nodeId, {
      width: 30,
      height: 30,
    })

    layoutStore.applyOperation({
      type: 'deleteNode',
      graphId: FIRST_GRAPH,
      nodeId,
      timestamp: Date.now(),
      source: LayoutSource.Canvas,
      actor: 'test',
    })

    expect(layoutStore.getNodeLayoutRef(FIRST_GRAPH, nodeId).value).toBeNull()
    expect(layoutStore.contentSizeOf(FIRST_GRAPH, nodeId)).toBeUndefined()
    expect(
      layoutStore.getNodeLayoutRef(SECOND_GRAPH, nodeId).value?.position,
    ).toEqual({ x: 100, y: 0 })
    expect(layoutStore.contentSizeOf(SECOND_GRAPH, nodeId)?.width).toBe(30)
  })

  it('keys nodes whose IDs contain the scope separator', () => {
    const nodeId = toNodeId('sub:7')
    seedNode(FIRST_GRAPH, nodeId, 42)

    expect(
      layoutStore.getNodeLayoutRef(FIRST_GRAPH, nodeId).value?.position,
    ).toEqual({ x: 42, y: 0 })
    expect(layoutStore.getNodeLayoutRef(SECOND_GRAPH, nodeId).value).toBeNull()
  })

  it('clearGraph drops one root graph and leaves the other intact', () => {
    const nodeId = toNodeId('1')
    seedNode(FIRST_GRAPH, nodeId, 10)
    seedNode(SECOND_GRAPH, nodeId, 100)
    layoutStore.reportContentSize(FIRST_GRAPH, nodeId, {
      width: 20,
      height: 20,
    })
    layoutStore.reportContentSize(SECOND_GRAPH, nodeId, {
      width: 30,
      height: 30,
    })
    for (const graphId of [FIRST_GRAPH, SECOND_GRAPH]) {
      layoutStore.updateNodeSlotOffsets(graphId, nodeId, [
        {
          index: 0,
          type: 'input',
          bounds: { x: -5, y: 5, width: 10, height: 10 },
        },
      ])
      layoutStore.setDerivedSlotAnchors(graphId, nodeId, {
        input: new Map([[0, { x: -6, y: 14 }]]),
        output: new Map(),
      })
    }

    for (const graphId of [FIRST_GRAPH, SECOND_GRAPH]) {
      layoutStore.applyOperation({
        type: 'createGroup',
        graphId,
        groupId: GROUP_ID,
        layout: {
          id: GROUP_ID,
          position: { x: 0, y: 0 },
          size: { width: 5, height: 5 },
        },
        timestamp: Date.now(),
        source: LayoutSource.Canvas,
        actor: 'test',
      })
      layoutStore.applyOperation({
        type: 'createReroute',
        graphId,
        rerouteId: REROUTE_ID,
        position: { x: 0, y: 0 },
        timestamp: Date.now(),
        source: LayoutSource.Canvas,
        actor: 'test',
      })
    }

    layoutStore.clearGraph(FIRST_GRAPH)

    expect(layoutStore.getNodeLayoutRef(FIRST_GRAPH, nodeId).value).toBeNull()
    expect(layoutStore.contentSizeOf(FIRST_GRAPH, nodeId)).toBeUndefined()
    expect(
      layoutStore.getSlotBounds(FIRST_GRAPH, nodeId, 0, 'input'),
    ).toBeNull()
    expect(
      layoutStore.derivedSlotAnchorOf(FIRST_GRAPH, nodeId, 0, 'input'),
      'a still-mounted node keeps its anchors through an undo clear',
    ).toEqual({ x: -6, y: 14 })
    expect(layoutStore.getGroupLayout(FIRST_GRAPH, GROUP_ID)).toBeNull()
    expect(layoutStore.getRerouteLayout(FIRST_GRAPH, REROUTE_ID)).toBeNull()

    expect(
      layoutStore.getNodeLayoutRef(SECOND_GRAPH, nodeId).value,
    ).not.toBeNull()
    expect(layoutStore.contentSizeOf(SECOND_GRAPH, nodeId)?.width).toBe(30)
    expect(layoutStore.getSlotBounds(SECOND_GRAPH, nodeId, 0, 'input')).toEqual(
      { x: -5, y: 5, width: 10, height: 10 },
    )
    expect(
      layoutStore.derivedSlotAnchorOf(SECOND_GRAPH, nodeId, 0, 'input'),
    ).toEqual({ x: -6, y: 14 })
    expect(layoutStore.getGroupLayout(SECOND_GRAPH, GROUP_ID)).not.toBeNull()
    expect(
      layoutStore.getRerouteLayout(SECOND_GRAPH, REROUTE_ID),
    ).not.toBeNull()
  })
})

describe('layoutStore link layout updates', () => {
  beforeEach(() => {
    layoutStore.resetForTests()
  })

  const stubPath = () => fromPartial<Path2D>({})
  const baseLink = (path = stubPath()) => ({
    id: toLinkId(1),
    path,
    bounds: { x: 0, y: 0, width: 50, height: 50 },
    centerPos: { x: 25, y: 25 },
    sourceNodeId: toNodeId('a'),
    targetNodeId: toNodeId('b'),
    sourceSlot: 0,
    targetSlot: 0,
  })

  it('updateLinkLayout short-circuits when bounds and centerPos are unchanged', () => {
    layoutStore.updateLinkLayout(toLinkId(1), baseLink())
    const newPath = stubPath()

    layoutStore.updateLinkLayout(toLinkId(1), baseLink(newPath))

    expect(layoutStore.getLinkLayout(toLinkId(1))?.path).toBe(newPath)
  })

  it('updateLinkLayout replaces stored layout when bounds change', () => {
    layoutStore.updateLinkLayout(toLinkId(1), baseLink())
    const moved = {
      ...baseLink(),
      bounds: { x: 10, y: 10, width: 50, height: 50 },
    }

    layoutStore.updateLinkLayout(toLinkId(1), moved)

    expect(layoutStore.getLinkLayout(toLinkId(1))?.bounds.x).toBe(10)
  })

  it('deleteLinkLayout removes the link and its segment layouts', () => {
    layoutStore.updateLinkLayout(toLinkId(1), baseLink())
    layoutStore.updateLinkSegmentLayout(toLinkId(1), null, {
      path: stubPath(),
      bounds: { x: 0, y: 0, width: 5, height: 5 },
      centerPos: { x: 1, y: 1 },
    })

    expect(layoutStore.queryLinkSegmentAtPoint({ x: 1, y: 1 })).toEqual({
      linkId: toLinkId(1),
      rerouteId: null,
    })

    layoutStore.deleteLinkLayout(toLinkId(1))

    expect(layoutStore.getLinkLayout(toLinkId(1))).toBeNull()
    expect(layoutStore.queryLinkSegmentAtPoint({ x: 1, y: 1 })).toBeNull()
  })
})

describe('layoutStore content-size performance contract', () => {
  beforeEach(() => {
    layoutStore.resetForTests()
  })

  it.for([1, 100, 500])(
    'keeps unchanged and changed reports geometry-neutral at %i nodes',
    (count) => {
      const geometryChanged = vi.fn()
      const stop = layoutStore.onGeometryChange(geometryChanged)
      const geometryVersion = layoutStore.geometryVersion
      const nodeGeometryVersion = layoutStore.nodeGeometryVersion

      for (let index = 0; index < count; index++) {
        const nodeId = toNodeId(`content-size-${count}-${index}`)
        layoutStore.reportContentSize(GRAPH, nodeId, {
          width: 240,
          height: 150,
        })
        layoutStore.reportContentSize(GRAPH, nodeId, {
          width: 240,
          height: 150,
        })
        layoutStore.reportContentSize(GRAPH, nodeId, {
          width: 241,
          height: 151,
        })
      }

      expect(layoutStore.geometryVersion).toBe(geometryVersion)
      expect(layoutStore.nodeGeometryVersion).toBe(nodeGeometryVersion)
      expect(geometryChanged).not.toHaveBeenCalled()
      expect(
        layoutStore.contentSizeOf(
          GRAPH,
          toNodeId(`content-size-${count}-${count - 1}`),
        ),
      ).toEqual({ width: 241, height: 151 })
      stop()
    },
  )
})

describe('layoutStore queryLinkSegmentAtPoint DPR threading', () => {
  beforeEach(() => {
    layoutStore.resetForTests()
    layoutStore.updateLinkSegmentLayout(toLinkId(1), null, {
      path: new Path2D(),
      bounds: { x: 0, y: 0, width: 100, height: 100 },
      centerPos: { x: 50, y: 50 },
    })
  })

  function strokeHitOnlyAt(x: number, y: number) {
    return fromPartial<CanvasRenderingContext2D>({
      lineWidth: 17,
      isPointInStroke: (_path: Path2D, hitX: number, hitY: number) =>
        hitX === x && hitY === y,
    })
  }

  it('scales the CSS-space point by the caller-supplied dpr', () => {
    expect(
      layoutStore.queryLinkSegmentAtPoint(
        { x: 50, y: 50 },
        strokeHitOnlyAt(25, 25),
        0.5,
      ),
    ).toEqual({ linkId: toLinkId(1), rerouteId: null })
  })

  it.for([
    {
      name: 'the browser DPR',
      global: 'devicePixelRatio',
      value: 2,
      hitAt: 100,
    },
    {
      name: 'a sub-1 browser DPR clamped to 1',
      global: 'devicePixelRatio',
      value: 0.5,
      hitAt: 50,
    },
    {
      name: 'DPR 1 without a window',
      global: 'window',
      value: undefined,
      hitAt: 50,
    },
  ])('falls back to $name when dpr is omitted', ({ global, value, hitAt }) => {
    vi.stubGlobal(global, value)

    expect(
      layoutStore.queryLinkSegmentAtPoint(
        { x: 50, y: 50 },
        strokeHitOnlyAt(hitAt, hitAt),
      ),
    ).toEqual({ linkId: toLinkId(1), rerouteId: null })
  })
})
