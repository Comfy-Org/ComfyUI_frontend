import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { defineStore } from 'pinia'
import { computed, ref, shallowReactive } from 'vue'

const TURN_SETTLE_MS = 1000

export interface EditingAgent {
  name: string
  icon: string
  color: { cursor: string; label: string }
  holdMs?: number
}

/** The nodes a workflow holds at one moment. */
export interface WorkflowNodes {
  rootGraphId: RootGraphId
  nodes: ReadonlySet<NodeLocatorId>
}

type ReadWorkflowNodes = () => WorkflowNodes | null

interface AgentEdits {
  agent: EditingAgent
  chatId: string
  rootGraphId: RootGraphId
  nodes: readonly NodeLocatorId[]
  removedNodes: readonly NodeLocatorId[]
}

interface WorkflowEdits {
  agent: EditingAgent
  nodes: readonly NodeLocatorId[]
  latestNodes: readonly NodeLocatorId[]
  removedNodes: readonly NodeLocatorId[]
}

type TurnPhase = 'working' | 'finished'

interface ChatTurn {
  turnId: string | null
  phase: TurnPhase
  edits: ReadonlyMap<RootGraphId, WorkflowEdits>
  nodesAtStart: ReadonlyMap<RootGraphId, ReadonlySet<NodeLocatorId>>
}

/** What the open chat's latest turn did to one workflow; the latest edited node comes last. */
export interface AgentEditRun extends WorkflowEdits {
  phase: TurnPhase
}

function newTurn(turnId: string | null): ChatTurn {
  return {
    turnId,
    phase: 'working',
    edits: new Map(),
    nodesAtStart: new Map(),
  }
}

function withNodesAtStart(turn: ChatTurn, read: ReadWorkflowNodes): ChatTurn {
  const workflow = read()
  if (!workflow || turn.nodesAtStart.has(workflow.rootGraphId)) return turn
  return {
    ...turn,
    nodesAtStart: new Map(turn.nodesAtStart).set(
      workflow.rootGraphId,
      workflow.nodes,
    ),
  }
}

export const useAgentHighlightStore = defineStore('agentHighlight', () => {
  const turns = shallowReactive(new Map<string, ChatTurn>())
  const endings = new Map<string, ReturnType<typeof setTimeout>>()
  const openChatId = ref<string | null>(null)
  const openTurn = computed(() =>
    openChatId.value === null ? undefined : turns.get(openChatId.value),
  )
  const openTurnKey = computed(() =>
    openTurn.value ? `${openChatId.value}:${openTurn.value.turnId}` : null,
  )

  function runIn(rootGraphId: RootGraphId): AgentEditRun | null {
    const edits = openTurn.value?.edits.get(rootGraphId)
    return edits && openTurn.value
      ? { ...edits, phase: openTurn.value.phase }
      : null
  }

  function cancelEnding(chatId: string): void {
    clearTimeout(endings.get(chatId))
    endings.delete(chatId)
  }

  function setPhase(chatId: string, phase: TurnPhase): void {
    const turn = turns.get(chatId)
    if (turn && turn.phase !== phase) turns.set(chatId, { ...turn, phase })
  }

  function endAfter(chatId: string, delay: number): void {
    cancelEnding(chatId)
    endings.set(
      chatId,
      setTimeout(() => {
        endings.delete(chatId)
        setPhase(chatId, 'finished')
      }, delay),
    )
  }

  function openChat(chatId: string | null): void {
    openChatId.value = chatId
  }

  function startTurn(
    chatId: string,
    turnId: string,
    readNodes: ReadWorkflowNodes,
  ): void {
    cancelEnding(chatId)
    if (turns.get(chatId)?.turnId === turnId) {
      setPhase(chatId, 'working')
      return
    }
    turns.set(chatId, withNodesAtStart(newTurn(turnId), readNodes))
  }

  function prepareEdit(chatId: string, readNodes: ReadWorkflowNodes): void {
    turns.set(
      chatId,
      withNodesAtStart(turns.get(chatId) ?? newTurn(null), readNodes),
    )
  }

  function recordEdits({
    agent,
    chatId,
    rootGraphId,
    nodes,
    removedNodes,
  }: AgentEdits): void {
    const turn = turns.get(chatId) ?? newTurn(null)
    const previous = turn.edits.get(rootGraphId)
    const atStart = turn.nodesAtStart.get(rootGraphId)
    const removed = removedNodes.filter((node) => atStart?.has(node))
    if (nodes.length === 0 && removed.length === 0 && !previous) return
    cancelEnding(chatId)
    const { nodes: earlier = [], removedNodes: removedEarlier = [] } =
      previous ?? {}
    const edits: WorkflowEdits = {
      agent,
      nodes: [...earlier.filter((node) => !nodes.includes(node)), ...nodes],
      latestNodes: nodes,
      removedNodes: [...new Set([...removedEarlier, ...removed])],
    }
    turns.set(chatId, {
      ...turn,
      phase: 'working',
      edits: new Map(turn.edits).set(rootGraphId, edits),
    })
    if (agent.holdMs !== undefined) endAfter(chatId, agent.holdMs)
  }

  function finishTurn(chatId: string): void {
    if (turns.get(chatId)?.phase === 'working') endAfter(chatId, TURN_SETTLE_MS)
  }

  function forgetEdits(chatId: string, rootGraphId: RootGraphId): void {
    const turn = turns.get(chatId)
    if (!turn?.edits.has(rootGraphId)) return
    const edits = new Map(turn.edits)
    edits.delete(rootGraphId)
    turns.set(chatId, { ...turn, edits })
  }

  function dismiss(rootGraphId: RootGraphId): void {
    if (openChatId.value !== null) forgetEdits(openChatId.value, rootGraphId)
  }

  function resetWorkflow(rootGraphId: RootGraphId): void {
    for (const chatId of turns.keys()) forgetEdits(chatId, rootGraphId)
  }

  return {
    openTurnKey,
    runIn,
    openChat,
    startTurn,
    prepareEdit,
    recordEdits,
    finishTurn,
    dismiss,
    resetWorkflow,
  }
})
