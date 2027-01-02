import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ReadOnlyRect } from '@comfyorg/shared-frontend-utils/geometry'
import { fromAny } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { markRaw } from 'vue'

import { useSelectedLiteGraphItems } from '@/composables/canvas/useSelectedLiteGraphItems'
import type { Positionable } from '@/lib/litegraph/src/litegraph'
import {
  LGraphEventMode,
  LGraphNode,
  Reroute,
} from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type { NodeId } from '@/renderer/core/layout/types'
import { app } from '@/scripts/app'

vi.mock(import('@/scripts/app'))

const makeNode = (mode: LGraphEventMode, id = 1): LGraphNode => {
  const node = new LGraphNode('Test')
  node.id = toNodeId(id)
  node.mode = mode
  return node
}

const makeSubgraphNode = (
  children: LGraphNode[],
  overrides: { id?: number; mode?: LGraphEventMode } = {},
): LGraphNode =>
  Object.assign(
    makeNode(overrides.mode ?? LGraphEventMode.ALWAYS, overrides.id ?? 1),
    {
      isSubgraphNode: () => true,
      subgraph: { nodes: children },
    },
  )

class MockNode implements Positionable {
  pos: [number, number]
  size: [number, number]
  id: NodeId
  boundingRect: ReadOnlyRect

  constructor(
    pos: [number, number] = [0, 0],
    size: [number, number] = [100, 100],
  ) {
    this.pos = pos
    this.size = size
    this.id = toNodeId('mock-node')
    this.boundingRect = [0, 0, 0, 0]
  }

  move(): void {}
  snapToGrid(_: number): boolean {
    return true
  }
}

function makeReroute(
  pos: [number, number] = [0, 0],
  size: [number, number] = [20, 20],
): Reroute & Positionable {
  const reroute = fromAny<Reroute & Positionable, unknown>(
    Object.create(Reroute.prototype),
  )
  Object.defineProperties(reroute, {
    pos: { value: pos, writable: true },
    size: { value: size, writable: true },
  })
  return reroute
}

describe('useSelectedLiteGraphItems', () => {
  let canvasStore: ReturnType<typeof useCanvasStore>
  let mockCanvas: { selectedItems: Set<Positionable> }

  beforeEach(() => {
    canvasStore = useCanvasStore()
    app.canvas.selected_nodes = {}

    mockCanvas = markRaw({
      selectedItems: new Set<Positionable>(),
    })

    vi.spyOn(canvasStore, 'getCanvas').mockReturnValue(
      mockCanvas as ReturnType<typeof canvasStore.getCanvas>,
    )
    vi.spyOn(canvasStore, 'canvas', 'get').mockReturnValue(
      mockCanvas as ReturnType<typeof canvasStore.getCanvas>,
    )
  })

  describe('isIgnoredItem', () => {
    it('should return true for Reroute instances', () => {
      const { isIgnoredItem } = useSelectedLiteGraphItems()
      const reroute = makeReroute()
      expect(isIgnoredItem(reroute)).toBe(true)
    })

    it('should return false for non-Reroute items', () => {
      const { isIgnoredItem } = useSelectedLiteGraphItems()
      const node = new MockNode()
      expect(isIgnoredItem(node)).toBe(false)
    })
  })

  describe('filterSelectableItems', () => {
    it('should filter out Reroute items', () => {
      const { filterSelectableItems } = useSelectedLiteGraphItems()
      const node1 = new MockNode([0, 0])
      const node2 = new MockNode([100, 100])
      const reroute = makeReroute([50, 50])

      const items = new Set<Positionable>([node1, node2, reroute])
      const filtered = filterSelectableItems(items)

      expect(filtered.size).toBe(2)
      expect(filtered.has(node1)).toBe(true)
      expect(filtered.has(node2)).toBe(true)
      expect(filtered.has(reroute)).toBe(false)
    })

    it('should return empty set when all items are ignored', () => {
      const { filterSelectableItems } = useSelectedLiteGraphItems()
      const reroute1 = makeReroute([0, 0])
      const reroute2 = makeReroute([50, 50])

      const items = new Set<Positionable>([reroute1, reroute2])
      const filtered = filterSelectableItems(items)

      expect(filtered.size).toBe(0)
    })

    it('should handle empty set', () => {
      const { filterSelectableItems } = useSelectedLiteGraphItems()
      const items = new Set<Positionable>()
      const filtered = filterSelectableItems(items)

      expect(filtered.size).toBe(0)
    })
  })

  describe('methods', () => {
    it('getSelectableItems should return only non-ignored items', () => {
      const { getSelectableItems } = useSelectedLiteGraphItems()
      const node1 = new MockNode()
      const node2 = new MockNode()
      const reroute = makeReroute()

      mockCanvas.selectedItems.add(node1)
      mockCanvas.selectedItems.add(node2)
      mockCanvas.selectedItems.add(reroute)

      const selectableItems = getSelectableItems()
      expect(selectableItems.size).toBe(2)
      expect(selectableItems.has(node1)).toBe(true)
      expect(selectableItems.has(node2)).toBe(true)
      expect(selectableItems.has(reroute)).toBe(false)
    })

    it('hasSelectableItems should be true when there are selectable items', () => {
      const { hasSelectableItems } = useSelectedLiteGraphItems()
      const node = new MockNode()

      expect(hasSelectableItems()).toBe(false)

      mockCanvas.selectedItems.add(node)
      expect(hasSelectableItems()).toBe(true)
    })

    it('hasSelectableItems should be false when only ignored items are selected', () => {
      const { hasSelectableItems } = useSelectedLiteGraphItems()
      const reroute = makeReroute()

      mockCanvas.selectedItems.add(reroute)
      expect(hasSelectableItems()).toBe(false)
    })

    it('hasMultipleSelectableItems should be true when there are 2+ selectable items', () => {
      const { hasMultipleSelectableItems } = useSelectedLiteGraphItems()
      const node1 = new MockNode()
      const node2 = new MockNode()

      expect(hasMultipleSelectableItems()).toBe(false)

      mockCanvas.selectedItems.add(node1)
      expect(hasMultipleSelectableItems()).toBe(false)

      mockCanvas.selectedItems.add(node2)
      expect(hasMultipleSelectableItems()).toBe(true)
    })

    it('hasMultipleSelectableItems should not count ignored items', () => {
      const { hasMultipleSelectableItems } = useSelectedLiteGraphItems()
      const node = new MockNode()
      const reroute1 = makeReroute()
      const reroute2 = makeReroute()

      mockCanvas.selectedItems.add(node)
      mockCanvas.selectedItems.add(reroute1)
      mockCanvas.selectedItems.add(reroute2)

      expect(hasMultipleSelectableItems()).toBe(false)
    })
  })

  describe('node-specific methods', () => {
    it('getSelectedNodes should return only LGraphNode instances', () => {
      const { getSelectedNodes } = useSelectedLiteGraphItems()
      const node1 = makeNode(LGraphEventMode.ALWAYS, 1)
      const node2 = makeNode(LGraphEventMode.NEVER, 2)
      const reroute = makeReroute()

      mockCanvas.selectedItems = new Set([node1, reroute, node2])

      const selectedNodes = getSelectedNodes()
      expect(selectedNodes).toHaveLength(2)
      expect(selectedNodes[0]).toBe(node1)
      expect(selectedNodes[1]).toBe(node2)
      expect(selectedNodes).not.toContain(reroute)
    })

    it('getSelectedNodes should return empty array when no nodes selected', () => {
      const { getSelectedNodes } = useSelectedLiteGraphItems()

      mockCanvas.selectedItems = new Set()

      const selectedNodes = getSelectedNodes()
      expect(selectedNodes).toHaveLength(0)
    })

    it('toggleSelectedNodesMode should toggle node modes correctly', () => {
      const { toggleSelectedNodesMode } = useSelectedLiteGraphItems()
      const node1 = makeNode(LGraphEventMode.ALWAYS, 1)
      const node2 = makeNode(LGraphEventMode.NEVER, 2)

      mockCanvas.selectedItems = new Set([node1, node2])

      toggleSelectedNodesMode(LGraphEventMode.NEVER)

      expect(node1.mode).toBe(LGraphEventMode.NEVER)
      expect(node2.mode).toBe(LGraphEventMode.NEVER)
    })

    it('toggleSelectedNodesMode should set mode to ALWAYS when already in target mode', () => {
      const { toggleSelectedNodesMode } = useSelectedLiteGraphItems()
      const node = makeNode(LGraphEventMode.BYPASS, 1)

      mockCanvas.selectedItems = new Set([node])

      toggleSelectedNodesMode(LGraphEventMode.BYPASS)

      expect(node.mode).toBe(LGraphEventMode.ALWAYS)
    })

    it('areAllSelectedNodesInMode returns true when every selected node matches', () => {
      const { areAllSelectedNodesInMode } = useSelectedLiteGraphItems()
      const node1 = makeNode(LGraphEventMode.BYPASS, 1)
      const node2 = makeNode(LGraphEventMode.BYPASS, 2)

      mockCanvas.selectedItems = new Set([node1, node2])

      expect(areAllSelectedNodesInMode(LGraphEventMode.BYPASS)).toBe(true)
    })

    it('areAllSelectedNodesInMode returns false on mixed selection', () => {
      const { areAllSelectedNodesInMode } = useSelectedLiteGraphItems()
      const bypassed = makeNode(LGraphEventMode.BYPASS, 1)
      const active = makeNode(LGraphEventMode.ALWAYS, 2)

      mockCanvas.selectedItems = new Set([bypassed, active])

      expect(areAllSelectedNodesInMode(LGraphEventMode.BYPASS)).toBe(false)
    })

    it('areAllSelectedNodesInMode returns false for empty selection', () => {
      const { areAllSelectedNodesInMode } = useSelectedLiteGraphItems()

      mockCanvas.selectedItems = new Set()

      expect(areAllSelectedNodesInMode(LGraphEventMode.BYPASS)).toBe(false)
    })

    it('getSelectedNodes should include nodes from subgraphs', () => {
      const { getSelectedNodes } = useSelectedLiteGraphItems()
      const subNode1 = makeNode(LGraphEventMode.ALWAYS, 11)
      const subNode2 = makeNode(LGraphEventMode.NEVER, 12)
      const subgraphNode = makeSubgraphNode([subNode1, subNode2])
      const regularNode = makeNode(LGraphEventMode.NEVER, 2)

      mockCanvas.selectedItems = new Set([subgraphNode, regularNode])

      const selectedNodes = getSelectedNodes()
      expect(selectedNodes).toHaveLength(4)
      expect(selectedNodes).toContain(subgraphNode)
      expect(selectedNodes).toContain(regularNode)
      expect(selectedNodes).toContain(subNode1)
      expect(selectedNodes).toContain(subNode2)
    })

    it('toggleSelectedNodesMode should not apply state to subgraph children', () => {
      const { toggleSelectedNodesMode } = useSelectedLiteGraphItems()
      const subNode1 = makeNode(LGraphEventMode.ALWAYS, 11)
      const subNode2 = makeNode(LGraphEventMode.NEVER, 12)
      const subgraphNode = makeSubgraphNode([subNode1, subNode2])
      const regularNode = makeNode(LGraphEventMode.BYPASS, 2)

      mockCanvas.selectedItems = new Set([subgraphNode, regularNode])

      toggleSelectedNodesMode(LGraphEventMode.NEVER)

      expect(subgraphNode.mode).toBe(LGraphEventMode.NEVER)
      expect(regularNode.mode).toBe(LGraphEventMode.NEVER)

      expect(subNode1.mode).toBe(LGraphEventMode.ALWAYS)
      expect(subNode2.mode).toBe(LGraphEventMode.NEVER)
    })

    it('toggleSelectedNodesMode should toggle to ALWAYS when subgraph is already in target mode', () => {
      const { toggleSelectedNodesMode } = useSelectedLiteGraphItems()
      const subNode1 = makeNode(LGraphEventMode.ALWAYS, 11)
      const subNode2 = makeNode(LGraphEventMode.BYPASS, 12)
      const subgraphNode = makeSubgraphNode([subNode1, subNode2], {
        id: 1,
        mode: LGraphEventMode.NEVER,
      })

      mockCanvas.selectedItems = new Set([subgraphNode])

      toggleSelectedNodesMode(LGraphEventMode.NEVER)

      expect(subgraphNode.mode).toBe(LGraphEventMode.ALWAYS)

      expect(subNode1.mode).toBe(LGraphEventMode.ALWAYS)
      expect(subNode2.mode).toBe(LGraphEventMode.BYPASS)
    })

    it('reads only the canonical selectedItems set, ignoring the legacy dict', () => {
      const { getSelectedNodes, areAllSelectedNodesInMode } =
        useSelectedLiteGraphItems()
      const selected = makeNode(LGraphEventMode.BYPASS, 1)
      const legacyOnly = makeNode(LGraphEventMode.ALWAYS, 99)

      mockCanvas.selectedItems = new Set([selected])
      app.canvas.selected_nodes = { '0': legacyOnly }

      const selectedNodes = getSelectedNodes()
      expect(selectedNodes).toHaveLength(1)
      expect(selectedNodes).toContain(selected)
      expect(selectedNodes).not.toContain(legacyOnly)
      expect(areAllSelectedNodesInMode(LGraphEventMode.BYPASS)).toBe(true)
    })

    it('returns empty without throwing when the canvas is unavailable', () => {
      vi.spyOn(canvasStore, 'canvas', 'get').mockReturnValue(null)
      const { getSelectedNodes, areAllSelectedNodesInMode } =
        useSelectedLiteGraphItems()

      expect(getSelectedNodes()).toEqual([])
      expect(areAllSelectedNodesInMode(LGraphEventMode.BYPASS)).toBe(false)
    })
  })

  describe('dynamic behavior', () => {
    it('methods should reflect changes when selectedItems change', () => {
      const {
        getSelectableItems,
        hasSelectableItems,
        hasMultipleSelectableItems,
      } = useSelectedLiteGraphItems()
      const node1 = new MockNode()
      const node2 = new MockNode()

      expect(hasSelectableItems()).toBe(false)
      expect(hasMultipleSelectableItems()).toBe(false)

      mockCanvas.selectedItems.add(node1)
      expect(hasSelectableItems()).toBe(true)
      expect(hasMultipleSelectableItems()).toBe(false)
      expect(getSelectableItems().size).toBe(1)

      mockCanvas.selectedItems.add(node2)
      expect(hasSelectableItems()).toBe(true)
      expect(hasMultipleSelectableItems()).toBe(true)
      expect(getSelectableItems().size).toBe(2)

      mockCanvas.selectedItems.delete(node1)
      expect(hasSelectableItems()).toBe(true)
      expect(hasMultipleSelectableItems()).toBe(false)
      expect(getSelectableItems().size).toBe(1)
    })
  })
})
