import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { computed } from 'vue'
import type { ComputedRef } from 'vue'

import { widgetInputPreview } from '@/composables/widgetInputSource'
import { useRenderedImageUrls } from '@/core/graph/preview/previewImageUrls'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { savedImageUrls } from '@/renderer/extensions/vueNodes/widgets/utils/savedImageUrls'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'

const BEFORE_INPUT = 'image_a'
const AFTER_INPUT = 'image_b'

const BEFORE_OUTPUT = 'a_images'
const AFTER_OUTPUT = 'b_images'

const NO_IMAGES: readonly string[] = []

export function useImageCompareImages(
  node: ComputedRef<LGraphNode | null | undefined>,
  renderedNodeId: NodeId,
): {
  beforeImages: ComputedRef<readonly string[]>
  afterImages: ComputedRef<readonly string[]>
} {
  const nodeOutputStore = useNodeOutputStore()

  function upstreamImages(inputName: string) {
    return useRenderedImageUrls(() => {
      const target = node.value
      return target
        ? widgetInputPreview(target, inputName, renderedNodeId)
        : undefined
    })
  }

  function savedImages(outputKey: string): readonly string[] {
    const target = node.value
    if (!target) return NO_IMAGES

    return savedImageUrls(nodeOutputStore.getNodeOutputs(target)?.[outputKey])
  }

  function sideImages(inputName: string, outputKey: string) {
    const upstream = upstreamImages(inputName)
    return computed<readonly string[]>(() =>
      upstream.value?.length ? upstream.value : savedImages(outputKey),
    )
  }

  return {
    beforeImages: sideImages(BEFORE_INPUT, BEFORE_OUTPUT),
    afterImages: sideImages(AFTER_INPUT, AFTER_OUTPUT),
  }
}
