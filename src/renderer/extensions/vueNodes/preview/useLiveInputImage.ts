import { computed } from 'vue'
import type { ComputedRef } from 'vue'

import { widgetInputPreview } from '@/composables/widgetInputSource'
import { useRenderedImageUrls } from '@/core/graph/preview/previewImageUrls'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { NodeId } from '@comfyorg/graph-model/nodeId'

const LIVE_IMAGE_INPUTS: Readonly<Record<string, string>> = {
  PreviewImage: 'images',
}

/** A preview of the image an unexecuted display node would receive, derived from its upstream nodes. */
export function useLiveInputImage(
  node: ComputedRef<LGraphNode | null | undefined>,
  renderedNodeId: NodeId,
): ComputedRef<{ type: 'preview'; url: string } | undefined> {
  const urls = useRenderedImageUrls(() => {
    const target = node.value
    const inputName = target?.type && LIVE_IMAGE_INPUTS[target.type]
    return target && inputName
      ? widgetInputPreview(target, inputName, renderedNodeId)
      : undefined
  })
  return computed(() => {
    const url = urls.value?.[0]
    return url ? { type: 'preview', url } : undefined
  })
}
