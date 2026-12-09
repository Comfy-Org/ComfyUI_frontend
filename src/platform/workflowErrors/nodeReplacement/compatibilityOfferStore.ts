import { defineStore } from 'pinia'
import { computed, shallowReactive } from 'vue'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { nodeTypesMayStillArrive } from '@/platform/customNodes/lateLoading/lateNodeTypes'
import { isIssuesTabEnabled } from '@/platform/settings/missingWarningVisibility'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import { useNodeReplacement } from '@/platform/workflowErrors/nodeReplacement/useNodeReplacement'
import { useApp } from '@/scripts/appInstance'

type OfferState = 'revealOwed' | 'settled' | 'declined'

/**
 * The root graph's nodes that have a compatible replacement, unless the active
 * workflow skipped the offer, and whether its load still owes an Issues reveal.
 */
export const useCompatibilityOfferStore = defineStore(
  'compatibilityOffer',
  () => {
    const states = shallowReactive(new WeakMap<ComfyWorkflow, OfferState>())
    const replacements = useNodeReplacementStore()

    function compatibleSwap(node: LGraphNode) {
      return replacements.getInstalledPackSwap(node, 'compatibility')
    }

    function activeState() {
      const workflow = useWorkflowStore().activeWorkflow
      return workflow && states.get(workflow)
    }

    const nodes = computed(() => {
      const types = replacements.compatibilityTypes
      if (!types.size || activeState() === 'declined') return []
      return (
        useApp().rootGraphOrUndefined?.nodes.filter(
          (node) => types.has(node.type) && compatibleSwap(node)
        ) ?? []
      )
    })

    const revealPending = computed(
      () => activeState() === 'revealOwed' && !!nodes.value.length
    )

    function setActiveState(state: OfferState): void {
      const workflow = useWorkflowStore().activeWorkflow
      if (workflow) states.set(workflow, state)
    }

    function decideReveal({ silent = false } = {}): void {
      const workflow = useWorkflowStore().activeWorkflow
      if (!workflow || states.has(workflow)) return
      const awaitingReplacements =
        replacements.isEnabled && !replacements.isLoaded
      if (awaitingReplacements || nodeTypesMayStillArrive()) return
      states.set(
        workflow,
        !silent && nodes.value.length && isIssuesTabEnabled()
          ? 'revealOwed'
          : 'settled'
      )
    }

    function markRevealed(): void {
      setActiveState('settled')
    }

    function accept(): void {
      useNodeReplacement().replaceInstalledNodes(
        nodes.value,
        compatibleSwap,
        useApp().rootGraphOrUndefined ?? null
      )
    }

    function decline(): void {
      setActiveState('declined')
    }

    return {
      nodes,
      revealPending,
      decideReveal,
      markRevealed,
      accept,
      decline
    }
  }
)
