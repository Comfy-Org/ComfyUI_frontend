import { fromPartial } from '@total-typescript/shoehorn'
import { nextTick, watch } from 'vue'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi
} from 'vitest'

import { LGraphGroup } from '@/lib/litegraph/src/LGraphGroup'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { selectableKeyOf } from '@/renderer/core/canvas/litegraph/selectionAdapter'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { viewedRootGraph } from '@/platform/workflow/management/viewedRootGraph'
import { app } from '@/scripts/app'
import { useSelectionStore } from '@/core/selection/selectionStore'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas
} from '@/utils/__tests__/canvasTestUtils'

function createMockCanvas(readOnly = false): LGraphCanvas {
  return fromPartial<LGraphCanvas>({
    read_only: readOnly,
    canvas: document.createElement('canvas')
  })
}

describe('useCanvasStore', () => {
  it('supplies the root graph it shows to platform readers', () => {
    const root = new LGraph()
    const store = useCanvasStore()

    store.currentGraph = root

    expect(viewedRootGraph()).toBe(root)
  })

  let store: ReturnType<typeof useCanvasStore>

  beforeEach(() => {
    store = useCanvasStore()
  })

  describe('getCanvas', () => {
    function setAppCanvas(canvas: LGraphCanvas) {
      const previous = app.canvasOrUndefined
      app.canvas = canvas
      onTestFinished(() => {
        if (previous) app.canvas = previous
      })
    }

    it("returns the app's canvas before GraphCanvas registers it", () => {
      const appCanvas = createMockCanvas()
      setAppCanvas(appCanvas)
      store.canvas = null

      expect(store.getCanvas()).toBe(appCanvas)
    })

    it('prefers the registered canvas', () => {
      const registered = createMockCanvas()
      setAppCanvas(createMockCanvas())
      store.canvas = registered

      expect(store.getCanvas()).toBe(registered)
    })
  })

  describe('appScalePercentage', () => {
    function createScaleCanvas(scale: number) {
      const ds = {
        scale,
        offset: [0, 0] as [number, number],
        onChanged: undefined as
          | ((scale: number, offset: [number, number]) => void)
          | undefined,
        element: document.createElement('canvas'),
        changeScale: vi.fn()
      }
      return fromPartial<LGraphCanvas>({
        ds,
        setDirty: vi.fn(),
        canvas: document.createElement('canvas')
      })
    }

    it('rounds scale to integer percentage', async () => {
      const canvas = createScaleCanvas(1.004)
      store.canvas = canvas
      await nextTick()

      store.initScaleSync()
      expect(store.appScalePercentage).toBe(100)

      canvas.ds.scale = 1.506
      canvas.ds.onChanged!(canvas.ds.scale, canvas.ds.offset)
      expect(store.appScalePercentage).toBe(151)
    })

    it('updates reactive value when rounded scale changes', async () => {
      const canvas = createScaleCanvas(1.0)
      store.canvas = canvas
      await nextTick()

      store.initScaleSync()
      expect(store.appScalePercentage).toBe(100)

      canvas.ds.scale = 1.5
      canvas.ds.onChanged!(canvas.ds.scale, canvas.ds.offset)

      expect(store.appScalePercentage).toBe(150)
    })

    it('preserves original onChanged handler', async () => {
      const canvas = createScaleCanvas(1.0)
      const originalHandler = vi.fn()
      canvas.ds.onChanged = originalHandler
      store.canvas = canvas
      await nextTick()

      store.initScaleSync()

      canvas.ds.scale = 2.0
      canvas.ds.onChanged(canvas.ds.scale, canvas.ds.offset)

      expect(originalHandler).toHaveBeenCalledWith(2.0, canvas.ds.offset)
    })

    it('restores the original handler on cleanup', async () => {
      const canvas = createScaleCanvas(1.0)
      const originalHandler = vi.fn()
      canvas.ds.onChanged = originalHandler
      store.canvas = canvas
      await nextTick()

      store.initScaleSync()
      store.cleanupScaleSync()

      expect(canvas.ds.onChanged).toBe(originalHandler)
    })

    it('keeps a handler chained after its own on cleanup', async () => {
      const canvas = createScaleCanvas(1.0)
      const originalHandler = vi.fn()
      canvas.ds.onChanged = originalHandler
      store.canvas = canvas
      await nextTick()

      store.initScaleSync()
      const storeHandler = canvas.ds.onChanged
      const chainedHandler = vi.fn(
        (scale: number, offset: [number, number]) => {
          storeHandler?.(scale, offset)
        }
      )
      canvas.ds.onChanged = chainedHandler
      store.cleanupScaleSync()

      expect(canvas.ds.onChanged).toBe(chainedHandler)

      canvas.ds.scale = 2.0
      canvas.ds.onChanged(canvas.ds.scale, canvas.ds.offset)

      expect(chainedHandler).toHaveBeenCalledOnce()
      expect(originalHandler).toHaveBeenCalledWith(2.0, canvas.ds.offset)
    })

    it('is a no-op before the canvas exists', () => {
      store.canvas = null

      store.initScaleSync()
      store.setAppZoomFromPercentage(150)
      store.cleanupScaleSync()

      expect(store.appScalePercentage).toBe(100)
    })

    it('zooms the canvas around its centre from a percentage', async () => {
      const canvas = createScaleCanvas(1.0)
      canvas.ds.element.width = 400
      canvas.ds.element.height = 200
      store.canvas = canvas
      await nextTick()

      store.setAppZoomFromPercentage(150)

      expect(canvas.ds.changeScale).toHaveBeenCalledWith(1.5, [200, 100])
      expect(canvas.setDirty).toHaveBeenCalledWith(true, true)
      expect(store.appScalePercentage).toBe(150)
    })
  })

  describe('node:before-removed selection cleanup', () => {
    it('clears selection before onRemoved during node replacement', async () => {
      const graph = new LGraph()
      const node = new LGraphNode('test')
      node.type = 'test-node'
      graph.add(node)

      const scope = graphScopeOf(graph)
      const selectionStore = useSelectionStore()
      const canvas = createTestCanvas(
        graph,
        createMockCanvasRenderingContext2D()
      )
      document.body.append(canvas.canvas)
      onTestFinished(() => {
        canvas.unbindEvents()
        canvas.canvas.remove()
      })
      store.canvas = canvas
      await nextTick()
      canvas.select(node)
      expect(store.selectedItems).toContain(node)
      canvas.onSelectionChange = vi.fn()

      let stillSelectedInOnRemoved: boolean | undefined
      node.onRemoved = () => {
        stillSelectedInOnRemoved = store.selectedItems.includes(node)
      }

      graph.remove(node)
      const added = new LGraphNode('replacement')
      added.id = node.id
      graph.add(added)

      expect(
        stillSelectedInOnRemoved,
        'selectedItems must not contain the node when onRemoved fires'
      ).toBe(false)
      expect(store.selectedItems).toEqual([])
      const replacement = graph.getNodeById(node.id)
      assert.exists(replacement)
      expect(replacement).not.toBe(node)
      expect(selectionStore.selectedKeys(scope)).toEqual([])
      expect([...canvas.selectedItems]).toEqual([])
      expect(replacement.selected).toBeFalsy()
      expect(canvas.onSelectionChange).not.toHaveBeenCalled()
    })
  })

  it('publishes adopted selection after the node can be resolved', async () => {
    const graph = new LGraph()
    const canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
    document.body.append(canvas.canvas)
    onTestFinished(() => {
      canvas.unbindEvents()
      canvas.canvas.remove()
    })
    store.canvas = canvas
    await nextTick()

    const selections: LGraphNode[][] = []
    const stop = watch(
      () => store.selectedItems,
      (items) =>
        selections.push(items.filter((item) => item instanceof LGraphNode)),
      { flush: 'sync' }
    )
    onTestFinished(stop)
    const node = new LGraphNode('selected')
    node.selected = true

    graph.add(node)
    await nextTick()

    expect(selections.at(-1)).toEqual([node])
    expect(store.selectedItems).toEqual([node])
  })

  describe('rootGraphId', () => {
    it('tracks the graph id reassigned by a workflow load', async () => {
      const graph = new LGraph()
      const fakeCanvas = {
        canvas: document.createElement('canvas'),
        graph,
        selectedItems: new Set()
      }
      store.canvas = fakeCanvas as unknown as LGraphCanvas
      await nextTick()
      expect(store.rootGraphId).toBe(graph.id)

      const workflowId = '11111111-1111-4111-8111-111111111111'
      graph.configure({ ...graph.serialize(), id: workflowId })

      expect(store.rootGraphId).toBe(workflowId)
    })
  })

  it('resolves selected keys against the current graph and excludes groups from selectedNodeIds', async () => {
    const graph = new LGraph()
    const node = new LGraphNode('test')
    const group = new LGraphGroup()
    graph.add(node)
    graph.add(group)
    store.canvas = fromPartial<LGraphCanvas>({
      canvas: document.createElement('canvas'),
      graph
    })
    await nextTick()

    useSelectionStore().apply(graphScopeOf(graph), {
      type: 'selection.replace',
      keys: [selectableKeyOf(group), selectableKeyOf(node)]
    })

    expect(store.selectedItems).toEqual([group, node])
    expect([...store.selectedNodeIds]).toEqual([node.id])
  })

  describe('isReadOnly', () => {
    it('syncs initial read_only value when canvas is set', async () => {
      const mockCanvas = createMockCanvas(true)

      store.canvas = mockCanvas
      await nextTick()

      expect(store.isReadOnly).toBe(true)
    })

    it('updates isReadOnly when litegraph:read-only-changed event fires', async () => {
      const mockCanvas = createMockCanvas(false)

      store.canvas = mockCanvas
      await nextTick()

      expect(store.isReadOnly).toBe(false)

      mockCanvas.canvas.dispatchEvent(
        new CustomEvent('litegraph:read-only-changed', {
          detail: { readOnly: true }
        })
      )

      expect(store.isReadOnly).toBe(true)

      mockCanvas.canvas.dispatchEvent(
        new CustomEvent('litegraph:read-only-changed', {
          detail: { readOnly: false }
        })
      )

      expect(store.isReadOnly).toBe(false)
    })
  })
})
