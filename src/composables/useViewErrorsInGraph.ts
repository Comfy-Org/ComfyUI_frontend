import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import { usePropertiesPanelStore } from '@/renderer/extensions/propertiesPanel/propertiesPanelStore'
import { useErrorsTabRequestStore } from '@/platform/workflowErrors/panel/errorsTabRequestStore'

export function useViewErrorsInGraph() {
  const canvasStore = useCanvasStore()
  const errorOverlayStore = useErrorOverlayStore()
  const propertiesPanelStore = usePropertiesPanelStore()
  const errorsTabRequestStore = useErrorsTabRequestStore()

  function viewErrorsInGraph(groupKeys: readonly string[]) {
    canvasStore.linearMode = false
    if (canvasStore.canvas) {
      canvasStore.canvas.deselectAll()
    }

    if (propertiesPanelStore.openPanel('errors')) {
      errorsTabRequestStore.requestDetails(groupKeys)
    }
    errorOverlayStore.dismissErrorOverlay(canvasStore.rootGraphId)
  }

  return { viewErrorsInGraph }
}
