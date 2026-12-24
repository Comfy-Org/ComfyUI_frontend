import type { CurveData } from '@comfyorg/graph-model/curve'
import { LGraph, LGraphNode } from '@comfyorg/litegraph/litegraph'
import { subgraphTest } from '@comfyorg/litegraph/subgraph/__fixtures__/subgraphFixtures'
import { describe, expect, it } from 'vitest'

import { graphToPrompt } from './executionUtil'

function makeNode(title: string, comfyClass: string, virtual = false) {
  const node = new LGraphNode(title)
  node.comfyClass = comfyClass
  if (virtual) node.isVirtualNode = true
  return node
}

function buildGraph(...nodes: LGraphNode[]) {
  const graph = new LGraph()
  for (const node of nodes) graph.add(node)
  return graph
}

function addNode(
  graph: LGraph,
  comfyClass: string,
  properties: Record<string, unknown> = {},
) {
  const node = new LGraphNode(comfyClass)
  node.comfyClass = comfyClass
  Object.assign(node.properties, properties)
  graph.add(node)
  return node
}

function curveData(): CurveData {
  return {
    points: [
      [0, 0],
      [1, 1],
    ],
    interpolation: 'monotone_cubic',
  }
}

async function promptInputs(graph: LGraph, node: LGraphNode) {
  const { output } = await graphToPrompt(graph)
  return output[String(node.id)].inputs
}

describe('graphToPrompt widget serialization', () => {
  it('tags curve widget values with the CURVE type marker', async () => {
    const graph = new LGraph()
    const node = addNode(graph, 'CurveEditor')
    const curve = curveData()
    node.addWidget('curve', 'curve', curve, () => undefined, {})

    expect(await promptInputs(graph, node)).toEqual({
      curve: { __type__: 'CURVE', __value__: curve },
    })
  })

  it('omits a curve widget that serializes to no value', async () => {
    const graph = new LGraph()
    const node = addNode(graph, 'CurveEditor')
    const widget = node.addWidget(
      'curve',
      'curve',
      curveData(),
      () => undefined,
      {},
    )
    widget.serializeValue = () => undefined

    const inputs = await promptInputs(graph, node)
    expect(JSON.parse(JSON.stringify(inputs))).toEqual({})
  })

  it('wraps array values of other widgets without a type marker', async () => {
    const graph = new LGraph()
    const node = addNode(graph, 'MultiSelectNode')
    node.addWidget('multiselect', 'tags', ['a', 'b'], () => undefined, {})

    expect(await promptInputs(graph, node)).toEqual({
      tags: { __value__: ['a', 'b'] },
    })
  })

  it('leaves scalar widget values unwrapped', async () => {
    const graph = new LGraph()
    const node = addNode(graph, 'KSampler')
    node.addWidget('number', 'seed', 42, () => undefined, {})

    expect(await promptInputs(graph, node)).toEqual({ seed: 42 })
  })

  it('sends a null widget value through to the prompt', async () => {
    const graph = new LGraph()
    const node = addNode(graph, 'KSampler')
    const widget = node.addWidget(
      'text',
      'prompt',
      'hello',
      () => undefined,
      {},
    )
    widget.value = null

    const inputs = await promptInputs(graph, node)

    expect(inputs).toHaveProperty('prompt')
    expect(inputs.prompt).toBeNull()
  })

  it('omits a null widget value when options.serialize is false', async () => {
    // Control arm for the test above: the prompt path filters on
    // `options.serialize`, not on nullness.
    const graph = new LGraph()
    const node = addNode(graph, 'KSampler')
    const widget = node.addWidget('text', 'prompt', 'hello', () => undefined, {
      serialize: false,
    })
    widget.value = null

    expect(await promptInputs(graph, node)).not.toHaveProperty('prompt')
  })

  it('omits a widget whose options.serialize is false, keeping its siblings', async () => {
    const graph = new LGraph()
    const node = addNode(graph, 'KSampler')
    node.addWidget('number', 'seed', 42, () => undefined, {})
    node.addWidget(
      'combo',
      'control_after_generate',
      'fixed',
      () => undefined,
      {
        values: ['fixed', 'increment'],
        serialize: false,
      },
    )
    node.addWidget('number', 'steps', 20, () => undefined, {})

    expect(await promptInputs(graph, node)).toEqual({ seed: 42, steps: 20 })
  })

  it('includes a widget excluded from the workflow file by widget.serialize', async () => {
    const graph = new LGraph()
    const node = addNode(graph, 'KSampler')
    node.addWidget('number', 'seed', 42, () => undefined, {})
    const preview = node.addWidget('number', 'preview', 7, () => undefined, {})
    preview.serialize = false

    expect(await promptInputs(graph, node)).toEqual({ seed: 42, preview: 7 })
  })

  it('includes a custom widget that has no options object', async () => {
    const graph = new LGraph()
    const node = addNode(graph, 'CustomNode')
    node.addWidget('number', 'seed', 42, () => undefined, {})
    // Custom-node widgets can reach prompt building without an options object.
    const custom = node.addWidget('text', 'label', 'hi', () => undefined, {})
    Object.defineProperty(custom, 'options', { value: undefined })

    expect(await promptInputs(graph, node)).toEqual({ seed: 42, label: 'hi' })
  })
})

describe('graphToPrompt', () => {
  it('excludes nodes with isVirtualNode from API output', async () => {
    const realNode = makeNode('RealNode', 'KSampler')
    const virtualNode = makeNode('VirtualNode', 'Note', true)
    const graph = buildGraph(realNode, virtualNode)

    const { output } = await graphToPrompt(graph)

    expect(output[String(virtualNode.id)]).toBeUndefined()
    expect(output[String(realNode.id)].class_type).toBe('KSampler')
  })

  it('produces empty output when all nodes are virtual', async () => {
    const graph = buildGraph(
      makeNode('Note', 'Note', true),
      makeNode('MarkdownNote', 'MarkdownNote', true),
    )

    const { output } = await graphToPrompt(graph)

    expect(Object.keys(output)).toHaveLength(0)
  })

  it('includes virtual nodes in workflow JSON for save fidelity', async () => {
    const note = makeNode('Note', 'Note', true)
    const realNode = makeNode('RealNode', 'KSampler')
    const graph = buildGraph(note, realNode)

    const { workflow } = await graphToPrompt(graph)

    expect(
      workflow.nodes.some((node) => String(node.id) === String(note.id)),
      'Workflow JSON should preserve virtual nodes by ID',
    ).toBe(true)
  })

  it('preserves multiple non-virtual nodes', async () => {
    const node1 = makeNode('Node1', 'KSampler')
    const node2 = makeNode('Node2', 'SaveImage')
    const graph = buildGraph(node1, node2)

    const { output } = await graphToPrompt(graph)

    expect(Object.keys(output)).toHaveLength(2)
    expect(output[String(node1.id)].class_type).toBe('KSampler')
    expect(output[String(node2.id)].class_type).toBe('SaveImage')
  })
})

describe('graphToPrompt _meta pack identity', () => {
  it('carries cnr_id and ver from node properties', async () => {
    const graph = new LGraph()
    const packNode = addNode(graph, 'PackNode', {
      cnr_id: 'some-pack',
      ver: '1.2.0',
    })
    const auxNode = addNode(graph, 'AuxNode', { aux_id: 'aux/pack' })
    const bareNode = addNode(graph, 'BareNode')

    const { output } = await graphToPrompt(graph)

    expect(output[String(packNode.id)]._meta).toEqual({
      title: 'PackNode',
      cnr_id: 'some-pack',
      ver: '1.2.0',
    })
    expect(output[String(auxNode.id)]._meta).toEqual({
      title: 'AuxNode',
      aux_id: 'aux/pack',
    })
    expect(output[String(bareNode.id)]._meta).toEqual({ title: 'BareNode' })
  })

  it('omits non-string pack identity properties', async () => {
    const graph = new LGraph()
    const node = addNode(graph, 'InvalidIdentityNode', {
      cnr_id: {},
      aux_id: [],
      ver: 123,
    })

    const { output } = await graphToPrompt(graph)

    expect(output[String(node.id)]._meta).toEqual({
      title: 'InvalidIdentityNode',
    })
  })

  it.for([123, ''])(
    'preserves aux_id separately when cnr_id is %j',
    async (cnrId) => {
      const graph = new LGraph()
      const node = addNode(graph, 'FallbackIdentityNode', {
        cnr_id: cnrId,
        aux_id: 'aux/pack',
      })

      const { output } = await graphToPrompt(graph)

      expect(output[String(node.id)]._meta).toEqual({
        title: 'FallbackIdentityNode',
        aux_id: 'aux/pack',
      })
    },
  )
})

describe('graphToPrompt after removing a subgraph input', () => {
  subgraphTest(
    'removing an input keeps the next input on its upstream output in the prompt',
    async ({ subgraphWithNode }) => {
      const { subgraph, subgraphNode, parentGraph } = subgraphWithNode
      const first = subgraph.inputs[0]
      const second = subgraph.addInput('second', '*')

      const upstream = new LGraphNode('Upstream')
      upstream.addOutput('a', '*')
      upstream.addOutput('b', '*')
      parentGraph.add(upstream)
      upstream.connect(0, subgraphNode, 0)
      upstream.connect(1, subgraphNode, 1)

      const firstTargets = Array.from({ length: 2 }, (_, i) => {
        const node = new LGraphNode(`First target ${i}`)
        node.addInput('in', '*')
        subgraph.add(node)
        first.connect(node.inputs[0], node)
        return node
      })
      const secondTarget = new LGraphNode('Second target')
      secondTarget.addInput('in', '*')
      subgraph.add(secondTarget)
      second.connect(secondTarget.inputs[0], secondTarget)

      subgraph.removeInput(first)

      const { output } = await graphToPrompt(parentGraph)
      const promptInputs = (node: LGraphNode) =>
        output[`${subgraphNode.id}:${node.id}`].inputs
      expect(firstTargets.map(promptInputs)).toEqual([{}, {}])
      expect(promptInputs(secondTarget)).toEqual({
        in: [String(upstream.id), 1],
      })
    },
  )
})
