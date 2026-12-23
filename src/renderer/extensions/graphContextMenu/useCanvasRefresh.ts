import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

export function useCanvasRefresh() {
  const canvasStore = useCanvasStore()
  const workflowStore = useWorkflowStore()
  const refreshCanvas = () => {
    canvasStore.canvas?.emitBeforeChange()
    canvasStore.canvas?.setDirty(true, true)
    canvasStore.canvas?.graph?.afterChange()
    canvasStore.canvas?.emitAfterChange()
    workflowStore.activeWorkflow?.changeTracker.captureCanvasState()
  }

  return {
    refreshCanvas,
  }
}
