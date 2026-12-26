import type { ISerialisedNode } from '@comfyorg/graph-model/serialisation'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { reportError } from '@comfyorg/telemetry/reportError'
import { assert, expect, it, onTestFinished, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import {
  createTestRootGraph,
  createTestSubgraph,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { app } from '@/scripts/app'
import { useSubgraphService } from '@/services/subgraphService'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas,
} from '@/utils/__tests__/canvasTestUtils'

import { deserializeAndCreate } from './vintageClipboard'

vi.mock(import('@/scripts/app'))
vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })

const definition: ComfyNodeDef = {
  name: 'test/vintage-socket',
  display_name: 'Socket',
  category: 'test',
  python_module: 'test',
  description: '',
  input: { required: { input: ['IMAGE', {}] } },
  output: ['IMAGE'],
  output_name: ['IMAGE'],
  output_is_list: [false],
  output_node: false,
}

function setup() {
  const attached: LGraphNode[] = []
  const configured: LGraphNode[] = []
  const propertiesOnAdded: LGraphNode['properties'][] = []
  class Socket extends LGraphNode {
    constructor() {
      super('Socket')
      this.addInput('input', 'IMAGE')
      this.addOutput('IMAGE', 'IMAGE')
    }

    override onConfigure() {
      configured.push(this)
    }

    override onAdded() {
      attached.push(this)
      propertiesOnAdded.push({ ...this.properties })
    }
  }
  LiteGraph.registerNodeType(definition.name, Socket)
  useNodeDefStore().addNodeDef(definition)
  const graph = new LGraph()
  graph.events.addEventListener('subgraph-created', ({ detail }) => {
    useSubgraphService().registerNewSubgraph(detail.subgraph, detail.data)
  })
  const canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
  onTestFinished(() => canvas.unbindEvents())
  const member = new Socket().serialize()
  return { graph, canvas, member, attached, configured, propertiesOnAdded }
}

it('exposes saved template properties to ordinary nodes when added', () => {
  const { canvas, member, propertiesOnAdded } = setup()

  deserializeAndCreate(
    JSON.stringify({
      nodes: [{ ...member, properties: { savedSetting: 'restored' } }],
      links: [],
    }),
    canvas,
  )

  expect(propertiesOnAdded).toEqual([{ savedSetting: 'restored' }])
})

it.for([
  {
    name: 'minimal',
    serialize: () => ({ type: definition.name, pos: [10, 20] }),
  },
  {
    name: 'without properties',
    serialize: (member: ISerialisedNode) => ({
      ...member,
      properties: undefined,
    }),
  },
])(
  'pastes an ordinary vintage node with $name serialization',
  ({ serialize }) => {
    const { graph, canvas, member } = setup()

    deserializeAndCreate(
      JSON.stringify({ nodes: [serialize(member)], links: [] }),
      canvas,
    )

    expect(graph.nodes.map(({ type }) => type)).toEqual([definition.name])
    expect([...canvas.selectedItems]).toEqual(graph.nodes)
    expect(reportError).not.toHaveBeenCalled()
  },
)

it('pastes a registered workflow/Export extension without legacy conversion', () => {
  const { graph, canvas, member } = setup()
  class ExportNode extends LGraphNode {}
  LiteGraph.registerNodeType('workflow/Export', ExportNode)

  deserializeAndCreate(
    JSON.stringify({
      nodes: [{ ...member, type: 'workflow/Export' }],
      links: [],
    }),
    canvas,
  )

  expect(graph.nodes.map(({ type }) => type)).toEqual(['workflow/Export'])
  expect(reportError).not.toHaveBeenCalled()
})

it('preserves relative link indices after an unknown template node', () => {
  const { graph, canvas, member } = setup()

  deserializeAndCreate(
    JSON.stringify({
      nodes: [
        { ...member, title: 'Target' },
        { ...member, type: 'test/unavailable-vintage-node' },
        { ...member, title: 'Source' },
        { ...member, title: 'Unconnected' },
      ],
      links: [[2, 0, 0, 0]],
    }),
    canvas,
  )

  expect(
    [...graph.links.values()].map(({ origin_id, target_id }) => ({
      source: graph.getNodeById(origin_id)?.title,
      target: graph.getNodeById(target_id)?.title,
    })),
  ).toEqual([{ source: 'Source', target: 'Target' }])
  expect([...canvas.selectedItems]).toEqual(graph.nodes)
  expect(graph.nodes).toHaveLength(3)
})

it('keeps template links when the receiving graph refuses a foreign subgraph', () => {
  const { graph, canvas, member } = setup()
  const activeRoot = createTestRootGraph()
  const definition = createTestSubgraph().asSerialisable()
  const foreignSubgraph = activeRoot.createSubgraph(definition)
  useSubgraphService().registerNewSubgraph(foreignSubgraph, definition)
  Reflect.set(app, 'rootGraph', activeRoot)

  deserializeAndCreate(
    JSON.stringify({
      nodes: [
        { ...member, title: 'Source' },
        { ...member, type: definition.id },
        { ...member, title: 'Target' },
      ],
      links: [
        [0, 0, 2, 0],
        [0, 0, 1, 0],
        [1, 0, 2, 0],
      ],
    }),
    canvas,
  )

  expect(graph.nodes.map(({ title }) => title)).toEqual(['Source', 'Target'])
  expect(
    [...graph.links.values()].map(({ origin_id, target_id }) => ({
      source: graph.getNodeById(origin_id)?.title,
      target: graph.getNodeById(target_id)?.title,
    })),
  ).toEqual([{ source: 'Source', target: 'Target' }])
})

it('connects each link by slot name when its node definition reordered both ends', () => {
  const type = 'test/vintage-definition-slots'
  class DefinitionSlotsNode extends LGraphNode {
    constructor() {
      super('Definition Slots Node')
      this.addInput('first', '*')
      this.addInput('second', '*')
      this.addOutput('first', '*')
      this.addOutput('second', '*')
    }

    override configure(info: ISerialisedNode): void {
      super.configure({ ...info, inputs: undefined, outputs: undefined })
    }
  }
  LiteGraph.registerNodeType(type, DefinitionSlotsNode)
  const savedNode = (x: number) => ({
    type,
    pos: [x, 0],
    inputs: [
      { name: 'second', type: '*', link: null },
      { name: 'first', type: '*', link: null },
    ],
    outputs: [
      { name: 'second', type: '*', links: null },
      { name: 'first', type: '*', links: null },
    ],
  })
  const { graph, canvas, member } = setup()

  deserializeAndCreate(
    JSON.stringify({
      nodes: [
        { ...member, ...savedNode(0) },
        { ...member, ...savedNode(200) },
      ],
      links: [[0, 0, 1, 0, '*']],
    }),
    canvas,
  )
  const target = graph.nodes[1]

  expect(
    target.inputs.map(({ link }) => {
      const pasted = link == null ? undefined : graph.links.get(link)
      return (
        pasted &&
        graph.getNodeById(pasted.origin_id)?.outputs[pasted.origin_slot].name
      )
    }),
  ).toEqual([undefined, 'second'])
})

it('configures detached template nodes before attachment and preserves relative placement', () => {
  const { graph, canvas, member } = setup()
  class ExtensionNode extends LGraphNode {
    override onConfigure() {
      this.properties.configuredDetached = this.graph === null
    }

    override onAdded() {
      this.properties.observedConfiguration = this.properties.configuredDetached
    }
  }
  const type = 'test/vintage-configure-before-add'
  LiteGraph.registerNodeType(type, ExtensionNode)
  canvas.graph_mouse[0] = 60
  canvas.graph_mouse[1] = 90

  deserializeAndCreate(
    JSON.stringify({
      nodes: [
        { ...member, type, pos: [10, 20] },
        { ...member, type, pos: [130, 70] },
      ],
      links: [],
    }),
    canvas,
  )

  expect(
    graph.nodes.map((node) => node.properties.observedConfiguration),
  ).toEqual([true, true])
  expect(graph.nodes.map((node) => [...node.pos])).toEqual([
    [60, 90],
    [180, 140],
  ])
})

it('migrates a relative-index template before normal paste without temporary attachments', () => {
  const { graph, canvas, member, attached } = setup()
  deserializeAndCreate(
    JSON.stringify({
      nodes: [
        { ...member, id: 41, title: 'Source', pos: [10, 20] },
        {
          ...member,
          id: 87,
          type: 'workflow>Socket group',
          widgets_values: [],
          pos: [210, 20],
        },
        { ...member, id: 103, title: 'Sink', pos: [410, 20] },
      ],
      links: [
        [0, 0, 1, 0],
        [1, 0, 2, 0],
      ],
      groupNodes: { 'Socket group': { nodes: [member], links: [] } },
    }),
    canvas,
  )

  const source = graph.nodes.find((node) => node.title === 'Source')
  const host = graph.nodes.find((node) => node.isSubgraphNode())
  const sink = graph.nodes.find((node) => node.title === 'Sink')
  assert(source && host && sink)
  expect(
    [...graph.links.values()].map(({ origin_id, target_id }) => [
      origin_id,
      target_id,
    ]),
  ).toEqual([
    [source.id, host.id],
    [host.id, sink.id],
  ])
  expect(graph.subgraphs.size).toBe(1)
  expect(attached.filter((node) => node.graph === graph)).toEqual([
    source,
    sink,
  ])
  expect(attached.filter((node) => node.graph !== graph)).toHaveLength(1)
  expect([...canvas.selectedItems]).toEqual(graph.nodes)
})

it('skips unselected external sources when pasting a legacy group', () => {
  const { graph, canvas, member } = setup()

  deserializeAndCreate(
    JSON.stringify({
      nodes: [
        { ...member, type: 'workflow>Socket group', widgets_values: [] },
        { ...member, title: 'Sink' },
      ],
      links: [
        [null, 0, 0, 0],
        [0, 0, 1, 0],
      ],
      groupNodes: { 'Socket group': { nodes: [member], links: [] } },
    }),
    canvas,
  )

  expect(graph.nodes).toHaveLength(2)
  expect(
    [...graph.links.values()].map(({ origin_id, target_id }) => [
      graph.getNodeById(origin_id)?.isSubgraphNode(),
      graph.getNodeById(target_id)?.title,
    ]),
  ).toEqual([[true, 'Sink']])
  expect(reportError).not.toHaveBeenCalled()
})

it('pastes ordinary nodes without properties alongside a legacy group', () => {
  const { graph, canvas, member } = setup()

  deserializeAndCreate(
    JSON.stringify({
      nodes: [
        { ...member, properties: undefined, title: 'Source' },
        { ...member, type: 'workflow>Socket group', widgets_values: [] },
      ],
      links: [[0, 0, 1, 0]],
      groupNodes: { 'Socket group': { nodes: [member], links: [] } },
    }),
    canvas,
  )

  expect(graph.nodes).toHaveLength(2)
  expect(graph.links.size).toBe(1)
  expect(
    graph.nodes.find(({ title }) => title === 'Source')?.properties,
  ).toEqual({})
  expect(reportError).not.toHaveBeenCalled()
})

it('preserves tuple target slots when original link IDs are reversed', () => {
  const { graph, canvas, member } = setup()

  deserializeAndCreate(
    JSON.stringify({
      nodes: [
        {
          ...member,
          title: 'First',
          outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [2] }],
        },
        {
          ...member,
          title: 'Second',
          outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [1] }],
        },
        {
          ...member,
          title: 'Target',
          inputs: [
            { name: 'first', type: 'IMAGE', link: 2 },
            { name: 'second', type: 'IMAGE', link: 1 },
          ],
        },
      ],
      links: [
        [0, 0, 2, 0],
        [1, 0, 2, 1],
      ],
    }),
    canvas,
  )

  expect(
    [...graph.links.values()].map((link) => ({
      source: graph.getNodeById(link.origin_id)?.title,
      target: graph.getNodeById(link.target_id)?.inputs[link.target_slot].name,
    })),
  ).toEqual([
    { source: 'First', target: 'first' },
    { source: 'Second', target: 'second' },
  ])
})

it('preserves the destination when a vintage group lacks its definition', () => {
  const { graph, canvas, member } = setup()
  const retained = new LGraphNode('Retained')
  graph.add(retained)
  canvas.selectItems([retained])
  const before = graph.serialize()

  deserializeAndCreate(
    JSON.stringify({
      nodes: [{ ...member, type: 'workflow>Unavailable', widgets_values: [] }],
      links: [],
    }),
    canvas,
  )

  expect(graph.serialize()).toEqual(before)
  expect([...canvas.selectedItems]).toEqual([retained])
  expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
    surface: 'graph',
    errorType: 'failure_pasting_legacy_group',
  })
})

it('warns when legacy template nodes lack required serialization without exposing their contents', () => {
  const { graph, canvas, member } = setup()
  const before = graph.serialize()

  deserializeAndCreate(
    JSON.stringify({
      nodes: [
        { ...member, id: undefined, type: 'workflow>private-template-marker' },
      ],
      links: [],
    }),
    canvas,
  )

  expect(graph.serialize()).toEqual(before)
  expect(useToast().toasts).toEqual([
    expect.objectContaining({
      kind: 'warning',
      title:
        'These legacy group nodes could not be converted. Open the original workflow and recreate the affected groups as subgraphs.',
    }),
  ])
  expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
    surface: 'graph',
    errorType: 'failure_parsing_node_template',
  })
  expect(JSON.stringify(vi.mocked(reportError).mock.calls)).not.toContain(
    'private-template-marker',
  )
})

it.for([
  { name: 'missing origin', links: [[99, 0, 0, 0]] },
  { name: 'missing target', links: [[0, 0, 99, 0]] },
  { name: 'negative origin', links: [[-1, 0, 0, 0]] },
  { name: 'negative target', links: [[0, 0, -1, 0]] },
  { name: 'missing output', links: [[0, 1, 0, 0]] },
  { name: 'missing input', links: [[0, 0, 0, 1]] },
  { name: 'external source with missing target', links: [[null, 0, 99, 0]] },
  {
    name: 'duplicate target',
    links: [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ],
  },
])('refuses legacy relative links with $name before mutation', ({ links }) => {
  const { graph, canvas, member, attached } = setup()
  const retained = new LGraphNode('Retained')
  graph.add(retained)
  canvas.selectItems([retained])
  const before = graph.serialize()

  deserializeAndCreate(
    JSON.stringify({
      nodes: [{ ...member, type: 'workflow>Socket group', widgets_values: [] }],
      links,
      groupNodes: { 'Socket group': { nodes: [member], links: [] } },
    }),
    canvas,
  )

  expect(graph.serialize()).toEqual(before)
  expect([...canvas.selectedItems]).toEqual([retained])
  expect(attached).toEqual([])
  expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
    surface: 'graph',
    errorType: 'failure_parsing_node_template',
  })
  expect(useToast().toasts).toEqual([
    expect.objectContaining({
      kind: 'warning',
      title:
        'These legacy group nodes could not be converted. Open the original workflow and recreate the affected groups as subgraphs.',
    }),
  ])
})

it('refuses a source group without definitions despite a matching destination definition', () => {
  const { graph, canvas, member, attached, configured } = setup()
  graph.extra.groupNodes = { Process: { nodes: [member], links: [] } }
  const retained = new LGraphNode('Retained')
  graph.add(retained)
  canvas.selectItems([retained])
  const before = graph.serialize()

  deserializeAndCreate(
    JSON.stringify({
      nodes: [
        { ...member, properties: undefined },
        { ...member, type: 'workflow/Process', widgets_values: [] },
      ],
      links: [],
    }),
    canvas,
  )

  expect(graph.serialize()).toEqual(before)
  expect([...canvas.selectedItems]).toEqual([retained])
  expect(attached).toEqual([])
  expect(configured).toEqual([])
  expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
    surface: 'graph',
    errorType: 'failure_pasting_legacy_group',
  })
})

it('reports invalid JSON without template content or the raw parse cause', () => {
  const { graph, canvas } = setup()
  const before = graph.serialize()

  deserializeAndCreate('{"private-template-marker": secret}', canvas)

  expect(graph.serialize()).toEqual(before)
  expect(reportError).toHaveBeenCalledExactlyOnceWith(
    new Error('Invalid node template JSON'),
    { surface: 'graph', errorType: 'failure_parsing_node_template' },
  )
  const reported = vi.mocked(reportError).mock.calls[0][0]
  assert.instanceOf(reported, Error)
  expect(reported.cause).toBeUndefined()
  expect(reported.stack).not.toContain('private-template-marker')
})

it.for(['{', '{"nodes":[],"links":[["invalid",0,0,0]]}'])(
  'preserves the destination and reports malformed template %s as a parse failure',
  (data) => {
    const { graph, canvas } = setup()
    const retained = new LGraphNode('Retained')
    graph.add(retained)
    canvas.selectItems([retained])
    const before = graph.serialize()

    deserializeAndCreate(data, canvas)

    expect(graph.serialize()).toEqual(before)
    expect([...canvas.selectedItems]).toEqual([retained])
    expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      surface: 'graph',
      errorType: 'failure_parsing_node_template',
    })
  },
)
