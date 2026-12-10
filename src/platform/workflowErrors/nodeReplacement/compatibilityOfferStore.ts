import { defineStore } from 'pinia'
import { computed, shallowReactive } from 'vue'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { nodeTypesMayStillArrive } from '@/platform/customNodes/lateLoading/lateNodeTypes'
import { isIssuesTabEnabled } from '@/platform/settings/missingWarningVisibility'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type {
  OfferEvent,
  OfferState
} from '@/platform/workflowErrors/nodeReplacement/compatibilityOfferState'
import { nextOfferState } from '@/platform/workflowErrors/nodeReplacement/compatibilityOfferState'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import { useNodeReplacement } from '@/platform/workflowErrors/nodeReplacement/useNodeReplacement'
import { useApp } from '@/scripts/appInstance'

/**
 * The root graph's nodes that have a compatible replacement, unless the active
 * workflow skipped the offer, and whether its load still owes an Issues reveal.
 * Each event applies to the active workflow.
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

    function dispatch(event: OfferEvent): void {
      const workflow = useWorkflowStore().activeWorkflow
      if (!workflow) return
      const state = states.get(workflow) ?? 'unseen'
      const next = nextOfferState(state, event)
      if (next !== state) states.set(workflow, next)
    }

    function settleLoadIfReady(): void {
      const awaitingReplacements =
        replacements.isEnabled && !replacements.isLoaded
      if (awaitingReplacements || nodeTypesMayStillArrive()) return
      dispatch({
        type: 'loadSettled',
        offered: !!nodes.value.length && isIssuesTabEnabled()
      })
    }

    function warningsShown({ silent = false } = {}): void {
      dispatch({ type: 'warningsShown', silent })
      settleLoadIfReady()
    }

    function replacementsLoaded(): void {
      settleLoadIfReady()
    }

    function markRevealed(): void {
      dispatch({ type: 'revealed' })
    }

    function accept(): void {
      useNodeReplacement().replaceInstalledNodes(
        nodes.value,
        compatibleSwap,
        useApp().rootGraphOrUndefined ?? null
      )
    }

    function decline(): void {
      dispatch({ type: 'declined' })
    }

    return {
      nodes,
      revealPending,
      warningsShown,
      replacementsLoaded,
      markRevealed,
      accept,
      decline
    }
  }
)
