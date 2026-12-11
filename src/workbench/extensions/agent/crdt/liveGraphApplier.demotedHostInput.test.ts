import { nodesMap } from '@comfyorg/comfy-multi-player'
import { describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { SubgraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { reportError } from '@comfyorg/telemetry/reportError'

import { followedDoc } from './__fixtures__/followedDoc'
import { LiveGraphApplier } from './liveGraphApplier'

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn()
}))

const HOST_ID = 107

/** A host promoting `seed` and `steps`; `seed` may be wired to a socket-only interior input. */
function buildHost(seedHasWidget = true) {
  const graph = new LGraph()
  const subgraph = createTestSubgraph({
    rootGraph: graph,
    inputs: [
      { name: 'seed', type: 'INT' },
      { name: 'steps', type: 'INT' }
    ]
  })
  const interior = new LGraphNode('Interior')
  const seedInput = interior.addInput('seed', 'INT')
  if (seedHasWidget) {
    seedInput.widget = { name: 'seed' }
    interior.addWidget('number', 'seed', 1, () => {})
  }
  const stepsInput = interior.addInput('steps', 'INT')
  stepsInput.widget = { name: 'steps' }
  interior.addWidget('number', 'steps', 20, () => {})
  subgraph.add(interior)
  const slot = (name: string) => {
    const found = subgraph.inputNode.slots.find((s) => s.name === name)
    if (!found) throw new Error(`no subgraph input ${name}`)
    return found
  }
  slot('seed').connect(seedInput, interior)
  slot('steps').connect(stepsInput, interior)
  const host = createTestSubgraphNode(subgraph, { id: HOST_ID })
  graph.add(host)
  return { graph, host }
}

/** Projects a document whose host carries name-keyed values, as an A24-declared host does. */
function projectHostValues(
  graph: LGraph,
  host: SubgraphNode,
  values: [string, unknown][]
) {
  const { doc, collector } = followedDoc(
    {
      nodes: [{ id: HOST_ID, type: host.type, widgets_values: [1, 20] }],
      links: []
    },
    { types: {} }
  )
  collector.take()
  const docNode = nodesMap(doc).get(String(HOST_ID))
  if (!docNode) throw new Error('host was not seeded')
  doc.transact(() => docNode.set('widgets', new Y.Map(values)))
  return new LiveGraphApplier({ getGraph: () => graph }).applyChanges(
    doc,
    collector.take(),
    { actor: 'agent:test', opIds: ['op-1'] }
  )
}

function hostValue(host: SubgraphNode, name: string): unknown {
  return host.widgets.find((widget) => widget.name === name)?.value
}

describe('LiveGraphApplier host value for a demoted subgraph input (PM-2827)', () => {
  it('drops the value silently when the live definition no longer has the input', () => {
    const { graph, host } = buildHost()
    const seed = host.subgraph.inputs.find((input) => input.name === 'seed')
    if (!seed) throw new Error('fixture has no seed input')
    host.subgraph.removeInput(seed)

    const outcome = projectHostValues(graph, host, [
      ['seed', 42],
      ['steps', 35]
    ])

    expect(reportError).not.toHaveBeenCalled()
    expect(outcome).toMatchObject({ failureCount: 0 })
    expect(hostValue(host, 'steps')).toBe(35)
  })

  it('still reports an input the definition declares but the host does not promote', () => {
    const { graph, host } = buildHost(false)

    const outcome = projectHostValues(graph, host, [
      ['seed', 42],
      ['steps', 35]
    ])

    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("promotes no widget 'seed'")
      }),
      expect.objectContaining({ errorType: 'agent_graph_widget_missing' })
    )
    expect(outcome).toMatchObject({ failureCount: 1 })
    expect(hostValue(host, 'steps')).toBe(35)
  })
})
