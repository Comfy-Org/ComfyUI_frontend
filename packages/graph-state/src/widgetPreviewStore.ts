import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { UUID } from '@comfyorg/graph-model/uuid'
import { parseWidgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { defineStore } from 'pinia'
import { shallowReactive } from 'vue'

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

  function releaseWhere(
    owned: (owner: ReturnType<typeof parseWidgetId>) => boolean,
  ) {
    for (const id of imageUrls.keys()) {
      if (owned(parseWidgetId(id))) setImageUrl(id, undefined)
    }
  }

  function clearNode(graphId: UUID, nodeId: NodeId) {
    releaseWhere(
      (owner) =>
        owner.graphId === graphId && String(owner.nodeId) === String(nodeId),
    )
  }

  function clearGraph(graphId: UUID) {
    releaseWhere((owner) => owner.graphId === graphId)
  }

  return { getImageUrl, setImageUrl, clearNode, clearGraph }
})
