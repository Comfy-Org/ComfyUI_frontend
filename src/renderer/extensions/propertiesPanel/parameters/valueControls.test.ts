import { describe, expect, it } from 'vitest'

import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'
import { addValueControlWidget } from '@/core/graph/widgets/valueControlWidgets'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { Subgraph } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { widgetId } from '@comfyorg/graph-model/widgetId'

import { activeValueControls } from './valueControls'

function addSeedNode(graph: LGraph | Subgraph, title: string) {
  const node = new LGraphNode(title)
  graph.add(node)
  const input = node.addInput('seed', 'INT')
  const seed = node.addWidget('number', 'seed', 0, () => {})
  input.widget = { name: seed.name }
  seed.linkedWidgets = [addValueControlWidget(node, seed, 'randomize')]
  return { node, seed }
}

function seedControl(graph: LGraph, node: LGraphNode) {
  return {
    targetId: widgetId(graph.id, node.id, 'seed'),
    controlId: widgetId(graph.id, node.id, 'control_after_generate')
  }
}

describe('activeValueControls', () => {
  it('lists each control with the widget it drives', () => {
    const graph = new LGraph()
    const { node: sampler } = addSeedNode(graph, 'KSampler')
    const { node: noise } = addSeedNode(graph, 'RandomNoise')

    expect(activeValueControls(graph.id)).toEqual([
      seedControl(graph, sampler),
      seedControl(graph, noise)
    ])
  })

  it('omits a control whose widget takes its value from a link', () => {
    const graph = new LGraph()
    const { node: sampler } = addSeedNode(graph, 'KSampler')
    const { node: noise } = addSeedNode(graph, 'RandomNoise')
    const source = new LGraphNode('Int')
    graph.add(source)
    source.addOutput('INT', 'INT')
    source.connect(0, sampler, 0)

    expect(activeValueControls(graph.id)).toEqual([seedControl(graph, noise)])
  })

  it('lists a promoted control once, on the node that owns it', () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    host.rootGraph.add(host)
    const { node: sampler, seed } = addSeedNode(subgraph, 'KSampler')
    expect(promoteValueWidgetViaSubgraphInput(host, sampler, seed).ok).toBe(
      true
    )

    expect(activeValueControls(host.rootGraph.id)).toEqual([
      seedControl(host.rootGraph, sampler)
    ])
  })

  it('lists nothing for a graph without controls', () => {
    const graph = new LGraph()
    const node = new LGraphNode('EmptyLatentImage')
    graph.add(node)
    node.addWidget('number', 'width', 512, () => {})

    expect(activeValueControls(graph.id)).toEqual([])
  })
})
