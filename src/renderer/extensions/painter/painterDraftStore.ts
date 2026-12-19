import { defineStore } from 'pinia'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { parseWidgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'

export interface PainterDraft {
  mask: string
  image?: Promise<Blob | null>
}

export const usePainterDraftStore = defineStore('painterDraft', () => {
  const drafts = new Map<WidgetId, PainterDraft>()
  const liveDrawings = new Map<WidgetId, () => void>()

  function watchLiveDrawing(id: WidgetId, capture: () => void) {
    liveDrawings.set(id, capture)
    return () => {
      if (liveDrawings.get(id) === capture) liveDrawings.delete(id)
    }
  }

  function captureLiveDrawing(id: WidgetId) {
    liveDrawings.get(id)?.()
  }

  function getDraft(id: WidgetId): PainterDraft | undefined {
    return drafts.get(id)
  }

  function saveDraft(id: WidgetId, mask: string, image: Promise<Blob | null>) {
    drafts.set(id, { mask, image })
  }

  function markUploaded(
    id: WidgetId,
    uploaded: PainterDraft | undefined,
    path: string
  ) {
    const current = drafts.get(id)
    if (current === uploaded) drafts.set(id, { mask: path })
    else if (current) drafts.set(id, { ...current, mask: path })
  }

  function discardDraft(id: WidgetId) {
    drafts.delete(id)
  }

  function discardWorkflow(rootGraphId: string) {
    for (const id of drafts.keys()) {
      if (parseWidgetId(id).graphId === rootGraphId) drafts.delete(id)
    }
  }

  useWorkflowStore().onWorkflowForgotten(discardWorkflow)

  return {
    getDraft,
    saveDraft,
    markUploaded,
    discardDraft,
    watchLiveDrawing,
    captureLiveDrawing
  }
})
