import type { NodeProperty } from '@comfyorg/litegraph/LGraphNode'
import type { LGraphNode } from '@comfyorg/litegraph/litegraph'
import { collectAllNodes } from '@comfyorg/litegraph/utils/graphTraversalUtil'
import { createSharedComposable, useEventListener } from '@vueuse/core'
import { groupBy } from 'es-toolkit/compat'
import { computed, ref, watch } from 'vue'

import { useWorkflowPacks } from '@/platform/customNodes/manager/composables/nodePack/useWorkflowPacks'
import { useComfyManagerStore } from '@/platform/customNodes/manager/stores/comfyManagerStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useApp } from '@/scripts/appInstance'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import type { components } from '@/types/comfyRegistryTypes'

/**
 * Composable to find missing NodePacks from workflow
 * Automatically fetches workflow pack data when initialized
 * This is a shared singleton composable - all components use the same instance
 */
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

  // Filter only uninstalled packs from workflow packs
  const missingNodePacks = computed(() => {
    if (!workflowPacks.value.length) return []
    return filterMissingPacks(workflowPacks.value)
  })

  /**
   * Check if a pack is the ComfyUI builtin node pack (nodes that come pre-installed)
   * @param packId - The id of the pack to check
   * @returns True if the pack is the comfy-core pack, false otherwise
   */
  const isCorePack = (packId: NodeProperty) => {
    return packId === 'comfy-core'
  }

  /**
   * Check if a node is a missing core node
   * A missing core node is a node that is in the workflow and originates from
   * the comfy-core pack (pre-installed) but not registered in the node def
   * store (the node def was not found on the server)
   * @param node - The node to check
   * @returns True if the node is a missing core node, false otherwise
   */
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

  // Check if workflow has any missing nodes
  const hasMissingNodes = computed(() => {
    return (
      missingNodePacks.value.length > 0 ||
      Object.keys(missingCoreNodes.value).length > 0 ||
      unresolvedNodeNames.value.length > 0
    )
  })

  // Re-fetch workflow packs when active workflow changes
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
