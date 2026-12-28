import { readFileSync } from 'node:fs'

import type { SerialisableGraph } from '@comfyorg/graph-model/serialisation'
import type {
  ComfyNode,
  ComfyWorkflowJSON,
} from '@comfyorg/graph-model/workflowSchema'
import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import type { ComfyNodeDef, InputSpec } from '@comfyorg/object-info-parser'
import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'
import { z } from 'zod'

import { GroupNodeConfig } from '@/extensions/core/groupNode'
import { rerouteNodeExtension } from '@/extensions/core/rerouteNode'
import {
  PrimitiveNode,
  widgetInputsExtension,
} from '@/extensions/core/widgetInputs'
import {
  LGraph,
  LGraphCanvas,
  LiteGraph,
  SubgraphNode,
} from '@/lib/litegraph/src/litegraph'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { app } from '@/scripts/app'
import { ComfyWidgets } from '@/scripts/widgets'
import { useLitegraphService } from '@/services/litegraphService'
import { useSubgraphService } from '@/services/subgraphService'
import { useWidgetStore } from '@/stores/widgetStore'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'

import { workflowToClipboardItems } from './clipboard/workflowToClipboardItems'
import { migrateLegacyGroups } from './migrateLegacyGroups'

vi.mock(import('@/scripts/app'))

function schema(
  name: string,
  input: NonNullable<ComfyNodeDef['input']>['required'] = {},
  output: NonNullable<ComfyNodeDef['output']> = [],
): ComfyNodeDef {
  return {
    name,
    display_name: name,
    description: '',
    category: 'test',
    python_module: 'nodes',
    input: { required: input },
    output,
    output_name: output.map(() => 'out'),
    output_is_list: output.map(() => false),
    output_node: false,
  }
}

function node(type: string, id = 1): ComfyNode {
  return {
    id,
    type,
    pos: [10, 20],
    size: [200, 150],
    flags: {},
    order: 0,
    mode: 0,
    properties: {},
    inputs: [],
    outputs: [],
    widgets_values: [],
  }
}

function fixture() {
  const member: ComfyNode & Required<Pick<ComfyNode, 'inputs' | 'outputs'>> = {
    ...node('Pair'),
    widgets_values: ['template A', 'template B'],
    inputs: [{ name: 'in', type: 'IMAGE', link: null }],
    outputs: [{ name: 'out', type: 'IMAGE', links: [] }],
    custom: { preserved: true },
  }
  const instance: ComfyNode = {
    ...node('workflow>Pair'),
    widgets_values: ['edited A', 'edited B'],
    inputs: [{ name: 'renamed in', type: 'IMAGE', link: 11 }],
    outputs: [{ name: 'renamed out', type: 'IMAGE', links: [12] }],
  }
  const group: { nodes: ComfyNode[]; links: unknown[] } = {
    nodes: [member],
    links: [],
  }
  const groupNodes: Record<string, { nodes: ComfyNode[]; links: unknown[] }> = {
    Pair: group,
  }
  const workflow = {
    version: 0.4,
    last_node_id: 99,
    last_link_id: 100,
    nodes: [instance],
    links: [],
    extra: { groupNodes, custom: 'keep' },
    custom: 'root',
  }
  const defs = {
    Pair: schema(
      'Pair',
      { first: ['STRING', {}], second: ['STRING', {}], in: ['IMAGE', {}] },
      ['IMAGE'],
    ),
  }
  return { workflow, defs, member, instance, group }
}

function converted(
  workflow: unknown,
  defs: Partial<Record<string, ComfyNodeDef>>,
): ComfyWorkflowJSON {
  const result = migrateLegacyGroups(workflow, defs)
  assert(result.kind === 'converted', JSON.stringify(result))
  return result.workflow
}

function subgraphs(workflow: ComfyWorkflowJSON) {
  return zComfyWorkflow.shape.definitions.unwrap().parse(workflow.definitions)
    .subgraphs
}

function receivingGraph() {
  const graph = new LGraph()
  graph.events.addEventListener('subgraph-created', (event) =>
    useSubgraphService().registerNewSubgraph(
      event.detail.subgraph,
      event.detail.data,
    ),
  )
  return graph
}

function widgetValues(node: LGraphNode | undefined) {
  return Object.fromEntries(
    (node?.widgets ?? []).map((widget) => [widget.name, widget.value]),
  )
}

function expectMigratedValues(host: LGraphNode | undefined) {
  assert.instanceOf(host, SubgraphNode)
  const members = host.subgraph.nodes
  expect(
    widgetValues(members.find((member) => member.type === 'migration/Pair')),
  ).toEqual({ first: 'user A', second: 'user B' })
  expect(
    widgetValues(members.find((member) => member.type === 'PrimitiveNode')),
  ).toMatchObject({ seed: 987654, control_after_generate: 'increment' })
  expect(
    widgetValues(members.find((member) => member.type === 'migration/Numeric')),
  ).toMatchObject({ text: 'tail unique' })
  expect(
    widgetValues(members.find((member) => member.type === 'migration/Combo')),
  ).toEqual({
    choice: 'b',
    control_after_generate: 'increment-wrap',
    control_filter_list: 'b.*',
    text: 'combo text',
  })
}

describe('serialized legacy migration', () => {
  it.for([
    { place: 'host', host: '4', member: 0, ordinary: 0, expected: [4, 0, 0] },
    { place: 'member', host: 0, member: '2', ordinary: 0, expected: [0, 2, 0] },
    {
      place: 'ordinary node',
      host: 0,
      member: 0,
      ordinary: '1',
      expected: [0, 0, 1],
    },
  ])('restores a saved string mode on a $place', async (modes) => {
    const { workflow, defs, instance, member } = fixture()
    useWidgetStore().registerCustomWidgets(ComfyWidgets)
    await useLitegraphService().registerNodeDef('Pair', defs.Pair)
    const saved = {
      ...workflow,
      nodes: [
        { ...instance, mode: modes.host },
        { ...node('Pair', 9), mode: modes.ordinary },
      ],
      extra: {
        groupNodes: {
          Pair: { nodes: [{ ...member, mode: modes.member }], links: [] },
        },
      },
    }
    const before = structuredClone(saved)
    const result = converted(saved, defs)
    const items = workflowToClipboardItems(result)
    assert(items)
    const graph = receivingGraph()
    graph.configure({
      ...graph.asSerialisable(),
      nodes: items.nodes,
      links: items.links,
      definitions: { subgraphs: items.subgraphs },
    })
    const host = graph.nodes[0]
    assert.instanceOf(host, SubgraphNode)
    expect([
      host.mode,
      host.subgraph.nodes[0].mode,
      graph.nodes[1].mode,
    ]).toEqual(modes.expected)
    expect(saved).toEqual(before)
  })

  it('restores saved string modes inside existing subgraphs in a v1 workflow', () => {
    const { workflow, defs } = fixture()
    const existing = subgraphs(converted(workflow, defs))[0]
    const saved = {
      ...workflow,
      version: 1,
      state: {
        lastNodeId: 99,
        lastLinkId: 100,
        lastGroupId: 0,
        lastRerouteId: 0,
      },
      definitions: {
        subgraphs: [
          {
            ...existing,
            nodes: existing.nodes.map((member) => ({ ...member, mode: '4' })),
          },
        ],
      },
    }
    const result = converted(saved, defs)
    expect(subgraphs(result)[0].nodes[0].mode).toBe(4)
  })

  it.for([
    { targetSlot: 2, expectedSlot: 0, names: ['in'] },
    { targetSlot: 0, expectedSlot: 0, names: ['first', 'in'] },
  ])(
    'retains a floating endpoint on saved input $targetSlot',
    async ({ targetSlot, expectedSlot, names }) => {
      const { workflow, defs, instance } = fixture()
      useWidgetStore().registerCustomWidgets(ComfyWidgets)
      await useLitegraphService().registerNodeDef('Pair', defs.Pair)
      instance.inputs = [
        {
          name: 'first',
          type: 'STRING',
          link: null,
          widget: { name: 'first' },
        },
        {
          name: 'second',
          type: 'STRING',
          link: null,
          widget: { name: 'second' },
        },
        { name: 'in', type: 'IMAGE', link: null },
      ]
      const floating = {
        id: 1,
        origin_id: -1,
        origin_slot: -1,
        target_id: instance.id,
        target_slot: targetSlot,
        type: instance.inputs[targetSlot].type,
      }
      const saved = { ...workflow, floatingLinks: [floating] }
      const before = structuredClone(saved)
      const result = converted(saved, defs)
      expect(result.nodes[0].inputs?.map(({ name }) => name)).toEqual(names)
      const items = workflowToClipboardItems(result)
      assert(items)
      const graph = receivingGraph()
      graph.configure({
        ...graph.asSerialisable(),
        nodes: items.nodes,
        links: items.links,
        floatingLinks: result.floatingLinks,
        definitions: { subgraphs: items.subgraphs },
      })
      expect(
        [...graph.floatingLinks.values()].map((link) => link.asSerialisable()),
      ).toEqual([{ ...floating, target_slot: expectedSlot }])
      expect(saved).toEqual(before)
    },
  )

  it.for([
    {
      named: true,
      positional: ['stale B', 'stale A'],
      expected: { first: 'named A', second: 'named B' },
    },
    {
      named: true,
      positional: undefined,
      expected: { first: 'named A', second: 'named B' },
    },
    {
      named: false,
      positional: ['positional A', 'positional B'],
      expected: { first: 'positional A', second: 'positional B' },
    },
  ])(
    'restores saved widget registers with named restoration $named and positional $positional',
    ({ named, positional, expected }) => {
      const { workflow, defs, instance, member } = fixture()
      const previous = LiteGraph.namedValuesRestore
      onTestFinished(() => {
        LiteGraph.namedValuesRestore = previous
      })
      LiteGraph.namedValuesRestore = named
      Object.assign(instance, {
        widgets_values: positional,
        widgets_values_named: { first: 'named A', second: 'named B' },
      })
      Object.assign(member, {
        widgets_values: positional,
        widgets_values_named: { first: 'template A', second: 'template B' },
      })
      expect(
        subgraphs(converted(workflow, defs))[0].nodes[0].widgets_values_named,
      ).toEqual(expected)
    },
  )

  it.for(['instance', 'member'] as const)(
    'refuses an incomplete named register on the $0 without changing saved data',
    (target) => {
      const saved = fixture()
      const previous = LiteGraph.namedValuesRestore
      onTestFinished(() => {
        LiteGraph.namedValuesRestore = previous
      })
      LiteGraph.namedValuesRestore = true
      saved[target].widgets_values_named = { first: 'named A' }
      const before = structuredClone(saved.workflow)

      expect(migrateLegacyGroups(saved.workflow, saved.defs)).toMatchObject({
        kind: 'refused',
      })
      expect(saved.workflow).toEqual(before)
    },
  )

  it.for([null, false, 0, ''])(
    'preserves the named widget value %s instead of using its positional value',
    (value) => {
      const { workflow, defs, instance } = fixture()
      const previous = LiteGraph.namedValuesRestore
      onTestFinished(() => {
        LiteGraph.namedValuesRestore = previous
      })
      LiteGraph.namedValuesRestore = true
      instance.widgets_values_named = { first: value, second: 'named B' }

      expect(
        subgraphs(converted(workflow, defs))[0].nodes[0].widgets_values_named,
      ).toEqual({ first: value, second: 'named B' })
    },
  )

  it('removes pre-1.16 forceInput dummy values in members and hosts', () => {
    const { workflow, instance, member } = fixture()
    const defs = {
      Pair: schema('Pair', {
        forced: ['INT', { forceInput: true }],
        steps: ['INT', {}],
      }),
    }
    member.inputs = [{ name: 'forced', type: 'INT', link: null }]
    member.outputs = []
    member.widgets_values = [0, 20]
    instance.inputs = [{ name: 'forced', type: 'INT', link: null }]
    instance.outputs = []
    instance.widgets_values = [37, 0]
    expect(
      subgraphs(converted(workflow, defs))[0].nodes[0].widgets_values_named,
    ).toEqual({ steps: 37 })
  })

  it('preserves reordered same-type boundary inputs by their saved names', () => {
    const { workflow, instance, member } = fixture()
    const defs = {
      Pair: schema('Pair', {
        positive: ['IMAGE', {}],
        negative: ['IMAGE', {}],
      }),
    }
    member.inputs = [
      { name: 'positive', type: 'IMAGE', link: null },
      { name: 'negative', type: 'IMAGE', link: null },
    ]
    member.outputs = []
    member.widgets_values = []
    instance.inputs = [
      { name: 'negative', type: 'IMAGE', link: 11 },
      { name: 'positive', type: 'IMAGE', link: 12 },
    ]
    instance.outputs = []
    instance.widgets_values = []
    const definition = subgraphs(converted(workflow, defs))[0]
    expect(definition.inputs?.map(({ name }) => name)).toEqual([
      'negative',
      'positive',
    ])
    expect(definition.links).toEqual([
      expect.objectContaining({ origin_slot: 1, target_slot: 0 }),
      expect.objectContaining({ origin_slot: 0, target_slot: 1 }),
    ])
  })

  it.for([
    { name: 'missing', names: ['positive'] },
    { name: 'duplicate', names: ['positive', 'positive'] },
    { name: 'unmatched', names: ['positive', 'renamed negative'] },
  ])('refuses $name saved boundary inputs', ({ names }) => {
    const { workflow, instance, member } = fixture()
    const defs = {
      Pair: schema('Pair', {
        positive: ['IMAGE', {}],
        negative: ['IMAGE', {}],
      }),
    }
    member.inputs = ['positive', 'negative'].map((name) => ({
      name,
      type: 'IMAGE',
      link: null,
    }))
    member.widgets_values = []
    instance.inputs = names.map((name) => ({ name, type: 'IMAGE', link: null }))
    instance.widgets_values = []
    const before = structuredClone(workflow)

    expect(migrateLegacyGroups(workflow, defs)).toMatchObject({
      kind: 'refused',
    })
    expect(workflow).toEqual(before)
  })

  it.for([
    {
      version: 0.4,
      links: [[11, 9, 0, 1, 2, 'IMAGE']],
      expectedLinks: [[11, 9, 0, 1, 0, 'IMAGE']],
    },
    {
      version: 1,
      links: [
        {
          id: 11,
          origin_id: 9,
          origin_slot: 0,
          target_id: 1,
          target_slot: 2,
          type: 'IMAGE',
        },
      ],
      expectedLinks: [
        {
          id: 11,
          origin_id: 9,
          origin_slot: 0,
          target_id: 1,
          target_slot: 0,
          type: 'IMAGE',
        },
      ],
    },
  ])(
    'migrates a v$version saved host with sockets for its plain widgets',
    async ({ version, links, expectedLinks }) => {
      const { workflow, defs, group, instance } = fixture()
      useWidgetStore().registerCustomWidgets(ComfyWidgets)
      await useLitegraphService().registerNodeDef('Pair', defs.Pair)
      const config = new GroupNodeConfig(
        'Pair',
        { nodes: group.nodes, links: [] },
        defs,
      )
      await useLitegraphService().registerNodeDef(instance.type, config.build())
      const host = LiteGraph.createNode(instance.type)
      assert(host)
      instance.inputs = host.serialize().inputs
      assert(instance.inputs)
      instance.inputs[2].link = 11
      const saved = {
        ...workflow,
        version,
        state: {
          lastNodeId: 99,
          lastLinkId: 100,
          lastGroupId: 0,
          lastRerouteId: 0,
        },
        nodes: [
          instance,
          {
            ...node('Pair', 9),
            outputs: [{ name: 'out', type: 'IMAGE', links: [11] }],
          },
        ],
        links,
      }
      const before = structuredClone(saved)

      const result = converted(saved, defs)
      expect(result.nodes[0].inputs).toEqual([
        expect.objectContaining({ name: 'in', link: 11 }),
      ])
      expect(result.links).toEqual(expectedLinks)
      const clipboard = workflowToClipboardItems(result)
      assert(clipboard)
      const loaded = receivingGraph()
      loaded.configure({
        ...loaded.serialize(),
        version: 1,
        state: saved.state,
        nodes: clipboard.nodes ?? [],
        links: clipboard.links ?? [],
        definitions: { subgraphs: clipboard.subgraphs ?? [] },
      })
      const loadedHost = loaded.nodes[0]
      assert.instanceOf(loadedHost, SubgraphNode)
      expect(loadedHost.inputs[0].link).toBe(11)
      expect(widgetValues(loadedHost.subgraph.nodes[0])).toEqual({
        first: 'edited A',
        second: 'edited B',
      })
      expect(saved).toEqual(before)
    },
  )

  it.for([
    {
      name: 'unknown connected widget socket',
      input: {
        name: 'unknown',
        type: 'STRING',
        link: 13,
        widget: { name: 'unknown' },
      },
      links: [],
    },
    {
      name: 'widget socket referenced by a parent link',
      input: {
        name: 'first',
        type: 'STRING',
        link: null,
        widget: { name: 'first' },
      },
      links: [[13, 9, 0, 1, 1, 'STRING']],
    },
    {
      name: 'unknown widget socket',
      input: {
        name: 'unknown',
        type: 'STRING',
        link: null,
        widget: { name: 'unknown' },
      },
      links: [],
    },
    {
      name: 'non-widget socket',
      input: { name: 'first', type: 'STRING', link: null },
      links: [],
    },
  ])('refuses an unmapped $name', ({ input, links }) => {
    const { workflow, defs, instance } = fixture()
    assert(instance.inputs)
    instance.inputs[0].name = 'in'
    instance.inputs.push(input)
    const saved = { ...workflow, links }
    const before = structuredClone(saved)
    expect(migrateLegacyGroups(saved, defs)).toMatchObject({ kind: 'refused' })
    expect(saved).toEqual(before)
  })

  it('completes omitted member outputs before validating internal links', () => {
    const { workflow, defs, member, group, instance } = fixture()
    Reflect.deleteProperty(member, 'outputs')
    instance.inputs = []
    group.links = [[0, 0, 0, 0, 1, 'IMAGE']]
    const result = subgraphs(converted(workflow, defs))[0]
    expect(result.links).toContainEqual(
      expect.objectContaining({
        origin_id: result.nodes[0].id,
        target_id: result.nodes[0].id,
        origin_slot: 0,
        target_slot: 0,
      }),
    )
  })

  it('loads an owned subgraph inside a legacy group before its type is registered', async () => {
    const { workflow, defs, group, instance } = fixture()
    useWidgetStore().registerCustomWidgets(ComfyWidgets)
    await useLitegraphService().registerNodeDef('Pair', defs.Pair)
    const owned = subgraphs(converted(workflow, defs))[0]
    group.nodes = [
      {
        ...node(owned.id),
        inputs: [{ name: 'renamed in', type: 'IMAGE', link: null }],
        outputs: [{ name: 'renamed out', type: 'IMAGE', links: [] }],
      },
    ]
    instance.widgets_values = []
    const saved = { ...workflow, definitions: { subgraphs: [owned] } }
    const before = structuredClone(saved)
    const result = converted(saved, defs)
    const items = workflowToClipboardItems(result)
    assert(items)
    const graph = receivingGraph()
    graph.configure({
      ...graph.asSerialisable(),
      nodes: items.nodes,
      links: items.links,
      definitions: { subgraphs: items.subgraphs },
    })
    const host = graph.nodes[0]
    assert.instanceOf(host, SubgraphNode)
    const nested = host.subgraph.nodes[0]
    assert.instanceOf(nested, SubgraphNode)
    expect(nested.subgraph.id).toBe(owned.id)
    expect(widgetValues(nested.subgraph.nodes[0])).toEqual({
      first: 'edited A',
      second: 'edited B',
    })
    expect(host.subgraph.links.size).toBe(2)
    expect(saved).toEqual(before)
  })

  it('retains an owned subgraph member’s promoted widget registers', () => {
    const raw: unknown = JSON.parse(
      readFileSync(
        'browser_tests/assets/subgraphs/subgraph-dynamic-combo-promoted-child.json',
        'utf8',
      ),
    )
    const saved = zComfyWorkflow.parse(raw)
    const member = saved.nodes[1]
    member.widgets_values_named = { 'resize_type.multiplier': 4 }
    const workflow = {
      ...saved,
      nodes: [node('workflow>Promoted')],
      links: [],
      extra: { groupNodes: { Promoted: { nodes: [member], links: [] } } },
    }
    const before = structuredClone(workflow)
    const result = converted(workflow, {})
    const migrated = subgraphs(result).find(
      (definition) => definition.name === 'Promoted',
    )
    expect(migrated?.nodes[0]).toMatchObject({
      type: '7c0d9e16-1d55-4f2e-9a61-fe2580258001',
      widgets_values: [4],
      widgets_values_named: { 'resize_type.multiplier': 4 },
      properties: { proxyWidgets: [['57', 'resize_type.multiplier']] },
    })
    expect(migrated?.nodes[0].properties).not.toHaveProperty(
      'legacyGroupWidgetNames',
    )
    expect(workflow).toEqual(before)
  })

  it('refuses a foreign subgraph member even when another workflow registered its schema', () => {
    const { workflow, defs, member } = fixture()
    member.type = '11111111-1111-4111-8111-111111111111'
    const before = structuredClone(workflow)
    expect(
      migrateLegacyGroups(workflow, {
        ...defs,
        [member.type]: schema(
          member.type,
          { first: ['STRING', {}], second: ['STRING', {}], in: ['IMAGE', {}] },
          ['IMAGE'],
        ),
      }),
    ).toMatchObject({ kind: 'refused' })
    expect(workflow).toEqual(before)
  })

  it('allocates distinct safe member and link IDs after the largest safe ID', () => {
    const { workflow, defs, group, instance } = fixture()
    instance.widgets_values = ['A', 'B', 'C', 'D']
    instance.inputs = [
      { name: 'in', type: 'IMAGE', link: null },
      { name: 'Pair in', type: 'IMAGE', link: null },
    ]
    group.nodes.push(structuredClone(group.nodes[0]))
    const definition = subgraphs(
      converted(
        {
          ...workflow,
          nodes: [...workflow.nodes, node('Pair', Number.MAX_SAFE_INTEGER)],
          links: [[Number.MAX_SAFE_INTEGER, 9, 0, 8, 0, 'IMAGE']],
        },
        defs,
      ),
    )[0]
    expect(definition.nodes.map(({ id }) => id)).toEqual([2, 3])
    expect(definition.links?.map(({ id }) => id)).toEqual([1, 2, 3, 4])
  })

  it('leaves registered slash-category extension nodes unchanged', () => {
    expect(
      migrateLegacyGroups(
        { nodes: [{ type: 'workflow/Export' }] },
        { 'workflow/Export': schema('workflow/Export') },
      ),
    ).toEqual({ kind: 'unchanged' })
  })

  it('preserves named member values for widgets driven by an internal link', () => {
    const { workflow, defs, member, instance, group } = fixture()
    const previous = LiteGraph.namedValuesRestore
    onTestFinished(() => {
      LiteGraph.namedValuesRestore = previous
    })
    LiteGraph.namedValuesRestore = true
    Object.assign(member, {
      inputs: [
        ...member.inputs,
        { name: 'first', type: 'STRING', link: 1, widget: { name: 'first' } },
      ],
      widgets_values_named: { first: 'named member A', second: 'template B' },
    })
    group.links = [[0, 0, 0, 1, 1, 'STRING']]
    instance.widgets_values = ['edited B']
    const result = subgraphs(converted(workflow, defs))[0]
    expect(result.nodes[0].widgets_values_named).toEqual({
      first: 'named member A',
      second: 'edited B',
    })
  })

  it('places IO nodes outside the saved member bounds', () => {
    const { workflow, defs, member } = fixture()
    member.pos = [-300, 450]
    const definition = subgraphs(converted(workflow, defs))[0]
    expect(definition.inputNode.bounding).toEqual([-425, 475, 75, 100])
    expect(definition.outputNode.bounding).toEqual([-50, 475, 75, 100])
  })

  it('migrates saved LoadAudio widget values using registered widget types', () => {
    const { workflow, member, instance } = fixture()
    const saved = JSON.parse(
      readFileSync(
        'browser_tests/assets/widgets/linked_core_media.json',
        'utf8',
      ),
    )
    const audio = zComfyWorkflow
      .parse(saved)
      .nodes.find(({ type }) => type === 'LoadAudio')
    assert.exists(audio)
    Object.assign(member, audio, { inputs: [] })
    const input = {
      ...workflow,
      nodes: [
        {
          ...instance,
          inputs: [],
          widgets_values: ['edited-audio.wav', null, ''],
        },
      ],
    }
    useWidgetStore().registerCustomWidgets({
      AUDIO_UI: ComfyWidgets.STRING,
      AUDIOUPLOAD: ComfyWidgets.STRING,
    })
    const defs = {
      LoadAudio: schema(
        'LoadAudio',
        {
          audio: [
            ['linked-audio.wav', 'edited-audio.wav'],
            { audio_upload: true },
          ],
          audioUI: ['AUDIO_UI', {}],
          upload: ['AUDIOUPLOAD', {}],
        },
        ['AUDIO'],
      ),
    }

    expect(subgraphs(converted(input, defs))[0]).toMatchObject({
      inputs: [],
      nodes: [
        {
          type: 'LoadAudio',
          widgets_values_named: {
            audio: 'edited-audio.wav',
            audioUI: null,
            upload: '',
          },
        },
      ],
    })
  })

  it('migrates legacy LoadImage upload values without creating an upload socket', () => {
    const { workflow, member, instance } = fixture()
    member.type = 'LoadImage'
    member.inputs = []
    member.widgets_values = ['template.png', 'image']
    instance.inputs = []
    instance.widgets_values = ['edited.png', 'image']
    const defs = {
      LoadImage: schema(
        'LoadImage',
        {
          image: [['template.png', 'edited.png'], { image_upload: true }],
          upload: [
            'IMAGEUPLOAD',
            { image_upload: true, imageInputName: 'image' },
          ],
        },
        ['IMAGE'],
      ),
    }

    const definition = subgraphs(converted(workflow, defs))[0]
    expect(definition).toMatchObject({
      inputs: [],
      nodes: [
        {
          type: 'LoadImage',
          widgets_values_named: { image: 'edited.png', upload: 'image' },
        },
      ],
    })
  })

  it('converts groups when Web Crypto only provides getRandomValues', () => {
    const { workflow, defs } = fixture()
    vi.stubGlobal('crypto', {
      getRandomValues: crypto.getRandomValues.bind(crypto),
    })

    const result = converted(workflow, defs)
    expect(subgraphs(result)[0]).toMatchObject({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      inputs: [{ id: expect.stringMatching(/^[0-9a-f-]{36}$/) }],
      outputs: [{ id: expect.stringMatching(/^[0-9a-f-]{36}$/) }],
    })
  })

  it('refuses an unavailable group whose name is inherited from Object', () => {
    const { workflow, defs, instance } = fixture()
    instance.type = 'workflow>constructor'
    const before = structuredClone(workflow)

    expect(migrateLegacyGroups(workflow, defs)).toEqual({
      kind: 'refused',
      reason: 'Missing or cyclic group: constructor',
    })
    expect(workflow).toEqual(before)
  })

  it.for([false, true])(
    'preserves reordered widgets, Primitive and combo controls through real load, paste and reload with named restoration %s',
    async (named) => {
      const previous = LiteGraph.namedValuesRestore
      onTestFinished(() => {
        LiteGraph.namedValuesRestore = previous
      })
      LiteGraph.namedValuesRestore = named
      useWidgetStore().registerCustomWidgets(ComfyWidgets)
      const defs = {
        'migration/Pair': schema('migration/Pair', {
          first: ['STRING', { default: 'a' }],
          second: ['STRING', { default: 'b' }],
        }),
        'migration/Numeric': schema('migration/Numeric', {
          seed: ['INT', { default: 0 }],
          text: ['STRING', { default: 'template' }],
        }),
        'migration/Combo': schema('migration/Combo', {
          choice: [['a', 'b'], { control_after_generate: true }],
          text: ['STRING', { default: 'template' }],
        }),
      }
      vi.mocked(app.registerNodeDef).mockImplementation(async (name, def) =>
        useLitegraphService().registerNodeDef(name, def),
      )
      await Promise.all(
        Object.entries(defs).map(async ([name, def]) => {
          await useLitegraphService().registerNodeDef(name, def)
          const constructor = LiteGraph.registered_node_types[name]
          assert(constructor)
          await widgetInputsExtension.beforeRegisterNodeDef?.(
            constructor,
            def,
            app,
          )
        }),
      )
      const Pair = LiteGraph.registered_node_types['migration/Pair']
      assert(Pair)
      class ReorderedPair extends Pair {
        constructor(title: string) {
          super(title)
          this.widgets?.reverse()
        }
      }
      LiteGraph.registerNodeType('migration/Pair', ReorderedPair)
      LiteGraph.registerNodeType('PrimitiveNode', PrimitiveNode)
      const primitive = {
        ...node('PrimitiveNode', 2),
        title: 'Number',
        widgets_values: [123, 'fixed'],
        outputs: [{ name: 'INT', type: 'INT', links: [] }],
      }
      const numeric = {
        ...node('migration/Numeric', 3),
        widgets_values: [456, 'randomize', 'template'],
        inputs: [
          { name: 'seed', type: 'INT', link: null, widget: { name: 'seed' } },
        ],
      }
      const workflow = {
        version: 0.4,
        last_node_id: 10,
        last_link_id: 0,
        nodes: [
          {
            ...node('workflow>Controls', 10),
            widgets_values: [
              'user A',
              'user B',
              987654,
              'increment',
              'tail unique',
              'b',
              'increment-wrap',
              'b.*',
              'combo text',
            ],
          },
        ],
        links: [],
        extra: {
          groupNodes: {
            Controls: {
              nodes: [
                {
                  ...node('migration/Pair'),
                  widgets_values: ['template A', 'template B'],
                },
                primitive,
                numeric,
                {
                  ...node('migration/Combo', 4),
                  widgets_values: ['a', 'fixed', '', 'template'],
                },
              ],
              links: [[1, 0, 2, 0, 2, 'INT']],
            },
          },
        },
      }
      const original = structuredClone(workflow)
      const result = converted(workflow, defs)
      const clipboard = workflowToClipboardItems(result)
      assert(clipboard)
      const loaded = receivingGraph()
      const graphData: SerialisableGraph = {
        id: crypto.randomUUID(),
        revision: 0,
        version: 1,
        state: {
          lastNodeId: 10,
          lastLinkId: 0,
          lastGroupId: 0,
          lastRerouteId: 0,
        },
        nodes: clipboard.nodes ?? [],
        links: clipboard.links ?? [],
        groups: [],
        definitions: { subgraphs: clipboard.subgraphs ?? [] },
      }
      loaded.configure(graphData)
      expectMigratedValues(loaded.nodes[0])
      const before = structuredClone(clipboard)
      const receiving = receivingGraph()
      const element = document.createElement('canvas')
      element.getContext = vi
        .fn()
        .mockReturnValue(createMockCanvasRenderingContext2D())
      const canvas = new LGraphCanvas(element, receiving, {
        skip_render: true,
        skip_events: true,
      })
      onTestFinished(() => canvas.stopRendering())
      const pasted = canvas._deserializeItems(clipboard, {
        position: [700, 500],
      })
      assert(pasted)
      expectMigratedValues([...pasted.nodes.values()][0])
      const reloaded = receivingGraph()
      reloaded.configure(receiving.serialize())
      expectMigratedValues(reloaded.nodes[0])
      expect(workflow).toEqual(original)
      expect(clipboard).toEqual(before)
      expect(LiteGraph.namedValuesRestore).toBe(named)
      expect(
        LiteGraph.registered_node_types['workflow>Controls'],
      ).toBeUndefined()
    },
  )

  it.for([
    null,
    {},
    { nodes: [{ type: 'Ordinary' }] },
    { extra: { groupNodes: 'unused' }, nodes: [] },
  ])('does not validate unrelated ordinary data %j', (workflow) => {
    expect(migrateLegacyGroups(workflow, {})).toEqual({ kind: 'unchanged' })
  })

  it('leaves cyclic ordinary definitions alone without recursively validating them', () => {
    const subgraph: {
      nodes: ComfyNode[]
      definitions: { subgraphs: unknown[] }
    } = { nodes: [], definitions: { subgraphs: [] } }
    subgraph.definitions.subgraphs.push(subgraph)
    const workflow = { nodes: [], definitions: { subgraphs: [subgraph] } }
    expect(migrateLegacyGroups(workflow, {})).toEqual({ kind: 'unchanged' })
    subgraph.nodes.push(node('workflow>Missing'))
    expect(migrateLegacyGroups(workflow, {})).toEqual({
      kind: 'refused',
      reason: 'Cyclic subgraph definitions',
    })
  })

  it('preserves edited sampler and prompt values in the real v1.3.3 workflow', () => {
    const raw: unknown = JSON.parse(
      readFileSync(
        'browser_tests/assets/groupnodes/group_node_v1.3.3.json',
        'utf8',
      ),
    )
    const workflow = zComfyWorkflow.parse(raw)
    workflow.nodes[0].widgets_values = [
      640,
      768,
      2,
      'v1-5-pruned-emaonly.ckpt',
      'edited positive',
      'edited negative',
      1234567,
      'fixed',
      37,
      4.5,
      'dpmpp_2m',
      'karras',
      0.42,
      'edited prefix',
    ]
    const defs = {
      EmptyLatentImage: schema(
        'EmptyLatentImage',
        { width: ['INT', {}], height: ['INT', {}], batch_size: ['INT', {}] },
        ['LATENT'],
      ),
      CheckpointLoaderSimple: schema(
        'CheckpointLoaderSimple',
        { ckpt_name: [['v1-5-pruned-emaonly.ckpt'], {}] },
        ['MODEL', 'CLIP', 'VAE'],
      ),
      CLIPTextEncode: schema(
        'CLIPTextEncode',
        { text: ['STRING', {}], clip: ['CLIP', {}] },
        ['CONDITIONING'],
      ),
      KSampler: schema(
        'KSampler',
        {
          model: ['MODEL', {}],
          seed: ['INT', {}],
          steps: ['INT', {}],
          cfg: ['FLOAT', {}],
          sampler_name: [['euler', 'dpmpp_2m'], {}],
          scheduler: [['normal', 'karras'], {}],
          positive: ['CONDITIONING', {}],
          negative: ['CONDITIONING', {}],
          latent_image: ['LATENT', {}],
          denoise: ['FLOAT', {}],
        },
        ['LATENT'],
      ),
      VAEDecode: schema(
        'VAEDecode',
        { samples: ['LATENT', {}], vae: ['VAE', {}] },
        ['IMAGE'],
      ),
      SaveImage: schema(
        'SaveImage',
        { images: ['IMAGE', {}], filename_prefix: ['STRING', {}] },
        ['IMAGE'],
      ),
    }
    const before = structuredClone(workflow)
    const result = converted(workflow, defs)
    const members = subgraphs(result)[0].nodes
    expect(
      members.find((member) => member.type === 'KSampler')
        ?.widgets_values_named,
    ).toEqual({
      seed: 1234567,
      control_after_generate: 'fixed',
      steps: 37,
      cfg: 4.5,
      sampler_name: 'dpmpp_2m',
      scheduler: 'karras',
      denoise: 0.42,
    })
    expect(
      members
        .filter((member) => member.type === 'CLIPTextEncode')
        .map((member) => member.widgets_values_named),
    ).toEqual([{ text: 'edited positive' }, { text: 'edited negative' }])
    expect(
      members.find((member) => member.type === 'SaveImage')
        ?.widgets_values_named,
    ).toEqual({ filename_prefix: 'edited prefix' })
    expect(
      members.find((member) => member.type === 'SaveImage')?.outputs,
    ).toEqual([expect.objectContaining({ name: 'out', type: 'IMAGE' })])
    expect(workflow).toEqual(before)
  })

  it.for(['workflow/hello', 'workflow>Outer'])(
    'disambiguates repeated controls by position in %s',
    (type) => {
      const raw: unknown = JSON.parse(
        readFileSync(
          'browser_tests/assets/groupnodes/legacy_group_node.json',
          'utf8',
        ),
      )
      const workflow = zComfyWorkflow.parse(raw)
      const instance = workflow.nodes[0]
      assert(Array.isArray(instance.widgets_values))
      instance.widgets_values[1] = 123
      instance.widgets_values[2] = 'increment'
      instance.widgets_values[10] = 456
      instance.widgets_values[11] = 'decrement'
      workflow.extra = {
        ...workflow.extra,
        groupNodes: {
          ...z
            .record(z.string(), z.unknown())
            .parse(workflow.extra?.groupNodes),
          Outer: { nodes: [structuredClone(instance)], links: [] },
        },
      }
      instance.type = type
      const previous = LiteGraph.namedValuesRestore
      onTestFinished(() => {
        LiteGraph.namedValuesRestore = previous
      })
      LiteGraph.namedValuesRestore = true
      const shared = {
        model: ['MODEL', {}],
        positive: ['CONDITIONING', {}],
        negative: ['CONDITIONING', {}],
        latent_image: ['LATENT', {}],
      } satisfies NonNullable<ComfyNodeDef['input']>['required']
      const sampler = {
        steps: ['INT', {}],
        cfg: ['FLOAT', {}],
        sampler_name: [['euler'], {}],
        scheduler: [['normal'], {}],
      } satisfies NonNullable<ComfyNodeDef['input']>['required']
      const defs = {
        KSamplerAdvanced: schema(
          'KSamplerAdvanced',
          {
            ...shared,
            add_noise: [['enable', 'disable'], {}],
            noise_seed: ['INT', {}],
            ...sampler,
            start_at_step: ['INT', {}],
            end_at_step: ['INT', {}],
            return_with_leftover_noise: [['enable', 'disable'], {}],
          },
          ['LATENT'],
        ),
        KSampler: schema(
          'KSampler',
          { ...shared, seed: ['INT', {}], ...sampler, denoise: ['FLOAT', {}] },
          ['LATENT'],
        ),
      }
      const before = structuredClone(workflow)
      const result = converted(workflow, defs)
      const definition = subgraphs(result)[0]
      expect(definition.name).toBe('hello')
      expect(definition.nodes[0].widgets_values_named).toMatchObject({
        noise_seed: 123,
        control_after_generate: 'increment',
      })
      expect(definition.nodes[1].widgets_values_named).toMatchObject({
        seed: 456,
        control_after_generate: 'decrement',
      })
      expect(workflow).toEqual(before)
      const ambiguous = structuredClone(defs)
      assert(ambiguous.KSampler.input?.required)
      ambiguous.KSampler.input.required.control_after_generate = ['STRING', {}]
      expect(migrateLegacyGroups(workflow, ambiguous)).toMatchObject({
        kind: 'refused',
        reason: 'Duplicate widget names require positional occurrence identity',
      })
      expect(workflow).toEqual(before)
    },
  )

  it('keeps numeric Primitive controls positional for deferred restoration and preserves internal endpoints', () => {
    const primitive = {
      ...node('PrimitiveNode'),
      title: 'Number',
      widgets_values: [1, 'fixed'],
      outputs: [{ name: 'INT', type: 'INT', links: [1] }],
    }
    const target = {
      ...node('Numeric', 2),
      widgets_values: [2, 'randomize'],
      inputs: [
        { name: 'seed', type: 'INT', link: 1, widget: { name: 'seed' } },
      ],
    }
    const workflow = {
      version: 0.4,
      last_node_id: 3,
      last_link_id: 1,
      nodes: [
        { ...node('workflow>Number', 3), widgets_values: [923, 'increment'] },
      ],
      links: [],
      extra: {
        groupNodes: {
          Number: {
            nodes: [primitive, target],
            links: [[0, 0, 1, 0, 1, 'INT']],
          },
        },
      },
    }
    const defs = { Numeric: schema('Numeric', { seed: ['INT', {}] }) }
    const result = converted(workflow, defs)
    const definition = subgraphs(result)[0]
    expect(definition.nodes[0].widgets_values).toEqual([923, 'increment'])
    expect(definition.nodes[0]).not.toHaveProperty('widgets_values_named')
    expect(definition.links).toEqual([
      expect.objectContaining({
        origin_id: definition.nodes[0].id,
        origin_slot: 0,
        target_id: definition.nodes[1].id,
        target_slot: 0,
      }),
    ])
    const disconnected = {
      ...workflow,
      extra: { groupNodes: { Number: { nodes: [primitive], links: [] } } },
    }
    const before = structuredClone(disconnected)
    expect(migrateLegacyGroups(disconnected, defs)).toMatchObject({
      kind: 'refused',
    })
    expect(disconnected).toEqual(before)
  })

  it.for(['workflow>', 'workflow/'])(
    'preserves instance edits, raw metadata and external endpoints for %s',
    (prefix) => {
      const { workflow, defs, instance } = fixture()
      instance.type = `${prefix}Pair`
      const before = structuredClone(workflow)
      const result = converted(workflow, defs)
      const definition = subgraphs(result)[0]
      expect(definition.nodes[0]).toMatchObject({
        type: 'Pair',
        custom: { preserved: true },
        widgets_values_named: { first: 'edited A', second: 'edited B' },
      })
      expect(definition.nodes[0]).not.toHaveProperty('widgets_values')
      expect(result.nodes[0]).toMatchObject({
        id: 1,
        pos: [10, 20],
        inputs: [{ name: 'renamed in', link: 11 }],
        outputs: [{ name: 'renamed out', links: [12] }],
      })
      expect(definition.links).toEqual([
        expect.objectContaining({
          origin_id: -10,
          origin_slot: 0,
          target_id: definition.nodes[0].id,
          target_slot: 0,
        }),
        expect.objectContaining({
          origin_id: definition.nodes[0].id,
          origin_slot: 0,
          target_id: -20,
          target_slot: 0,
        }),
      ])
      expect(result).toMatchObject({
        custom: 'root',
        extra: { custom: 'keep' },
        last_node_id: 99,
        last_link_id: 100,
      })
      expect(result.extra).not.toHaveProperty('groupNodes')
      expect(workflow).toEqual(before)
      expect(migrateLegacyGroups(result, defs)).toEqual({ kind: 'unchanged' })
    },
  )

  it('supports v1 roots and legacy instances inside existing ordinary subgraphs', () => {
    const { workflow, defs } = fixture()
    const first = converted(workflow, defs)
    const definition = subgraphs(first)[0]
    assert(definition)
    const ordinary = { ...definition, nodes: workflow.nodes, links: [] }
    const v1 = {
      version: 1,
      state: {
        lastNodeId: 200,
        lastLinkId: 300,
        lastGroupId: 0,
        lastRerouteId: 0,
      },
      nodes: [],
      definitions: { subgraphs: [ordinary] },
      extra: workflow.extra,
    }
    const result = converted(v1, defs)
    expect(result.definitions?.subgraphs[0].id).toBe(ordinary.id)
    expect(subgraphs(result)[0].nodes[0].type).not.toMatch(/^workflow/)
    expect(result.definitions?.subgraphs).toHaveLength(2)
    expect(result.state).toMatchObject({ lastNodeId: 200, lastLinkId: 300 })
  })

  it('recursively transfers nested instance edits without constructing legacy nodes', () => {
    const { workflow, defs, instance } = fixture()
    const nested = {
      ...instance,
      id: 2,
      widgets_values: ['nested A', 'nested B'],
      inputs: [{ name: 'in', type: 'IMAGE', link: null }],
      outputs: [{ name: 'out', type: 'IMAGE', links: [] }],
    }
    workflow.extra.groupNodes = {
      ...workflow.extra.groupNodes,
      Outer: { nodes: [nested], links: [] },
    }
    instance.type = 'workflow>Outer'
    const result = converted(workflow, defs)
    expect(result.definitions?.subgraphs).toHaveLength(2)
    const leaf = subgraphs(result).find(
      (definition) => definition.name === 'Pair',
    )
    expect(leaf?.nodes[0].widgets_values_named).toEqual({
      first: 'edited A',
      second: 'edited B',
    })
  })

  it.for(['workflow>Pair', 'workflow/Pair'])(
    'retains nested %s widget connections stored separately from cleared input links',
    (type) => {
      const { workflow, defs, instance } = fixture()
      workflow.extra.groupNodes.Outer = {
        nodes: [
          {
            ...node('Source', 9),
            outputs: [{ name: 'text', type: 'STRING', links: [] }],
          },
          {
            ...node(type, 2),
            widgets_values: ['nested A', 'nested B'],
            inputs: [
              {
                name: 'second',
                type: 'STRING',
                link: null,
                widget: { name: 'second' },
              },
              {
                name: 'first',
                type: 'STRING',
                link: null,
                widget: { name: 'first' },
              },
              { name: 'in', type: 'IMAGE', link: null },
            ],
            outputs: [{ name: 'out', type: 'IMAGE', links: [] }],
          },
        ],
        links: [[0, 0, 1, 1, 9, 'STRING']],
      }
      instance.type = 'workflow>Outer'
      instance.widgets_values = ['edited B']
      instance.inputs = [{ name: 'in', type: 'IMAGE', link: null }]
      const result = converted(workflow, {
        ...defs,
        Source: schema('Source', {}, ['STRING']),
      })
      const outer = subgraphs(result).find(({ name }) => name === 'Outer')
      const inner = subgraphs(result).find(({ name }) => name === 'Pair')
      assert(outer)
      assert(inner)
      expect(outer.links).toContainEqual(
        expect.objectContaining({
          origin_id: outer.nodes[0].id,
          origin_slot: 0,
          target_id: outer.nodes[1].id,
          target_slot: 0,
        }),
      )
      expect(inner.inputs?.[0].name).toBe('first')
      expect(inner.links).toContainEqual(
        expect.objectContaining({
          origin_id: -10,
          origin_slot: 0,
          target_id: inner.nodes[0].id,
          target_slot: 1,
        }),
      )
      expect(inner.nodes[0].widgets_values_named).toEqual({
        first: 'nested A',
        second: 'edited B',
      })
    },
  )

  it('migrates nested unlinked plain-widget sockets before creating boundary links', async () => {
    const { workflow, defs, instance, group } = fixture()
    useWidgetStore().registerCustomWidgets(ComfyWidgets)
    await useLitegraphService().registerNodeDef('Pair', defs.Pair)
    const config = new GroupNodeConfig(
      'Pair',
      { nodes: group.nodes, links: [] },
      defs,
    )
    await useLitegraphService().registerNodeDef(instance.type, config.build())
    const host = LiteGraph.createNode(instance.type)
    assert(host)
    workflow.extra.groupNodes.Outer = {
      nodes: [{ ...instance, inputs: host.serialize().inputs }],
      links: [],
    }
    instance.type = 'workflow>Outer'
    instance.inputs = [{ name: 'in', type: 'IMAGE', link: null }]
    const result = converted(workflow, defs)
    const leaf = subgraphs(result).find(({ name }) => name === 'Pair')
    expect(leaf?.inputs).toEqual([
      expect.objectContaining({ name: 'in', type: 'IMAGE' }),
    ])
    expect(leaf?.nodes[0].widgets_values_named).toEqual({
      first: 'edited A',
      second: 'edited B',
    })
  })

  it.for(['', 'IMAGE'])(
    'preserves a Reroute boundary beside another input with schema name "%s"',
    async (inputName) => {
      const { workflow, defs, instance, group } = fixture()
      useWidgetStore().registerCustomWidgets(ComfyWidgets)
      await useLitegraphService().registerNodeDef('Pair', defs.Pair)
      await rerouteNodeExtension.registerCustomNodes?.(app)
      group.nodes.unshift({
        ...node('Reroute', 2),
        inputs: [{ name: '', type: '*', link: null }],
        outputs: [{ name: '', type: 'IMAGE', links: [] }],
      })
      instance.inputs = [
        { name: 'IMAGE', type: 'IMAGE', link: null },
        { name: 'in', type: 'IMAGE', link: null },
      ]
      const migrated = converted(workflow, {
        ...defs,
        Reroute: schema('Reroute', { [inputName]: ['*', {}] }, ['*']),
      })
      const result = subgraphs(migrated)[0]
      expect(result.inputs?.map(({ name }) => name)).toEqual(['IMAGE', 'in'])
      expect(result.links).toContainEqual(
        expect.objectContaining({
          origin_id: -10,
          origin_slot: 0,
          target_id: result.nodes[0].id,
          target_slot: 0,
        }),
      )
      const clipboard = workflowToClipboardItems(migrated)
      assert(clipboard)
      const loaded = receivingGraph()
      loaded.configure({
        ...loaded.serialize(),
        version: 1,
        state: {
          lastNodeId: 99,
          lastLinkId: 100,
          lastGroupId: 0,
          lastRerouteId: 0,
        },
        nodes: clipboard.nodes ?? [],
        links: clipboard.links ?? [],
        definitions: { subgraphs: clipboard.subgraphs ?? [] },
      })
      const host = loaded.nodes[0]
      assert.instanceOf(host, SubgraphNode)
      const reroute = host.subgraph.nodes.find(({ type }) => type === 'Reroute')
      assert(reroute)
      expect(reroute.getInputLink(0)?.origin_id).toBe('-10')
    },
  )

  it('loads an external Primitive connection to a plain widget on the group host', async () => {
    const { workflow, defs, instance } = fixture()
    useWidgetStore().registerCustomWidgets(ComfyWidgets)
    await useLitegraphService().registerNodeDef('Pair', defs.Pair)
    const constructor = LiteGraph.registered_node_types.Pair
    assert(constructor)
    await widgetInputsExtension.beforeRegisterNodeDef?.(
      constructor,
      defs.Pair,
      app,
    )
    LiteGraph.registerNodeType('PrimitiveNode', PrimitiveNode)
    instance.inputs = [
      { name: 'first', type: 'STRING', link: 13, widget: { name: 'first' } },
      { name: 'in', type: 'IMAGE', link: null },
    ]
    const result = converted(
      {
        ...workflow,
        nodes: [
          instance,
          {
            ...node('PrimitiveNode', 9),
            widgets_values: ['external text'],
            outputs: [{ name: 'STRING', type: 'STRING', links: [13] }],
          },
        ],
        links: [[13, 9, 0, 1, 0, 'STRING']],
      },
      defs,
    )
    const clipboard = workflowToClipboardItems(result)
    assert(clipboard)
    const loaded = receivingGraph()
    loaded.configure({
      ...loaded.serialize(),
      version: 1,
      state: {
        lastNodeId: 99,
        lastLinkId: 100,
        lastGroupId: 0,
        lastRerouteId: 0,
      },
      nodes: clipboard.nodes ?? [],
      links: clipboard.links ?? [],
      definitions: { subgraphs: clipboard.subgraphs ?? [] },
    })
    const host = loaded.nodes[0]
    assert.instanceOf(host, SubgraphNode)
    expect(host.inputs.find(({ name }) => name === 'first')).toMatchObject({
      name: 'first',
      link: 13,
    })
    const definition = subgraphs(result)[0]
    expect(definition.links).toContainEqual(
      expect.objectContaining({
        origin_id: -10,
        origin_slot: 0,
        target_id: definition.nodes[0].id,
        target_slot: 1,
      }),
    )
    expect(widgetValues(host.subgraph.nodes[0])).toEqual({
      first: 'edited A',
      second: 'edited B',
    })
    const primitive = loaded.nodes.find(({ type }) => type === 'PrimitiveNode')
    assert.instanceOf(primitive, PrimitiveNode)
    primitive.applyToGraph()
    expect(widgetValues(host)).toEqual({ first: 'external text' })
    expect(host.serialize().widgets_values).toEqual(['external text'])
  })

  it.for([
    { format: 'legacy', spec: [['a', 'b'], { control_after_generate: true }] },
    {
      format: 'COMBO',
      spec: ['COMBO', { options: ['a', 'b'], control_after_generate: true }],
    },
  ] satisfies { format: string; spec: InputSpec }[])(
    'preserves controlled $format combo mode and filter values by name',
    ({ spec }) => {
      const { workflow, defs, instance, member } = fixture()
      defs.Pair = schema('Pair', {
        choice: spec,
      })
      member.inputs = []
      member.outputs = []
      member.widgets_values = ['a', 'fixed', 'a,b']
      instance.inputs = []
      instance.outputs = []
      instance.widgets_values = ['b', 'randomize', 'b']
      const result = converted(workflow, defs)
      expect(subgraphs(result)[0].nodes[0].widgets_values_named).toEqual({
        choice: 'b',
        control_after_generate: 'randomize',
        control_filter_list: 'b',
      })
    },
  )

  it('uses input_order for retained internally connected widget values', () => {
    const { workflow, defs, member, instance, group } = fixture()
    defs.Pair.input_order = { required: ['second', 'first', 'in'] }
    member.widgets_values = ['template B', 'template A']
    const input = {
      name: 'first',
      type: 'STRING',
      link: null,
      widget: { name: 'first' },
    }
    member.inputs.push(input)
    group.nodes.push({
      ...node('Source', 2),
      outputs: [{ name: 'text', type: 'STRING', links: [] }],
    })
    group.links.push([1, 0, 0, 1, 2, 'STRING'])
    instance.widgets_values = ['edited B']
    const result = converted(workflow, {
      ...defs,
      Source: schema('Source', {}, ['STRING']),
    })
    expect(subgraphs(result)[0].nodes[0].widgets_values_named).toEqual({
      first: 'template A',
      second: 'edited B',
    })
  })

  it('transfers nested seed controls without treating generated names as backend modes', () => {
    const { workflow, defs, member, instance } = fixture()
    defs.Pair = schema('Pair', { seed: ['INT', {}] })
    member.inputs = []
    member.outputs = []
    Object.assign(member, { widgets_values: [17, 'fixed'] })
    const nested = {
      ...node('workflow>Pair', 2),
      widgets_values: [29, 'randomize'],
    }
    workflow.extra.groupNodes.Outer = { nodes: [nested], links: [] }
    instance.type = 'workflow>Outer'
    instance.inputs = []
    instance.outputs = []
    Object.assign(instance, { widgets_values: [43, 'increment'] })
    const result = converted(workflow, defs)
    expect(
      subgraphs(result).find(({ name }) => name === 'Pair')?.nodes[0]
        .widgets_values_named,
    ).toEqual({ seed: 43, control_after_generate: 'increment' })
  })

  it.for([0.4, 1])(
    'preserves unrelated model metadata in version %s',
    (version) => {
      const { workflow, defs } = fixture()
      const input = {
        ...workflow,
        version,
        state: {
          lastNodeId: 99,
          lastLinkId: 100,
          lastGroupId: 0,
          lastRerouteId: 0,
        },
        models: [{ name: 'local model' }],
      }
      expect(converted(input, defs).models).toEqual([{ name: 'local model' }])
    },
  )

  it('accepts omitted widget values for a socket-only group', () => {
    const { workflow, defs, member, instance } = fixture()
    defs.Pair = schema('Pair', { in: ['IMAGE', {}] }, ['IMAGE'])
    member.widgets_values = []
    Reflect.deleteProperty(instance, 'widgets_values')
    expect(
      subgraphs(converted(workflow, defs))[0].nodes[0].widgets_values_named,
    ).toEqual({})
  })

  it.for([
    {
      version: 0.4,
      links: [[12, '1', 1, 2, 0, 'IMAGE']],
      reason: 'Unmapped parent output: Pair:1',
    },
    {
      version: 1,
      links: [
        {
          id: 12,
          origin_id: '1',
          origin_slot: 1,
          target_id: 2,
          target_slot: 0,
          type: 'IMAGE',
        },
      ],
      reason: 'Unmapped parent output: Pair:1',
    },
    {
      version: 0.4,
      links: [[11, 2, 0, '1', 1, 'IMAGE']],
      reason: 'Unmapped parent input: Pair:1',
    },
    {
      version: 1,
      links: [
        {
          id: 11,
          origin_id: 2,
          origin_slot: 0,
          target_id: '1',
          target_slot: 1,
          type: 'IMAGE',
        },
      ],
      reason: 'Unmapped parent input: Pair:1',
    },
  ])('refuses $reason in version $version', ({ version, links, reason }) => {
    const { workflow, defs } = fixture()
    const input = {
      ...workflow,
      version,
      links,
      state: {
        lastNodeId: 99,
        lastLinkId: 100,
        lastGroupId: 0,
        lastRerouteId: 0,
      },
    }
    const before = structuredClone(input)
    expect(migrateLegacyGroups(input, defs)).toEqual({
      kind: 'refused',
      reason,
    })
    expect(input).toEqual(before)
  })

  it.for([
    { direction: 'output', links: [[12, 1, 0, 2, 0, 'IMAGE']] },
    { direction: 'input', links: [[11, 2, 0, 1, 0, 'IMAGE']] },
  ])('preserves a mapped parent $direction link', ({ links }) => {
    const { workflow, defs } = fixture()
    const input = { ...workflow, links }
    expect(converted(input, defs).links).toEqual(links)
  })

  it('preserves a text Primitive without generating numeric controls', () => {
    const { workflow, instance } = fixture()
    instance.inputs = []
    instance.outputs = []
    instance.widgets_values = ['edited text']
    workflow.extra.groupNodes.Pair = {
      nodes: [
        {
          ...node('PrimitiveNode'),
          widgets_values: ['template'],
          outputs: [{ name: 'STRING', type: 'STRING', links: [1] }],
        },
        {
          ...node('Text', 2),
          widgets_values: ['target'],
          inputs: [
            { name: 'text', type: 'STRING', link: 1, widget: { name: 'text' } },
          ],
        },
      ],
      links: [[0, 0, 1, 0, 1, 'STRING']],
    }
    const result = converted(workflow, {
      Text: schema('Text', { text: ['STRING', {}] }),
    })
    expect(subgraphs(result)[0].nodes[0].widgets_values).toEqual([
      'edited text',
    ])
  })

  it.for([
    {
      failure: 'missing schema',
      setup: ({ workflow, group }: ReturnType<typeof fixture>) => {
        group.nodes[0].type = 'Missing'
        return workflow
      },
    },
    {
      failure: 'cycle',
      setup: ({ workflow, group }: ReturnType<typeof fixture>) => {
        group.nodes[0].type = 'workflow>Pair'
        return workflow
      },
    },
    {
      failure: 'bad link',
      setup: ({ workflow, group }: ReturnType<typeof fixture>) => {
        group.links = [[0, 9, 0, 0, 1, 'IMAGE']]
        return workflow
      },
    },
    {
      failure: 'duplicate target',
      setup: ({ workflow, group }: ReturnType<typeof fixture>) => {
        group.links = [
          [0, 0, 0, 0, 1, 'IMAGE'],
          [0, 0, 0, 0, 1, 'IMAGE'],
        ]
        return workflow
      },
    },
    {
      failure: 'outer widgets',
      setup: ({ workflow, instance }: ReturnType<typeof fixture>) => {
        instance.widgets_values = []
        return workflow
      },
    },
    {
      failure: 'missing outer widgets',
      setup: ({ workflow, instance }: ReturnType<typeof fixture>) => {
        Reflect.deleteProperty(instance, 'widgets_values')
        return workflow
      },
    },
    {
      failure: 'late instance',
      setup: ({ workflow, instance }: ReturnType<typeof fixture>) => {
        workflow.nodes.push({ ...instance, id: 2, widgets_values: [] })
        return workflow
      },
    },
    {
      failure: 'invalid definition',
      setup: ({ workflow }: ReturnType<typeof fixture>) => ({
        ...workflow,
        extra: { groupNodes: { Pair: { nodes: 'invalid' } } },
      }),
    },
  ])('refuses $failure without mutating input', ({ setup }) => {
    const data = fixture()
    const { defs } = data
    const input = setup(data)
    const before = structuredClone(input)
    expect(migrateLegacyGroups(input, defs)).toMatchObject({
      kind: 'refused',
      reason: expect.any(String),
    })
    expect(input).toEqual(before)
  })
})
