import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { WorkflowNodes } from './agentHighlightStore'
import { useAgentHighlightStore } from './agentHighlightStore'

const rootGraphId = toRootGraphId('graph-1')
const chatId = 'chat-1'
const agent = {
  name: 'Comfy Agent',
  icon: 'icon-[lucide--astroid]',
  color: { cursor: 'white', label: 'black' },
}
const [first, second] = [1, 2].map((id) =>
  createNodeLocatorId(null, toNodeId(id)),
)

const atStart = workflowWith(first, second)

function workflowWith(...nodes: NodeLocatorId[]): WorkflowNodes {
  return { rootGraphId, readNodes: () => new Set(nodes) }
}

type Edits = Parameters<
  ReturnType<typeof useAgentHighlightStore>['recordEdits']
>[0]

function record(edits: Partial<Edits>) {
  useAgentHighlightStore().recordEdits({
    agent,
    chatId,
    rootGraphId,
    nodes: [],
    removedNodes: [],
    ...edits,
  })
}

describe(useAgentHighlightStore, () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    useAgentHighlightStore().openChat(chatId)
  })

  it('keeps each node once, the latest edit last, until the turn ends', () => {
    const store = useAgentHighlightStore()
    store.startTurn(chatId, 'turn-1', atStart)
    record({ nodes: [first, second] })
    record({ nodes: [first] })
    vi.advanceTimersByTime(60_000)

    expect(store.runIn(rootGraphId)).toMatchObject({
      nodes: [second, first],
      latestNodes: [first],
      phase: 'working',
    })
    store.finishTurn(chatId)
    vi.advanceTimersByTime(1000)
    expect(store.runIn(rootGraphId)).toMatchObject({ phase: 'finished' })
  })

  it('has no latest nodes after an update that only deleted, but still counts the earlier ones', () => {
    const store = useAgentHighlightStore()
    store.startTurn(chatId, 'turn-1', atStart)
    record({ nodes: [] })
    expect(store.runIn(rootGraphId)).toBeNull()

    record({ nodes: [first, second] })
    record({ nodes: [] })
    expect(store.runIn(rootGraphId)).toMatchObject({
      nodes: [first, second],
      latestNodes: [],
      phase: 'working',
    })
  })

  it('collects deleted nodes that were there when the turn started, each once', () => {
    const store = useAgentHighlightStore()
    const addedLater = createNodeLocatorId(null, toNodeId(3))
    store.startTurn(chatId, 'turn-1', atStart)
    record({ removedNodes: [addedLater] })
    expect(store.runIn(rootGraphId)).toBeNull()

    record({ removedNodes: [first, addedLater] })
    record({ removedNodes: [first, second] })
    expect(store.runIn(rootGraphId)).toMatchObject({
      nodes: [],
      latestNodes: [],
      removedNodes: [first, second],
      phase: 'working',
    })
  })

  it('lists a node as either edited or deleted, whichever came last', () => {
    const store = useAgentHighlightStore()
    store.startTurn(chatId, 'turn-1', atStart)
    record({ nodes: [first, second] })
    record({ removedNodes: [first] })
    expect(store.runIn(rootGraphId)).toMatchObject({
      nodes: [second],
      removedNodes: [first],
    })

    record({ nodes: [first] })
    expect(store.runIn(rootGraphId)).toMatchObject({
      nodes: [second, first],
      removedNodes: [],
    })
  })

  it('has nothing to show once the agent deletes the only node it added', () => {
    const store = useAgentHighlightStore()
    const added = createNodeLocatorId(null, toNodeId(3))
    store.startTurn(chatId, 'turn-1', atStart)
    record({ nodes: [added] })
    record({ removedNodes: [added] })

    expect(store.runIn(rootGraphId)).toBeNull()
  })

  it('keeps comparing with the start of the turn when it resumes before any edit', () => {
    const store = useAgentHighlightStore()
    store.startTurn(chatId, 'turn-1', workflowWith(first))
    store.startTurn(chatId, 'turn-1', atStart)
    record({ removedNodes: [first, second] })

    expect(store.runIn(rootGraphId)).toMatchObject({ removedNodes: [first] })
  })

  it('compares a workflow opened mid-turn with how it was before its first edit', () => {
    const store = useAgentHighlightStore()
    const otherGraphId = toRootGraphId('graph-2')
    store.startTurn(chatId, 'turn-1', atStart)
    store.prepareEdit(chatId, {
      ...workflowWith(first),
      rootGraphId: otherGraphId,
    })
    record({ rootGraphId: otherGraphId, nodes: [second] })
    store.prepareEdit(chatId, { ...atStart, rootGraphId: otherGraphId })
    record({ rootGraphId: otherGraphId, removedNodes: [first, second] })

    expect(store.runIn(otherGraphId)?.removedNodes).toEqual([first])
  })

  it('lists the nodes of a workflow once per turn', () => {
    const store = useAgentHighlightStore()
    const workflow = { rootGraphId, readNodes: vi.fn(() => new Set([first])) }
    store.startTurn(chatId, 'turn-1', workflow)
    store.prepareEdit(chatId, workflow)
    record({ nodes: [first] })
    store.prepareEdit(chatId, workflow)
    expect(workflow.readNodes).toHaveBeenCalledOnce()

    store.startTurn(chatId, 'turn-2', workflow)
    expect(workflow.readNodes).toHaveBeenCalledTimes(2)
  })

  it('counts deletes of a turn it never saw start', () => {
    const store = useAgentHighlightStore()
    store.prepareEdit(chatId, atStart)
    record({ removedNodes: [first] })

    expect(store.runIn(rootGraphId)).toMatchObject({ removedNodes: [first] })
  })

  it('keeps the edits of each workflow apart', () => {
    const store = useAgentHighlightStore()
    const otherGraphId = toRootGraphId('graph-2')
    record({ nodes: [first] })
    record({ rootGraphId: otherGraphId, nodes: [second] })
    store.resetWorkflow(otherGraphId)

    expect(store.runIn(rootGraphId)).toMatchObject({ nodes: [first] })
    expect(store.runIn(otherGraphId)).toBeNull()
  })

  it.for([
    ['before', []],
    ['after', [first]],
  ] as const)(
    'counts deletes in a workflow that was reset %s the first edit of the turn',
    ([, edited]) => {
      const store = useAgentHighlightStore()
      const inNewGraph = createNodeLocatorId(null, toNodeId(3))
      store.startTurn(chatId, 'turn-1', atStart)
      record({ nodes: edited })
      store.resetWorkflow(rootGraphId)
      store.prepareEdit(chatId, workflowWith(inNewGraph))
      record({ removedNodes: [inNewGraph, first] })

      expect(store.runIn(rootGraphId)?.removedNodes).toEqual([inNewGraph])
    },
  )

  it('keeps comparing with the start of the turn after a dismiss', () => {
    const store = useAgentHighlightStore()
    store.startTurn(chatId, 'turn-1', atStart)
    record({ nodes: [first] })
    store.dismiss(rootGraphId)
    store.prepareEdit(chatId, workflowWith())
    record({ removedNodes: [second] })

    expect(store.runIn(rootGraphId)?.removedNodes).toEqual([second])
  })

  it('treats a brief idle dip as the same turn', () => {
    const store = useAgentHighlightStore()
    store.startTurn(chatId, 'turn-1', atStart)
    record({ nodes: [first] })
    store.finishTurn(chatId)
    vi.advanceTimersByTime(500)
    store.startTurn(chatId, 'turn-1', atStart)
    vi.advanceTimersByTime(5000)

    expect(store.runIn(rootGraphId)).toMatchObject({
      nodes: [first],
      phase: 'working',
    })
  })

  it('starts the next turn empty', () => {
    const store = useAgentHighlightStore()
    store.startTurn(chatId, 'turn-1', atStart)
    record({ nodes: [first] })
    store.finishTurn(chatId)
    store.startTurn(chatId, 'turn-2', atStart)
    expect(store.runIn(rootGraphId)).toBeNull()

    record({ nodes: [second] })
    expect(store.runIn(rootGraphId)).toMatchObject({
      nodes: [second],
      phase: 'working',
    })
  })

  it('keeps the edits when the live turn comes back as a snapshot under another id', () => {
    const store = useAgentHighlightStore()
    store.startTurn(chatId, 'turn-1', atStart)
    record({ nodes: [first] })
    store.continueTurn(chatId, 'snapshot-of-turn-1', atStart)

    expect(store.runIn(rootGraphId)).toMatchObject({
      nodes: [first],
      phase: 'working',
    })
  })

  it.for([0, 1000])(
    'keeps edits that arrived before the snapshot named their turn (%i ms after they settled)',
    (settled) => {
      const store = useAgentHighlightStore()
      store.prepareEdit(chatId, workflowWith(first))
      record({ nodes: [second] })
      store.finishTurn(chatId)
      vi.advanceTimersByTime(settled)
      store.continueTurn(chatId, 'turn-1', workflowWith(first, second))
      record({ removedNodes: [second] })

      expect(store.runIn(rootGraphId)).toBeNull()

      store.startTurn(chatId, 'turn-1', workflowWith(first))
      record({ removedNodes: [first] })
      expect(store.runIn(rootGraphId)).toMatchObject({
        removedNodes: [first],
        phase: 'working',
      })
    },
  )

  it.for([0, 1000])(
    'starts fresh when a later turn comes as a snapshot after a finished one (%i ms after it settled)',
    (settled) => {
      const store = useAgentHighlightStore()
      store.startTurn(chatId, 'turn-1', workflowWith())
      record({ nodes: [first] })
      store.finishTurn(chatId)
      vi.advanceTimersByTime(settled)
      store.continueTurn(chatId, 'turn-2', workflowWith(first))
      record({ removedNodes: [first] })

      expect(store.runIn(rootGraphId)).toMatchObject({
        nodes: [],
        removedNodes: [first],
        phase: 'working',
      })
    },
  )

  it('keeps a turn while another chat with a working agent is open', () => {
    const store = useAgentHighlightStore()
    store.startTurn(chatId, 'turn-1', atStart)
    record({ nodes: [first] })

    store.openChat('chat-2')
    store.startTurn('chat-2', 'turn-2', atStart)
    record({ chatId: 'chat-2', nodes: [second] })
    expect(store.runIn(rootGraphId)).toMatchObject({ nodes: [second] })
    store.finishTurn('chat-2')

    store.openChat(chatId)
    store.startTurn(chatId, 'turn-1', workflowWith())
    record({ removedNodes: [second] })
    vi.advanceTimersByTime(1000)
    expect(store.runIn(rootGraphId)).toMatchObject({
      nodes: [first],
      removedNodes: [second],
      phase: 'working',
    })

    store.openChat('chat-2')
    expect(store.runIn(rootGraphId)).toMatchObject({
      nodes: [second],
      phase: 'finished',
    })
  })

  it('dismisses only the summary of the open chat', () => {
    const store = useAgentHighlightStore()
    record({ nodes: [first] })
    record({ chatId: 'chat-2', nodes: [second] })
    store.dismiss(rootGraphId)
    expect(store.runIn(rootGraphId)).toBeNull()

    store.openChat('chat-2')
    expect(store.runIn(rootGraphId)).toMatchObject({ nodes: [second] })
  })
})
