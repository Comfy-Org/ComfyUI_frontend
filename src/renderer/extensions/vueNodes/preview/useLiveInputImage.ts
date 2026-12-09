import { computed } from 'vue'
import type { ComputedRef } from 'vue'

import { widgetInputPreview } from '@/composables/widgetInputSource'
import { renderedImageUrls } from '@/core/graph/preview/previewImageUrls'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { NodeId } from '@comfyorg/graph-model/nodeId'

const LIVE_IMAGE_INPUTS: Readonly<Record<string, string>> = {
  PreviewImage: 'images'
}

/** A preview of the image an unexecuted display node would receive, derived from its upstream nodes. */
export function useLiveInputImage(
  node: ComputedRef<LGraphNode | null | undefined>,
  renderedNodeId: NodeId
): ComputedRef<{ type: 'preview'; url: string } | undefined> {
  return computed(() => {
    const target = node.value
    const inputName = target?.type && LIVE_IMAGE_INPUTS[target.type]
    if (!target || !inputName) return undefined
    const url = renderedImageUrls(
      widgetInputPreview(target, inputName, renderedNodeId)
    )?.[0]
    return url ? { type: 'preview', url } : undefined
  })
}
