import { defineStore } from 'pinia'
import { computed, shallowReactive } from 'vue'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import { useNodeReplacement } from '@/platform/workflowErrors/nodeReplacement/useNodeReplacement'
import { useErrorsTabRequestStore } from '@/platform/workflowErrors/panel/errorsTabRequestStore'
import { useApp } from '@/scripts/appInstance'

/**
 * The active workflow's top-level nodes that have a compatible replacement,
 * derived from the app's root graph until the user skips the offer for it.
 */
export const useCompatibilityOfferStore = defineStore(
  'compatibilityOffer',
  () => {
    const offered = new WeakSet<ComfyWorkflow>()
    const declined = shallowReactive(new WeakSet<ComfyWorkflow>())
    const replacements = useNodeReplacementStore()

    function compatibleSwap(node: LGraphNode) {
      return replacements.getInstalledPackSwap(node, 'compatibility')
    }

    const nodes = computed(() => {
      const workflow = useWorkflowStore().activeWorkflow
      const types = replacements.compatibilityTypes
      if (!types.size || (workflow && declined.has(workflow))) return []
      return (
        useApp().rootGraphOrUndefined?.nodes.filter(
          (node) => types.has(node.type) && compatibleSwap(node)
        ) ?? []
      )
    })

    function offer(): void {
      const workflow = useWorkflowStore().activeWorkflow
      if (!workflow || !nodes.value.length || offered.has(workflow)) return
      if (!useSettingStore().get('Comfy.RightSidePanel.ShowErrorsTab')) return
      offered.add(workflow)
      useErrorsTabRequestStore().requestReveal()
    }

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

    return { nodes, offer, accept, decline }
  }
)
