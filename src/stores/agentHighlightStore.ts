import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { difference, union } from 'es-toolkit'
import { defineStore } from 'pinia'
import { computed, ref, shallowReactive } from 'vue'

const TURN_SETTLE_MS = 1000

interface EditingAgent {
  name: string
  icon: string
  color: { cursor: string; label: string }
}

/** An open workflow, and a way to list the nodes it holds right now. */
export interface WorkflowNodes {
  rootGraphId: RootGraphId
  readNodes: () => ReadonlySet<NodeLocatorId>
}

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

function withNodesAtStart(
  turn: ChatTurn,
  workflow: WorkflowNodes | null,
): ChatTurn {
  if (!workflow || turn.nodesAtStart.has(workflow.rootGraphId)) return turn
  return {
    ...turn,
    nodesAtStart: new Map(turn.nodesAtStart).set(
      workflow.rootGraphId,
      workflow.readNodes(),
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
    workflow: WorkflowNodes | null,
  ): void {
    cancelEnding(chatId)
    if (turns.get(chatId)?.turnId === turnId) {
      setPhase(chatId, 'working')
      return
    }
    turns.set(chatId, withNodesAtStart(newTurn(turnId), workflow))
  }

  /**
   * A turn that arrives as a snapshot: the live turn resumed under another id
   * keeps its edits, and so do edits that arrived before any turn was known
   * (the snapshot names the turn that made them). A later turn after a
   * finished one starts fresh.
   */
  function continueTurn(
    chatId: string,
    turnId: string,
    workflow: WorkflowNodes | null,
  ): void {
    const turn = turns.get(chatId)
    if (turn?.turnId === null) {
      cancelEnding(chatId)
      turns.set(
        chatId,
        withNodesAtStart({ ...turn, turnId, phase: 'working' }, workflow),
      )
      return
    }
    const isLive =
      turn?.phase === 'working' &&
      !endings.has(chatId) &&
      turn.turnId !== turnId
    if (!isLive) startTurn(chatId, turnId, workflow)
  }

  function prepareEdit(chatId: string, workflow: WorkflowNodes | null): void {
    turns.set(
      chatId,
      withNodesAtStart(turns.get(chatId) ?? newTurn(null), workflow),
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
    const { nodes: earlier = [], removedNodes: removedEarlier = [] } =
      turn.edits.get(rootGraphId) ?? {}
    const atStart = turn.nodesAtStart.get(rootGraphId)
    const removed = removedNodes.filter((node) => atStart?.has(node))
    const edits: WorkflowEdits = {
      agent,
      nodes: [...difference(earlier, [...nodes, ...removedNodes]), ...nodes],
      latestNodes: nodes,
      removedNodes: difference(union(removedEarlier, removed), nodes),
    }
    if (edits.nodes.length === 0 && edits.removedNodes.length === 0) {
      forgetEdits(chatId, rootGraphId)
      return
    }
    cancelEnding(chatId)
    turns.set(chatId, {
      ...turn,
      phase: 'working',
      edits: new Map(turn.edits).set(rootGraphId, edits),
    })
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

  function forgetNodesAtStart(chatId: string, rootGraphId: RootGraphId): void {
    const turn = turns.get(chatId)
    if (!turn?.nodesAtStart.has(rootGraphId)) return
    const nodesAtStart = new Map(turn.nodesAtStart)
    nodesAtStart.delete(rootGraphId)
    turns.set(chatId, { ...turn, nodesAtStart })
  }

  function dismiss(rootGraphId: RootGraphId): void {
    if (openChatId.value !== null) forgetEdits(openChatId.value, rootGraphId)
  }

  function resetWorkflow(rootGraphId: RootGraphId): void {
    for (const chatId of turns.keys()) {
      forgetEdits(chatId, rootGraphId)
      forgetNodesAtStart(chatId, rootGraphId)
    }
  }

  return {
    runIn,
    openChat,
    startTurn,
    continueTurn,
    prepareEdit,
    recordEdits,
    finishTurn,
    dismiss,
    resetWorkflow,
  }
})
