import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toRerouteId } from '@comfyorg/graph-model/rerouteId'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas,
} from '@comfyorg/litegraph/__fixtures__/canvasTestUtils'
import { createMockLLink } from '@comfyorg/litegraph/__fixtures__/litegraphTestUtils'
import type { getCanvasContextMenuTarget } from '@comfyorg/litegraph/canvas/getCanvasContextMenuTarget'
import { graphMenuHooks } from '@comfyorg/litegraph/canvas/graphMenuHooks'
import type { CanvasPointerEvent, Reroute } from '@comfyorg/litegraph/litegraph'
import {
  LGraph,
  LGraphEventMode,
  LGraphGroup,
  LGraphNode,
  LiteGraph,
} from '@comfyorg/litegraph/litegraph'
import { createTestSubgraph } from '@comfyorg/litegraph/subgraph/__fixtures__/subgraphHelpers'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import { useSelectedLiteGraphItems } from '@/composables/canvas/useSelectedLiteGraphItems'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useCanvasContextMenus } from '@/renderer/extensions/graphContextMenu/useCanvasContextMenus'

const { mockShowNodeOptions, mockGetCanvasContextMenuTarget } = vi.hoisted(
  () => ({
    mockShowNodeOptions: vi.fn(),
    mockGetCanvasContextMenuTarget: vi.fn<typeof getCanvasContextMenuTarget>(
      () => ({}),
    ),
  }),
)

vi.mock(
  import('@/renderer/extensions/graphContextMenu/useMoreOptionsMenu'),
  () => ({
    showNodeOptions: mockShowNodeOptions,
  }),
)

vi.mock(
  import('@comfyorg/litegraph/canvas/getCanvasContextMenuTarget'),
  () => ({
    getCanvasContextMenuTarget: mockGetCanvasContextMenuTarget,
  }),
)

interface StubCanvas {
  graph: LGraph
  deselectAll: ReturnType<typeof vi.fn>
  select: ReturnType<typeof vi.fn>
  setDirty: ReturnType<typeof vi.fn>
  selectedItems: Set<unknown>
}

describe('useCanvasContextMenus', () => {
  const event = fromPartial<CanvasPointerEvent>({ canvasX: 10, canvasY: 20 })
  let group: LGraphGroup
  let stubCanvas: StubCanvas

  beforeEach(() => {
    LiteGraph.vueNodesMode = true
    const graph = createTestSubgraph({ rootGraph: new LGraph() })
    group = new LGraphGroup()
    graph.add(group)
    mockGetCanvasContextMenuTarget.mockReturnValue({ group })

    useCanvasContextMenus()

    stubCanvas = {
      graph,
      deselectAll: vi.fn(),
      select: vi.fn(),
      setDirty: vi.fn(),
      selectedItems: new Set(),
    }
    stubCanvas.deselectAll.mockImplementation(() => {
      stubCanvas.selectedItems.clear()
    })
    stubCanvas.select.mockImplementation((item: unknown) => {
      stubCanvas.selectedItems.add(item)
    })
    return () => {
      delete graphMenuHooks.openContextMenu
    }
  })

  function openMenu(canvas: unknown, node: LGraphNode | undefined) {
    assert.exists(graphMenuHooks.openContextMenu)
    return graphMenuHooks.openContextMenu(fromAny(canvas), node, event)
  }

  function createRealCanvasHarness() {
    const graph = new LGraph()
    const canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
    const targetGroup = new LGraphGroup('Target')
    const node = new LGraphNode('Selected node')
    targetGroup._bounding.set([100, 100, 500, 500])
    node.pos = [200, 200]
    node.size = [100, 100]
    node.updateArea()
    graph.add(targetGroup)
    graph.add(node)
    mockGetCanvasContextMenuTarget.mockReturnValue({ group: targetGroup })
    return { canvas, graph, node, targetGroup }
  }

  it('opens the Vue menu and selects only the group in Nodes 2.0 mode', () => {
    expect(openMenu(stubCanvas, undefined)).toBe(true)

    expect(stubCanvas.deselectAll).toHaveBeenCalledOnce()
    expect(stubCanvas.select).toHaveBeenCalledExactlyOnceWith(
      group,
      expect.objectContaining({ selectGroupChildren: false }),
    )
    expect(mockShowNodeOptions).toHaveBeenCalledWith(event)
    expect(stubCanvas.deselectAll.mock.invocationCallOrder[0]).toBeLessThan(
      stubCanvas.select.mock.invocationCallOrder[0],
    )
    expect(stubCanvas.select.mock.invocationCallOrder[0]).toBeLessThan(
      mockShowNodeOptions.mock.invocationCallOrder[0],
    )
  })

  it.for([false, true])(
    'selects only the group through the real canvas when child cascade is %s',
    (cascade) => {
      const { canvas, node, targetGroup } = createRealCanvasHarness()
      const selections: unknown[][] = []
      canvas.onSelectionChange = () => {
        selections.push([...canvas.selectedItems])
      }
      canvas.groupSelectChildren = cascade
      canvas.select(node)

      canvas.processContextMenu(undefined, event)

      expect([...canvas.selectedItems]).toEqual([targetGroup])
      expect(selections).toEqual([[node], [targetGroup]])
      expect(targetGroup.selected).toBe(true)
      expect(node.selected).toBe(false)
      expect(canvas.groupSelectChildren).toBe(cascade)
    },
  )

  it('reports the group when a deselection hook selects it', () => {
    const { canvas, node, targetGroup } = createRealCanvasHarness()
    const selections: unknown[][] = []
    canvas.onSelectionChange = () => {
      selections.push([...canvas.selectedItems])
    }
    canvas.select(node)
    node.onDeselected = () =>
      canvas.select(targetGroup, { selectGroupChildren: false })
    selections.length = 0

    canvas.processContextMenu(undefined, event)

    expect(selections).toEqual([[targetGroup]])
  })

  it('refreshes group contents for commands after selecting only the group', () => {
    const { canvas, node } = createRealCanvasHarness()
    const canvasStore = useCanvasStore()
    canvasStore.canvas = canvas
    onTestFinished(() => {
      canvasStore.canvas = null
    })

    canvas.processContextMenu(undefined, event)
    useSelectedLiteGraphItems().toggleSelectedNodesMode(LGraphEventMode.NEVER)

    expect(node.mode).toBe(LGraphEventMode.NEVER)
  })

  it('preserves selected nodes when select-only mode rejects the group', () => {
    const { canvas, node } = createRealCanvasHarness()
    canvas.select(node)
    canvas.selectOnly = true

    canvas.processContextMenu(undefined, event)

    expect([...canvas.selectedItems]).toEqual([node])
    expect(node.selected).toBe(true)
    expect(mockShowNodeOptions).toHaveBeenCalledWith(event)
  })

  it('keeps callback-visible cascade state and callback updates intact', () => {
    const { canvas, graph, node } = createRealCanvasHarness()
    const callbackGroup = new LGraphGroup('Callback group')
    callbackGroup._bounding.set([1000, 1000, 500, 500])
    const callbackChild = new LGraphNode('Callback child')
    callbackChild.pos = [1100, 1100]
    callbackChild.size = [100, 100]
    callbackChild.updateArea()
    graph.add(callbackGroup)
    graph.add(callbackChild)
    canvas.groupSelectChildren = true
    canvas.select(node)
    const observed: boolean[] = []
    node.onDeselected = () => {
      observed.push(canvas.groupSelectChildren)
      canvas.select(callbackGroup)
      canvas.groupSelectChildren = false
    }

    canvas.processContextMenu(undefined, event)

    expect(observed).toEqual([true])
    expect(callbackGroup.selected).toBe(true)
    expect(callbackChild.selected).toBe(true)
    expect(canvas.groupSelectChildren).toBe(false)
  })

  it.for([
    { place: 'body', at: [150, 250], vueMenu: true },
    { place: 'input slot', at: 'slot', vueMenu: false },
  ] as const)(
    'a right-click on a canvas node $place opens the Vue node menu: $vueMenu',
    ({ at, vueMenu }) => {
      LiteGraph.vueNodesMode = false
      const graph = new LGraph()
      const canvas = createTestCanvas(
        graph,
        createMockCanvasRenderingContext2D(),
      )
      const node = new LGraphNode('Target')
      node.addInput('in', 'INT')
      node.pos = [100, 200]
      node.size = [200, 100]
      graph.add(node)
      const nativeMenu = vi
        .spyOn(LiteGraph, 'ContextMenu')
        .mockImplementation(fromPartial<typeof LiteGraph.ContextMenu>(class {}))
      const [canvasX, canvasY] = at === 'slot' ? node.getInputPos(0) : at
      const rightClick = fromPartial<CanvasPointerEvent>({ canvasX, canvasY })

      canvas.processContextMenu(node, rightClick)

      expect(mockShowNodeOptions.mock.calls).toEqual(
        vueMenu
          ? [[rightClick, { nodeId: node.id, widgetName: undefined }]]
          : [],
      )
      expect(nativeMenu).toHaveBeenCalledTimes(vueMenu ? 0 : 1)
    },
  )

  it('leaves node right-clicks out of the group menu hook', () => {
    expect(openMenu(stubCanvas, new LGraphNode('Body'))).toBe(false)

    expect(mockGetCanvasContextMenuTarget).not.toHaveBeenCalled()
  })

  it('falls through to the legacy menu in legacy (non-Nodes 2.0) mode', () => {
    LiteGraph.vueNodesMode = false

    expect(openMenu(stubCanvas, undefined)).toBe(false)

    expect(mockGetCanvasContextMenuTarget).not.toHaveBeenCalled()
    expect(mockShowNodeOptions).not.toHaveBeenCalled()
  })

  it('falls through to the legacy menu when no group is under the cursor', () => {
    mockGetCanvasContextMenuTarget.mockReturnValue({})

    expect(openMenu(stubCanvas, undefined)).toBe(false)

    expect(mockShowNodeOptions).not.toHaveBeenCalled()
    expect(stubCanvas.selectedItems.size).toBe(0)
  })

  it('falls through to the legacy menu when the cursor is on a reroute', () => {
    mockGetCanvasContextMenuTarget.mockReturnValue({
      reroute: fromPartial<Reroute>({ id: toRerouteId(5) }),
      group,
    })

    expect(openMenu(stubCanvas, undefined)).toBe(false)

    expect(mockShowNodeOptions).not.toHaveBeenCalled()
    expect(stubCanvas.selectedItems.size).toBe(0)
  })

  it('falls through to the legacy menu when the cursor is on a stack of hidden links', () => {
    mockGetCanvasContextMenuTarget.mockReturnValue({
      stack: {
        stackKey: 'output:1:0',
        links: [
          createMockLLink({ id: toLinkId(5) }),
          createMockLLink({ id: toLinkId(6) }),
        ],
      },
      group,
    })

    expect(openMenu(stubCanvas, undefined)).toBe(false)

    expect(mockShowNodeOptions).not.toHaveBeenCalled()
    expect(stubCanvas.selectedItems.size).toBe(0)
  })

  it('falls through to the legacy menu when the cursor is on a link', () => {
    mockGetCanvasContextMenuTarget.mockReturnValue({
      link: createMockLLink({ id: toLinkId(5) }),
      group,
    })

    expect(openMenu(stubCanvas, undefined)).toBe(false)

    expect(mockShowNodeOptions).not.toHaveBeenCalled()
    expect(stubCanvas.selectedItems.size).toBe(0)
  })

  it('keeps the menu open without re-selecting when only the group is selected', () => {
    stubCanvas.selectedItems.add(group)

    expect(openMenu(stubCanvas, undefined)).toBe(true)

    expect(stubCanvas.deselectAll).not.toHaveBeenCalled()
    expect(stubCanvas.select).not.toHaveBeenCalled()
    expect(mockShowNodeOptions).toHaveBeenCalledWith(event)
  })

  it('reselects the group when selected child nodes would hide group actions', () => {
    stubCanvas.selectedItems.add(group)
    stubCanvas.selectedItems.add({ selected: true })

    expect(openMenu(stubCanvas, undefined)).toBe(true)

    expect(stubCanvas.deselectAll).toHaveBeenCalledOnce()
    expect(stubCanvas.select).toHaveBeenCalledExactlyOnceWith(
      group,
      expect.objectContaining({ selectGroupChildren: false }),
    )
    expect([...stubCanvas.selectedItems]).toEqual([group])
    expect(mockShowNodeOptions).toHaveBeenCalledWith(event)
  })

  it('falls through to the legacy menu when the canvas has no graph', () => {
    expect(openMenu({ deselectAll: vi.fn() }, undefined)).toBe(false)

    expect(mockGetCanvasContextMenuTarget).not.toHaveBeenCalled()
    expect(mockShowNodeOptions).not.toHaveBeenCalled()
  })
})
