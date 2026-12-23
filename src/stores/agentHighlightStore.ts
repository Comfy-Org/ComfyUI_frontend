import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { useTimeoutFn } from '@vueuse/core'
import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'

const TURN_SETTLE_MS = 1000

export interface EditingAgent {
  name: string
  icon: string
  /** CSS colors of the agent's cursor and of the text on its label. */
  color: { cursor: string; label: string }
  /** Ends the run this long after its last edit, for agents that report no turn end. */
  holdMs?: number
}

interface AgentEdits {
  agent: EditingAgent
  rootGraphId: RootGraphId
  /** Edited nodes, the latest last. */
  nodes: readonly NodeLocatorId[]
}

/** What one agent turn has edited in one workflow so far. */
export interface AgentEditRun extends AgentEdits {
  /** Nodes edited together in the latest update. */
  latestNodes: readonly NodeLocatorId[]
  phase: 'working' | 'finished'
  showsBanner: boolean
}

export const useAgentHighlightStore = defineStore('agentHighlight', () => {
  const run = shallowRef<AgentEditRun | null>(null)
  const isFollowing = ref(false)
  const endDelay = ref(TURN_SETTLE_MS)
  let currentTurnId: string | null = null
  const ending = useTimeoutFn(
    () => {
      if (run.value)
        run.value = { ...run.value, phase: 'finished', showsBanner: true }
    },
    endDelay,
    { immediate: false },
  )

  function endAfter(delay: number): void {
    endDelay.value = delay
    ending.start()
  }

  function startTurn(turnId: string | null): void {
    ending.stop()
    if (turnId === currentTurnId && run.value) {
      run.value = { ...run.value, phase: 'working' }
      return
    }
    currentTurnId = turnId
    run.value = null
  }

  function recordEdits({ agent, rootGraphId, nodes }: AgentEdits): void {
    if (nodes.length === 0) return
    ending.stop()
    const previous =
      run.value?.rootGraphId === rootGraphId ? run.value : undefined
    const earlier = previous?.nodes.filter((node) => !nodes.includes(node))
    run.value = {
      agent,
      rootGraphId,
      nodes: [...(earlier ?? []), ...nodes],
      latestNodes: nodes,
      phase: 'working',
      showsBanner: previous?.showsBanner ?? false,
    }
    if (agent.holdMs !== undefined) endAfter(agent.holdMs)
  }

  function finishTurn(): void {
    if (run.value?.phase === 'working') endAfter(TURN_SETTLE_MS)
  }

  function showBanner(): void {
    if (run.value && !run.value.showsBanner)
      run.value = { ...run.value, showsBanner: true }
  }

  function dismiss(): void {
    ending.stop()
    run.value = null
  }

  function resetWorkflow(rootGraphId: RootGraphId): void {
    if (run.value?.rootGraphId === rootGraphId) dismiss()
  }

  return {
    run,
    isFollowing,
    startTurn,
    recordEdits,
    finishTurn,
    showBanner,
    dismiss,
    resetWorkflow,
  }
})
