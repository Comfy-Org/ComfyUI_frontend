import { assert, describe, expect, it } from 'vitest'

import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'
import { addValueControlWidget } from '@/core/graph/widgets/valueControlWidgets'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { Subgraph } from '@/lib/litegraph/src/litegraph'
import {
  createTestRootGraph,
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

  it('omits a control whose widget is disabled', () => {
    const graph = new LGraph()
    const { seed } = addSeedNode(graph, 'KSampler')
    const { node: noise } = addSeedNode(graph, 'RandomNoise')
    seed.disabled = true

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

  it('lists a control promoted through nested subgraphs', () => {
    const rootGraph = createTestRootGraph()
    const inner = createTestSubgraph({ rootGraph })
    const outer = createTestSubgraph({ rootGraph })
    const outerHost = createTestSubgraphNode(outer, { parentGraph: rootGraph })
    rootGraph.add(outerHost)
    const innerHost = createTestSubgraphNode(inner, { parentGraph: outer })
    outer.add(innerHost)
    const { node: sampler, seed } = addSeedNode(inner, 'KSampler')
    expect(
      promoteValueWidgetViaSubgraphInput(innerHost, sampler, seed).ok
    ).toBe(true)
    const innerSeed = innerHost.widgets.find(({ name }) => name === 'seed')
    assert.exists(innerSeed)
    expect(
      promoteValueWidgetViaSubgraphInput(outerHost, innerHost, innerSeed).ok
    ).toBe(true)

    expect(activeValueControls(rootGraph.id)).toEqual([
      seedControl(rootGraph, sampler)
    ])
  })

  it.for([
    ['control', 'before the node joins a graph', true],
    ['control', 'after the node joins a graph', false],
    ['seed', 'after the node joins a graph', false]
  ] as const)(
    'omits a control when its node removed the %s from its widgets %s',
    ([removed, , removeBeforeAdd]) => {
      const graph = new LGraph()
      const node = new LGraphNode('PackSeed')
      const seed = node.addWidget('number', 'seed', 0, () => {})
      const control = addValueControlWidget(node, seed, 'randomize')
      seed.linkedWidgets = [control]
      const widgets = { seed, control }
      function removeWidget() {
        node.widgets?.splice(node.widgets.indexOf(widgets[removed]), 1)
      }
      if (removeBeforeAdd) removeWidget()
      graph.add(node)
      if (!removeBeforeAdd) removeWidget()

      expect(activeValueControls(graph.id)).toEqual([])
    }
  )

  it('lists nothing for a graph without controls', () => {
    const graph = new LGraph()
    const node = new LGraphNode('EmptyLatentImage')
    graph.add(node)
    node.addWidget('number', 'width', 512, () => {})

    expect(activeValueControls(graph.id)).toEqual([])
  })
})
