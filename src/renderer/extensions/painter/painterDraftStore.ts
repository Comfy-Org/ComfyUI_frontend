import { defineStore } from 'pinia'

import type { WidgetId } from '@comfyorg/graph-model/widgetId'

export interface PainterDraft {
  mask: string
  image?: Promise<Blob | null>
}

export const usePainterDraftStore = defineStore('painterDraft', () => {
  const drafts = new Map<WidgetId, PainterDraft>()

  function getDraft(id: WidgetId): PainterDraft | undefined {
    return drafts.get(id)
  }

  function saveDraft(id: WidgetId, mask: string, image: Promise<Blob | null>) {
    drafts.set(id, { mask, image })
  }

  function markUploaded(id: WidgetId, uploaded: PainterDraft, path: string) {
    const current = drafts.get(id)
    if (!current) return
    drafts.set(
      id,
      current === uploaded ? { mask: path } : { ...current, mask: path }
    )
  }

  function discardDraft(id: WidgetId) {
    drafts.delete(id)
  }

  return { getDraft, saveDraft, markUploaded, discardDraft }
})
