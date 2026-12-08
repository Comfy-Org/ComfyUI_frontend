import { defineStore } from 'pinia'
import { shallowRef, toRaw } from 'vue'

import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import { useNodeReplacement } from '@/platform/workflowErrors/nodeReplacement/useNodeReplacement'
import { useErrorsTabRequestStore } from '@/platform/workflowErrors/panel/errorsTabRequestStore'
import { useApp } from '@/scripts/appInstance'

function compatibleSwap(node: LGraphNode) {
  return useNodeReplacementStore().getInstalledPackSwap(node, 'compatibility')
}

/** The open workflow's top-level nodes that have a compatible replacement; each newly loaded workflow with some asks for the Issues panel to be revealed. */
export const useCompatibilityOfferStore = defineStore(
  'compatibilityOffer',
  () => {
    const nodes = shallowRef<LGraphNode[]>([])
    const offered = new WeakSet<ComfyWorkflow>()

    function rescan(rootGraph: LGraph | undefined): void {
      nodes.value = rootGraph?.nodes.filter(compatibleSwap) ?? []
    }

    function offer(workflow: ComfyWorkflow, rootGraph: LGraph | undefined) {
      rescan(rootGraph)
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
      nodes.value = []
    }

    function removeNode(node: LGraphNode): void {
      nodes.value = nodes.value.filter((listed) => listed !== node)
    }

    function decline(): void {
      nodes.value = []
    }

    return { nodes, rescan, offer, accept, decline, removeNode }
  }
)
