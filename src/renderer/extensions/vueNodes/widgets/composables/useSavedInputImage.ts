import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { computed, onScopeDispose, toValue, watch } from 'vue'
import type { ComputedRef, MaybeRefOrGetter } from 'vue'

import {
  isWidgetInputConnected,
  resolveWidgetInputSource,
  useWidgetInputImageUrl,
} from '@/composables/widgetInputSource'
import { getGraphLoadGeneration } from '@/core/graph/graphLoadState'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { savedImageUrls } from '@/renderer/extensions/vueNodes/widgets/utils/savedImageUrls'
import { onGraphRestored } from '@/scripts/graphRestore'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'

interface InputWiring {
  readonly rootGraph: LGraph
  readonly target: string
  readonly source: string | undefined
}

function userChangedSource(
  previous: InputWiring | undefined,
  current: InputWiring,
): boolean {
  return (
    previous?.source !== undefined &&
    previous.source !== current.source &&
    previous.target === current.target &&
    previous.rootGraph === current.rootGraph
  )
}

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
  const { nodeToNodeLocatorId } = useWorkflowStore()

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

  const wiring = computed<InputWiring | undefined>(() => {
    const target = node.value
    const rootGraph = target?.graph?.rootGraph
    const isUnresolved = isConnected.value && !source.value
    if (!target || !rootGraph || isUnresolved) return undefined

    return {
      rootGraph,
      target: nodeToNodeLocatorId(target),
      source: source.value && nodeToNodeLocatorId(source.value),
    }
  })

  function removeSavedImage() {
    if (node.value) nodeOutputStore.removeNodeOutputEntry(node.value, outputKey)
  }

  let settledWiring = wiring.value
  let sourceChangedInLoad: number | undefined
  watch(wiring, (current) => {
    if (!current) return
    const sourceChanged = userChangedSource(settledWiring, current)
    settledWiring = current
    if (!sourceChanged) return

    sourceChangedInLoad = getGraphLoadGeneration(current.rootGraph)
    removeSavedImage()
  })
  onScopeDispose(
    onGraphRestored(({ graph }) => {
      if (
        graph === settledWiring?.rootGraph &&
        getGraphLoadGeneration(graph) === sourceChangedInLoad
      )
        removeSavedImage()
    }),
  )

  const upstreamUrl = useWidgetInputImageUrl(
    () => (isConnected.value ? node.value : undefined),
    inputName,
    renderedNodeId,
  )

  const imageUrl = computed(() => {
    const target = node.value
    if (!target || !source.value) return undefined

    return (
      upstreamUrl.value ??
      savedImageUrls(nodeOutputStore.getNodeOutputs(target)?.[outputKey])[0]
    )
  })

  return { isConnected, imageUrl }
}
