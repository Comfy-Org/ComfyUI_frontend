import { groupBy } from 'es-toolkit/compat'
import { createSharedComposable, useEventListener } from '@vueuse/core'
import { computed, ref, watch } from 'vue'

import type { NodeProperty } from '@/lib/litegraph/src/LGraphNode'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useApp } from '@/scripts/appInstance'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import type { components } from '@/types/comfyRegistryTypes'
import { collectAllNodes } from '@/utils/graphTraversalUtil'
import { useWorkflowPacks } from '@/platform/customNodes/manager/composables/nodePack/useWorkflowPacks'
import { useComfyManagerStore } from '@/platform/customNodes/manager/stores/comfyManagerStore'

export const useMissingNodes = createSharedComposable(() => {
  const nodeDefStore = useNodeDefStore()
  const comfyManagerStore = useComfyManagerStore()
  const workflowStore = useWorkflowStore()
  const {
    workflowPacks,
    unresolvedNodeNames,
    isLoading,
    error,
    startFetchWorkflowPacks,
  } = useWorkflowPacks()

  const filterMissingPacks = (packs: components['schemas']['Node'][]) =>
    packs.filter((pack) => !comfyManagerStore.isPackInstalled(pack.id))

  const missingNodePacks = computed(() => {
    if (!workflowPacks.value.length) return []
    return filterMissingPacks(workflowPacks.value)
  })

  const isCorePack = (packId: NodeProperty) => {
    return packId === 'comfy-core'
  }

  const isMissingCoreNode = (node: LGraphNode) => {
    const packId = node.properties.cnr_id
    if (packId === undefined || !isCorePack(packId)) return false
    const nodeName = node.type
    const isRegisteredNodeDef = !!nodeDefStore.nodeDefsByName[nodeName]
    return !isRegisteredNodeDef
  }

  const graphConfiguredCount = ref(0)
  useEventListener(
    () => (useApp().isGraphReady ? useApp().rootGraph.events : undefined),
    'configured',
    () => {
      graphConfiguredCount.value++
    },
  )

  const missingCoreNodes = computed<Record<string, LGraphNode[]>>(() => {
    void graphConfiguredCount.value

    const rootGraph = useApp().rootGraphOrUndefined
    if (!rootGraph) return {}

    const missingNodes = collectAllNodes(rootGraph, isMissingCoreNode)
    return groupBy(missingNodes, (node) => String(node.properties.ver || ''))
  })

  const hasMissingNodes = computed(() => {
    return (
      missingNodePacks.value.length > 0 ||
      Object.keys(missingCoreNodes.value).length > 0 ||
      unresolvedNodeNames.value.length > 0
    )
  })

  watch(
    () => workflowStore.activeWorkflow,
    async () => {
      await startFetchWorkflowPacks()
    },
    { immediate: true },
  )

  return {
    missingNodePacks,
    missingCoreNodes,
    unresolvedNodeNames,
    hasMissingNodes,
    isLoading,
    error,
  }
})
