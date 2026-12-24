import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { computed, toValue, watch } from 'vue'
import type { ComputedRef, MaybeRefOrGetter } from 'vue'

import {
  isWidgetInputConnected,
  resolveWidgetInputSource,
  useWidgetInputImageUrl,
} from '@/composables/widgetInputSource'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { savedImageUrls } from '@/renderer/extensions/vueNodes/widgets/utils/savedImageUrls'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'

const sourceIdBySavedOutput = new Map<string, string>()

export function useSavedInputImage(
  node: ComputedRef<LGraphNode | null | undefined>,
  inputName: MaybeRefOrGetter<string | undefined>,
  outputKey: string,
  renderedNodeId: NodeId,
): {
  isConnected: ComputedRef<boolean>
  imageUrl: ComputedRef<string | undefined>
} {
  const nodeOutputStore = useNodeOutputStore()

  const isConnected = computed(() => {
    const target = node.value
    const name = toValue(inputName)
    if (!target || name === undefined) return false

    const slot = target.findInputSlot(name)
    return slot >= 0 && isWidgetInputConnected(target, slot, renderedNodeId)
  })

  const source = computed(() => {
    const target = node.value
    const name = toValue(inputName)
    if (!target || name === undefined || !isConnected.value) return undefined

    return resolveWidgetInputSource(target, name, renderedNodeId)
  })

  const saved = computed(() => {
    const target = node.value
    return target
      ? nodeOutputStore.getNodeOutputs(target)?.[outputKey]
      : undefined
  })

  const sourceId = computed(() => source.value && String(source.value.id))

  const savedKey = computed(() => JSON.stringify([node.value?.id, saved.value]))

  watch(
    savedKey,
    (key) => {
      if (!saved.value || !sourceId.value || sourceIdBySavedOutput.has(key))
        return
      sourceIdBySavedOutput.set(key, sourceId.value)
    },
    { flush: 'sync', immediate: true },
  )

  const upstreamUrl = useWidgetInputImageUrl(
    () => (isConnected.value ? node.value : undefined),
    inputName,
    renderedNodeId,
  )

  const imageUrl = computed(() => {
    if (!source.value) return undefined

    if (upstreamUrl.value) return upstreamUrl.value

    return sourceIdBySavedOutput.get(savedKey.value) === sourceId.value
      ? savedImageUrls(saved.value)[0]
      : undefined
  })

  return { isConnected, imageUrl }
}
