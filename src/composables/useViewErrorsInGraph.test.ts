import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { createMockCanvasRenderingContext2D } from '@comfyorg/litegraph/__fixtures__/canvasTestUtils'
import { LGraph, LGraphCanvas, LGraphNode } from '@comfyorg/litegraph/litegraph'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import { useErrorsTabRequestStore } from '@/platform/workflowErrors/panel/errorsTabRequestStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { usePropertiesPanelStore } from '@/renderer/extensions/propertiesPanel/propertiesPanelStore'

import { useViewErrorsInGraph } from './useViewErrorsInGraph'

vi.mock(import('@/scripts/api'))

vi.mock(import('@/scripts/app'))

function createSelectedCanvas() {
  const graph = new LGraph()
  const canvasElement = document.createElement('canvas')
  canvasElement.width = 800
  canvasElement.height = 600
  canvasElement.getContext = vi
    .fn()
    .mockReturnValue(createMockCanvasRenderingContext2D())

  const canvas = new LGraphCanvas(canvasElement, graph, {
    skip_events: true,
    skip_render: true,
  })
  const node = new LGraphNode('Selected Node')
  graph.add(node)
  canvas.select(node)

  return { canvas, node, rootGraphId: toRootGraphId(graph.id) }
}

describe('useViewErrorsInGraph', () => {
  it('opens graph errors and clears app-mode error UI state', async () => {
    const canvasStore = useCanvasStore()
    const propertiesPanelStore = usePropertiesPanelStore()
    const workflowStore = useWorkflowStore()
    const { canvas, node, rootGraphId } = createSelectedCanvas()
    workflowStore.activeWorkflow = {
      activeMode: 'app',
    } as typeof workflowStore.activeWorkflow
    canvasStore.canvas = canvas
    await nextTick()
    expect(canvasStore.selectedItems).toEqual([node])
    useErrorOverlayStore().showErrorOverlay(rootGraphId)

    useViewErrorsInGraph().viewErrorsInGraph(['execution:out_of_memory'])

    expect(node.selected).toBe(false)
    expect(canvasStore.linearMode).toBe(false)
    expect(canvasStore.selectedItems).toEqual([])
    expect(propertiesPanelStore.activeTab).toBe('errors')
    expect(propertiesPanelStore.isOpen).toBe(true)
    expect(useErrorsTabRequestStore().detailsRequest).toEqual([
      'execution:out_of_memory',
    ])
    expect(useErrorOverlayStore().isErrorOverlayOpenFor(rootGraphId)).toBe(
      false,
    )
  })

  it('opens graph errors when the canvas is not initialized', () => {
    const canvasStore = useCanvasStore()
    const propertiesPanelStore = usePropertiesPanelStore()
    const graph = new LGraph()
    const rootGraphId = toRootGraphId(graph.id)
    canvasStore.canvas = null
    canvasStore.currentGraph = graph
    useErrorOverlayStore().showErrorOverlay(rootGraphId)

    expect(() => useViewErrorsInGraph().viewErrorsInGraph([])).not.toThrow()

    expect(propertiesPanelStore.activeTab).toBe('errors')
    expect(propertiesPanelStore.isOpen).toBe(true)
    expect(useErrorsTabRequestStore().detailsRequest).toEqual([])
    expect(useErrorOverlayStore().isErrorOverlayOpenFor(rootGraphId)).toBe(
      false,
    )
  })

  it('drops a details request when the user leaves the errors tab before it opens', async () => {
    const propertiesPanelStore = usePropertiesPanelStore()

    useViewErrorsInGraph().viewErrorsInGraph(['missing_node'])
    propertiesPanelStore.activeTab = 'parameters'
    await nextTick()

    expect(useErrorsTabRequestStore().detailsRequest).toBeNull()
  })

  it('requests no details while the legacy menu keeps the panel closed', () => {
    useSettingStore().$patch({
      settingValues: { 'Comfy.UseNewMenu': 'Disabled' },
    })

    useViewErrorsInGraph().viewErrorsInGraph(['missing_node'])

    expect(usePropertiesPanelStore().isOpen).toBe(false)
    expect(useErrorsTabRequestStore().detailsRequest).toBeNull()
  })
})
