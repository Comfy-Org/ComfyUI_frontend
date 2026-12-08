import { defineStore } from 'pinia'
import { shallowRef, toRaw, watch } from 'vue'

import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import { useNodeReplacement } from '@/platform/workflowErrors/nodeReplacement/useNodeReplacement'
import { useErrorsTabRequestStore } from '@/platform/workflowErrors/panel/errorsTabRequestStore'
import { useApp } from '@/scripts/appInstance'

function compatibleSwap(node: LGraphNode) {
  return useNodeReplacementStore().getInstalledPackSwap(node, 'compatibility')
}

/** The open workflow's top-level nodes that have a compatible replacement, unless the user skipped the offer for that workflow. */
export const useCompatibilityOfferStore = defineStore(
  'compatibilityOffer',
  () => {
    const nodes = shallowRef<LGraphNode[]>([])
    const offered = new WeakSet<ComfyWorkflow>()
    const declined = new WeakSet<ComfyWorkflow>()

    function rescan(
      workflow: ComfyWorkflow | null,
      rootGraph: LGraph | undefined
    ): void {
      nodes.value =
        workflow && declined.has(toRaw(workflow))
          ? []
          : (rootGraph?.nodes.filter(compatibleSwap) ?? [])
    }

    function rescanActive(): void {
      rescan(useWorkflowStore().activeWorkflow, useApp().rootGraphOrUndefined)
    }

    watch(() => useSettingStore().get('Comfy.VueNodes.Enabled'), rescanActive)

    function offer(workflow: ComfyWorkflow, rootGraph: LGraph | undefined) {
      rescan(workflow, rootGraph)
      const raw = toRaw(workflow)
      if (!nodes.value.length || offered.has(raw)) return
      if (!useSettingStore().get('Comfy.RightSidePanel.ShowErrorsTab')) return
      offered.add(raw)
      useErrorsTabRequestStore().requestReveal()
    }

    function accept(): void {
      useNodeReplacement().replaceInstalledNodes(
        nodes.value,
        compatibleSwap,
        useApp().rootGraph
      )
      rescanActive()
    }

    function removeNode(node: LGraphNode): void {
      if (!nodes.value.includes(node)) return
      nodes.value = nodes.value.filter((listed) => listed !== node)
    }

    function decline(): void {
      const workflow = useWorkflowStore().activeWorkflow
      if (workflow) declined.add(toRaw(workflow))
      nodes.value = []
    }

    return { nodes, rescan, offer, accept, decline, removeNode }
  }
)
