import { parseWidgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { defineStore } from 'pinia'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'

export interface PainterDraft {
  mask: string
  image?: Promise<Blob | null>
}

export const usePainterDraftStore = defineStore('painterDraft', () => {
  const drafts = new Map<WidgetId, PainterDraft>()
  const liveDrawings = new Map<WidgetId, Set<() => void>>()

  function watchLiveDrawing(id: WidgetId, capture: () => void) {
    const captures = liveDrawings.get(id) ?? new Set()
    captures.add(capture)
    liveDrawings.set(id, captures)
    return () => {
      captures.delete(capture)
      if (!captures.size && liveDrawings.get(id) === captures)
        liveDrawings.delete(id)
    }
  }

  function captureLiveDrawing(id: WidgetId) {
    liveDrawings.get(id)?.forEach((capture) => capture())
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
    path: string,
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
    captureLiveDrawing,
  }
})
