import { defineStore } from 'pinia'
import { computed, shallowReactive } from 'vue'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import { useNodeReplacement } from '@/platform/workflowErrors/nodeReplacement/useNodeReplacement'
import { useApp } from '@/scripts/appInstance'

/**
 * The root graph's nodes that have an installed compatible replacement, unless
 * the active workflow skipped the offer.
 */
export const useCompatibilityOfferStore = defineStore(
  'compatibilityOffer',
  () => {
    const declined = shallowReactive(new WeakSet<ComfyWorkflow>())
    const replacements = useNodeReplacementStore()

    function compatibleSwap(node: LGraphNode) {
      return replacements.getInstalledPackSwap(node, 'compatibility')
    }

    const nodes = computed(() => {
      const types = replacements.compatibilityTypes
      const workflow = useWorkflowStore().activeWorkflow
      if (!types.size || (workflow && declined.has(workflow))) return []
      return (
        useApp().rootGraphOrUndefined?.nodes.filter(
          (node) => types.has(node.type) && compatibleSwap(node)
        ) ?? []
      )
    })

    function accept(): void {
      useNodeReplacement().replaceInstalledNodes(
        nodes.value,
        compatibleSwap,
        useApp().rootGraphOrUndefined ?? null
      )
    }

    function decline(): void {
      const workflow = useWorkflowStore().activeWorkflow
      if (workflow) declined.add(workflow)
    }

    return { nodes, accept, decline }
  }
)
