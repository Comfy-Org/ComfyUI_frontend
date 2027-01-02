import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, watchSyncEffect } from 'vue'

import type { LGraph } from '@/lib/litegraph/src/LGraph'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { createBoundaryLinkedSubgraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { app } from '@/scripts/app'

import { useLiveGraphNode } from './useLiveGraphNode'

vi.mock(import('@/scripts/app'))

function graphWithSubgraph() {
  const fixture = createBoundaryLinkedSubgraph()
  fixture.rootGraph.subgraphs.set(fixture.subgraph.id, fixture.subgraph)
  vi.spyOn(app, 'rootGraphOrUndefined', 'get').mockReturnValue(
    fixture.rootGraph,
  )
  const interiorAtId = () =>
    fixture.rootGraph.subgraphs
      .get(fixture.subgraph.id)
      ?.getNodeById(fixture.interior.id)
  return { ...fixture, interiorAtId }
}

function liveNode(resolve: () => LGraphNode | null | undefined) {
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const live = scope.run(() => useLiveGraphNode(resolve))
  assert.exists(live)
  return { live, scope }
}

describe(useLiveGraphNode, () => {
  it('follows an unlinked node replaced under its id in its own subgraph, even when read mid-remove', () => {
    const { rootGraph, subgraph } = graphWithSubgraph()
    const node = new LGraphNode('Node')
    subgraph.add(node)
    const { live, scope } = liveNode(() =>
      rootGraph.subgraphs.get(subgraph.id)?.getNodeById(node.id),
    )
    scope.run(() => watchSyncEffect(() => void live.value))
    expect(live.value).toBe(node)

    subgraph.remove(node)
    const replacement = new LGraphNode('Node')
    replacement.id = node.id
    subgraph.add(replacement)

    expect(live.value).toBe(replacement)
  })

  it('drops a node removed from its graph', () => {
    const { rootGraph } = graphWithSubgraph()
    const node = new LGraphNode('Node')
    rootGraph.add(node)
    const { live } = liveNode(() => rootGraph.getNodeById(node.id))
    expect(live.value).toBe(node)

    rootGraph.remove(node)

    expect(live.value).toBeUndefined()
  })

  it.for([
    { name: 'unlinked', link: () => {} },
    {
      name: 'linked',
      link: (graph: LGraph, node: LGraphNode) => {
        const source = new LGraphNode('Source')
        source.addOutput('value', 'number')
        node.addInput('value', 'number')
        graph.add(source)
        source.connect(0, node, 0)
      },
    },
  ])(
    'drops a removed $name node while a synchronous reader is active',
    ({ link }) => {
      const { rootGraph } = graphWithSubgraph()
      const node = new LGraphNode('Node')
      rootGraph.add(node)
      link(rootGraph, node)
      const { live, scope } = liveNode(() => rootGraph.getNodeById(node.id))
      scope.run(() => watchSyncEffect(() => void live.value))
      expect(live.value).toBe(node)

      rootGraph.remove(node)

      expect(live.value).toBeUndefined()
    },
  )

  it('resolves again once the root graph is configured, even when read mid-configure, then follows the rebuilt subgraph', () => {
    const { rootGraph, interior, interiorAtId } = graphWithSubgraph()
    const { live, scope } = liveNode(interiorAtId)
    scope.run(() => watchSyncEffect(() => void live.value))

    rootGraph.configure(rootGraph.serialize())

    const reloaded = interiorAtId()
    assert.exists(reloaded)
    expect(reloaded).not.toBe(interior)
    expect(live.value).toBe(reloaded)
    const rebuiltGraph = reloaded.graph
    assert.exists(rebuiltGraph)
    rebuiltGraph.remove(reloaded)
    const replacement = new LGraphNode('Replacement')
    replacement.id = reloaded.id
    rebuiltGraph.add(replacement)
    expect(live.value).toBe(replacement)
  })
})
