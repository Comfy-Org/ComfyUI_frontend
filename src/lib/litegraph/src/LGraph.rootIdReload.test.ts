import { describe, expect, it } from 'vitest'

import { LGraph } from '@/lib/litegraph/src/litegraph'

import { uniqueSubgraphNodeIds } from './__fixtures__/uniqueSubgraphNodeIds'

function payload() {
  return structuredClone(uniqueSubgraphNodeIds)
}

/**
 * A root graph only leaves its saved id when another live root already holds
 * that id. These cases pin down which loads can end up on a fresh id.
 */
describe('root graph id across a reload', () => {
  it('keeps the saved id when the same graph is reloaded with subgraphs', () => {
    const graph = new LGraph(payload())
    const savedId = graph.id
    expect(savedId).toBe(uniqueSubgraphNodeIds.id)

    graph.configure(JSON.parse(JSON.stringify(graph.serialize())))

    expect(graph.id).toBe(savedId)
  })

  it('keeps the saved id after the graph reads its state between clear and configure', () => {
    const graph = new LGraph(payload())
    const savedId = graph.id

    graph.clear()
    void graph.revision
    void graph.state
    graph.configure(payload())

    expect(graph.id).toBe(savedId)
  })

  it('keeps the saved id on a new root once the previous root was cleared', () => {
    const previous = new LGraph(payload())
    previous.clear()

    const next = new LGraph(payload())

    expect(next.id).toBe(uniqueSubgraphNodeIds.id)
  })

  it('moves a second live root with the same saved id to a fresh id', () => {
    const open = new LGraph(payload())

    const second = new LGraph(payload())

    expect(open.id).toBe(uniqueSubgraphNodeIds.id)
    expect(second.id).not.toBe(uniqueSubgraphNodeIds.id)
  })
})
