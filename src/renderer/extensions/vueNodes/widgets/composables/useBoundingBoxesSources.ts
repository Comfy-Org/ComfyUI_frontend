import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { computed } from 'vue'
import type { ComputedRef } from 'vue'

import { isBoundingBox } from '@/composables/boundingBoxes/boundingBoxesUtil'
import type { BoundingBoxInput } from '@/composables/boundingBoxes/boundingBoxesUtil'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useSavedInputImage } from '@/renderer/extensions/vueNodes/widgets/composables/useSavedInputImage'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'

const BACKGROUND_INPUT = 'background'
const BBOXES_INPUT = 'bboxes'
const INCOMING_OUTPUT = 'input_bboxes'
const BACKGROUND_OUTPUT = 'background_images'

export function useBoundingBoxesSources(
  node: ComputedRef<LGraphNode | null | undefined>,
  renderedNodeId: NodeId,
): {
  backgroundConnected: ComputedRef<boolean>
  backgroundUrl: ComputedRef<string | undefined>
  incomingBoxes: ComputedRef<BoundingBoxInput[] | undefined>
} {
  const nodeOutputStore = useNodeOutputStore()

  const { isConnected: backgroundConnected, imageUrl: backgroundUrl } =
    useSavedInputImage(
      node,
      BACKGROUND_INPUT,
      BACKGROUND_OUTPUT,
      renderedNodeId,
    )

  const incomingBoxes = computed(() => {
    const target = node.value
    if (!target) return undefined

    const slot = target.findInputSlot(BBOXES_INPUT)
    if (slot < 0 || !target.isInputConnected(slot)) return undefined

    const incoming = nodeOutputStore.getNodeOutputs(target)?.[INCOMING_OUTPUT]
    return Array.isArray(incoming) &&
      incoming.length &&
      incoming.every(isBoundingBox)
      ? incoming
      : undefined
  })

  return { backgroundConnected, backgroundUrl, incomingBoxes }
}
