import { defineStore } from 'pinia'
import { shallowReactive } from 'vue'

import type { WidgetId } from '@comfyorg/graph-model/widgetId'

/** Images a widget shows before its value reaches the backend, such as a painter's live drawing. */
export const useWidgetPreviewStore = defineStore('widgetPreview', () => {
  const imageUrls = shallowReactive(new Map<WidgetId, string>())

  function getImageUrl(id: WidgetId): string | undefined {
    return imageUrls.get(id)
  }

  function setImageUrl(id: WidgetId, url: string | undefined) {
    const previous = imageUrls.get(id)
    if (previous === url) return
    if (previous) URL.revokeObjectURL(previous)
    if (url) imageUrls.set(id, url)
    else imageUrls.delete(id)
  }

  return { getImageUrl, setImageUrl }
})
