import { toGroupId } from '@comfyorg/graph-model/groupId'
import {
  createMockLGraphNode,
  createMockPositionable,
} from '@comfyorg/litegraph/__fixtures__/litegraphTestUtils'
import { LGraphEventMode } from '@comfyorg/litegraph/litegraph'
import type { Settings } from '@comfyorg/settings-core/types'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { useSelectionState } from '@/composables/graph/useSelectionState'
import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useSettingStore } from '@/platform/settings/settingStore'
import { usePropertiesPanelStore } from '@/renderer/extensions/propertiesPanel/propertiesPanelStore'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { setCanvasSelection } from '@/utils/__tests__/canvasSelectionTestUtils'
import { isImageNode, isLGraphNode } from '@/utils/litegraphUtil'
import { filterOutputNodes } from '@/utils/nodeFilterUtil'

vi.mock<unknown>(import('@/utils/litegraphUtil'), () => ({
  isLGraphNode: vi.fn(),
  isImageNode: vi.fn(),
}))

vi.mock(import('@/utils/nodeFilterUtil'), () => ({
  filterOutputNodes: vi.fn(),
}))

// Mock comment/connection objects with additional properties
const mockComment = {
  ...createMockPositionable({ id: toGroupId(999) }),
  type: 'comment',
  isNode: false,
}
const mockConnection = {
  ...createMockPositionable({ id: toGroupId(1000) }),
  type: 'connection',
  isNode: false,
}

function createMockNodeDef() {
  return new ComfyNodeDefImpl({
    name: 'TestNode',
    display_name: 'Test Node',
    category: 'test',
    input: {},
    output: [],
    output_name: [],
    output_is_list: [],
    output_node: false,
    python_module: 'nodes',
    description: '',
  })
}

function selectSingleNodeWithNodeDef(id: number) {
  const nodeDefStore = useNodeDefStore()

  setCanvasSelection([createMockLGraphNode({ id, type: 'TestNode' })])
  vi.mocked(nodeDefStore.fromLGraphNode).mockReturnValue(createMockNodeDef())
}

function mockSettingValues(overrides: Partial<Settings> = {}) {
  const settingStore = useSettingStore()
  const settingValues: Partial<Settings> = {
    'Comfy.UseNewMenu': 'Top',
    'Comfy.NodeLibrary.NewDesign': true,
    'Comfy.Load3D.3DViewerEnable': false,
    ...overrides,
  }

  vi.mocked(settingStore.get).mockImplementation((key) => settingValues[key])
}

describe('useSelectionState', () => {
  beforeEach(() => {
    mockSettingValues()

    // Setup mock utility functions
    vi.mocked(isLGraphNode).mockImplementation((item: unknown) => {
      const typedItem = item as { isNode?: boolean }
      return typedItem.isNode !== false
    })
    vi.mocked(isImageNode).mockImplementation((node: unknown) => {
      const typedNode = node as { type?: string }
      return typedNode.type === 'ImageNode'
    })
    vi.mocked(filterOutputNodes).mockImplementation((nodes) =>
      nodes.filter((n) => n.type === 'OutputNode'),
    )
  })

  describe('Selection Detection', () => {
    test('should return false when nothing selected', () => {
      const { hasAnySelection } = useSelectionState()
      expect(hasAnySelection.value).toBe(false)
    })

    test('should return true when items selected', () => {
      const node1 = createMockLGraphNode({ id: 1 })
      const node2 = createMockLGraphNode({ id: 2 })
      setCanvasSelection([node1, node2])

      const { hasAnySelection } = useSelectionState()
      expect(hasAnySelection.value).toBe(true)
    })

    test('hasMultipleSelection should be true when 2+ items selected', () => {
      const node1 = createMockLGraphNode({ id: 1 })
      const node2 = createMockLGraphNode({ id: 2 })
      setCanvasSelection([node1, node2])

      const { hasMultipleSelection } = useSelectionState()
      expect(hasMultipleSelection.value).toBe(true)
    })

    test('hasMultipleSelection should be false when only 1 item selected', () => {
      const node1 = createMockLGraphNode({ id: 1 })
      setCanvasSelection([node1])

      const { hasMultipleSelection } = useSelectionState()
      expect(hasMultipleSelection.value).toBe(false)
    })
  })

  describe('Node Type Filtering', () => {
    test('should pick only LGraphNodes from mixed selections', () => {
      const graphNode = createMockLGraphNode({ id: 3 })
      setCanvasSelection([graphNode, mockComment, mockConnection])

      const { selectedNodes } = useSelectionState()
      expect(selectedNodes.value).toHaveLength(1)
      expect(selectedNodes.value[0]).toEqual(graphNode)
    })
  })

  describe('Node State Computation', () => {
    test('should detect bypassed nodes', () => {
      const bypassedNode = createMockLGraphNode({
        id: 4,
        mode: LGraphEventMode.BYPASS,
      })
      setCanvasSelection([bypassedNode])

      const { selectedNodes } = useSelectionState()
      const isBypassed = selectedNodes.value.some(
        (n) => n.mode === LGraphEventMode.BYPASS,
      )
      expect(isBypassed).toBe(true)
    })

    test('should detect pinned/collapsed states', () => {
      const pinnedNode = createMockLGraphNode({ id: 5, pinned: true })
      const collapsedNode = createMockLGraphNode({
        id: 6,
        flags: { collapsed: true },
      })
      setCanvasSelection([pinnedNode, collapsedNode])

      const { selectedNodes } = useSelectionState()
      const isPinned = selectedNodes.value.some((n) => n.pinned)
      const isCollapsed = selectedNodes.value.some(
        (n) => n.flags.collapsed === true,
      )
      const isBypassed = selectedNodes.value.some(
        (n) => n.mode === LGraphEventMode.BYPASS,
      )
      expect(isPinned).toBe(true)
      expect(isCollapsed).toBe(true)
      expect(isBypassed).toBe(false)
    })

    test('should provide non-reactive state computation', () => {
      const node = createMockLGraphNode({ id: 7, pinned: true })
      setCanvasSelection([node])

      const { selectedNodes } = useSelectionState()
      const isPinned = selectedNodes.value.some((n) => n.pinned)
      const isCollapsed = selectedNodes.value.some(
        (n) => n.flags.collapsed === true,
      )
      const isBypassed = selectedNodes.value.some(
        (n) => n.mode === LGraphEventMode.BYPASS,
      )

      expect(isPinned).toBe(true)
      expect(isCollapsed).toBe(false)
      expect(isBypassed).toBe(false)

      // Test with empty selection using new composable instance
      setCanvasSelection([])
      const { selectedNodes: newSelectedNodes } = useSelectionState()
      const newIsPinned = newSelectedNodes.value.some((n) => n.pinned)
      expect(newIsPinned).toBe(false)
    })
  })

  describe('Node Info', () => {
    test('should open the properties panel info tab for a selected node', () => {
      const propertiesPanelStore = usePropertiesPanelStore()
      selectSingleNodeWithNodeDef(8)

      const { canOpenNodeInfo, openNodeInfo } = useSelectionState()
      expect(canOpenNodeInfo.value).toBe(true)
      openNodeInfo()

      expect(propertiesPanelStore.openPanel).toHaveBeenCalledWith('info')
    })

    test('should not open the properties panel for multiple selected nodes', () => {
      const propertiesPanelStore = usePropertiesPanelStore()
      setCanvasSelection([
        createMockLGraphNode({ id: 9, type: 'TestNode' }),
        createMockLGraphNode({ id: 10, type: 'TestNode' }),
      ])

      const { canOpenNodeInfo, openNodeInfo } = useSelectionState()
      expect(canOpenNodeInfo.value).toBe(false)
      openNodeInfo()

      expect(propertiesPanelStore.openPanel).not.toHaveBeenCalled()
    })

    test('should open the properties panel info tab when new menu uses the legacy node library', () => {
      const propertiesPanelStore = usePropertiesPanelStore()
      mockSettingValues({
        'Comfy.UseNewMenu': 'Top',
        'Comfy.NodeLibrary.NewDesign': false,
      })
      selectSingleNodeWithNodeDef(11)

      const { canOpenNodeInfo, openNodeInfo } = useSelectionState()
      expect(canOpenNodeInfo.value).toBe(true)

      const didOpen = openNodeInfo()

      expect(didOpen).toBe(true)
      expect(propertiesPanelStore.openPanel).toHaveBeenCalledWith('info')
    })

    test('should not open node info when legacy menu uses the new node library', () => {
      mockSettingValues({
        'Comfy.UseNewMenu': 'Disabled',
        'Comfy.NodeLibrary.NewDesign': true,
      })
      const propertiesPanelStore = usePropertiesPanelStore()
      selectSingleNodeWithNodeDef(12)

      const { canOpenNodeInfo, openNodeInfo } = useSelectionState()
      expect(canOpenNodeInfo.value).toBe(false)

      const didOpen = openNodeInfo()

      expect(didOpen).toBe(false)
      expect(propertiesPanelStore.openPanel).not.toHaveBeenCalled()
    })

    test('should not open node info when legacy menu uses the legacy node library', () => {
      mockSettingValues({
        'Comfy.UseNewMenu': 'Disabled',
        'Comfy.NodeLibrary.NewDesign': false,
      })
      const propertiesPanelStore = usePropertiesPanelStore()
      selectSingleNodeWithNodeDef(13)

      const { canOpenNodeInfo, openNodeInfo } = useSelectionState()
      expect(canOpenNodeInfo.value).toBe(false)

      const didOpen = openNodeInfo()

      expect(didOpen).toBe(false)
      expect(propertiesPanelStore.openPanel).not.toHaveBeenCalled()
    })
  })
})
