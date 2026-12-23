import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAgentHighlightStore } from './agentHighlightStore'

const rootGraphId = toRootGraphId('graph-1')
const agent = {
  name: 'Comfy Agent',
  icon: 'icon-[lucide--astroid]',
  color: { cursor: 'white', label: 'black' },
}
const [first, second] = [1, 2].map((id) =>
  createNodeLocatorId(null, toNodeId(id)),
)

describe(useAgentHighlightStore, () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('keeps each node once, the latest edit last, until the turn ends', () => {
    const store = useAgentHighlightStore()
    store.startTurn('turn-1')
    store.recordEdits({ agent, rootGraphId, nodes: [first, second] })
    store.recordEdits({ agent, rootGraphId, nodes: [first] })
    vi.advanceTimersByTime(60_000)

    expect(store.run).toMatchObject({
      nodes: [second, first],
      latestNodes: [first],
      phase: 'working',
    })
    store.finishTurn()
    vi.advanceTimersByTime(1000)
    expect(store.run).toMatchObject({ phase: 'finished', showsBanner: true })
  })

  it('treats a brief idle dip as the same turn', () => {
    const store = useAgentHighlightStore()
    store.startTurn('turn-1')
    store.recordEdits({ agent, rootGraphId, nodes: [first] })
    store.finishTurn()
    vi.advanceTimersByTime(500)
    store.startTurn('turn-1')
    vi.advanceTimersByTime(5000)

    expect(store.run).toMatchObject({ nodes: [first], phase: 'working' })
  })

  it('starts the next turn empty', () => {
    const store = useAgentHighlightStore()
    store.startTurn('turn-1')
    store.recordEdits({ agent, rootGraphId, nodes: [first] })
    store.finishTurn()
    store.startTurn('turn-2')
    expect(store.run).toBeNull()

    store.recordEdits({ agent, rootGraphId, nodes: [second] })
    expect(store.run).toMatchObject({ nodes: [second], showsBanner: false })
  })

  it('ends on its own after the hold of an agent that reports no turn end', () => {
    const store = useAgentHighlightStore()
    const nodes = [first]
    const outsideAgent = { ...agent, holdMs: 2000 }
    store.recordEdits({ agent: outsideAgent, rootGraphId, nodes })
    vi.advanceTimersByTime(1500)
    store.recordEdits({ agent: outsideAgent, rootGraphId, nodes })
    vi.advanceTimersByTime(1500)
    expect(store.run).toMatchObject({ phase: 'working' })

    vi.advanceTimersByTime(500)
    expect(store.run).toMatchObject({ phase: 'finished' })
  })
})
