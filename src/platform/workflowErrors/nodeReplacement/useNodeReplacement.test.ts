import { NodeSlotType } from '@comfyorg/graph-model/globalEnums'
import {
  graphScopeOf,
  toOwningGraphId,
  toRootGraphId,
} from '@comfyorg/graph-model/graphScopeId'
import type { LGraphEventMap } from '@comfyorg/graph-model/LGraphEventMap'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial, fromAny } from '@total-typescript/shoehorn'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import {
  canTransferReplacementOwnership,
  transferReplacementOwnership,
} from '@/core/graph/nodeShell/nodeShellState'
import { st, t } from '@/i18n'
import { CustomEventTarget } from '@/lib/litegraph/src/infrastructure/CustomEventTarget'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { inputLink, outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useLinkStore } from '@/stores/linkStore'
import { outputKeys, useOutputNameStore } from '@/stores/outputNameStore'
import { usePreviewExposureStore } from '@/stores/previewExposureStore'
import { useWidgetFolderLockStore } from '@/stores/widgetFolderLockStore'
import { useWidgetHeightStore } from '@/stores/widgetHeightStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { createTestLink } from '@/utils/__tests__/litegraphTestUtils'
import { showGraphOnCanvas } from '@/utils/__tests__/viewedRootGraphTestUtils'
import type { UUID } from '@/utils/uuid'

import type { MissingNodeType, NodeReplacement } from './types'

vi.mock(import('@/lib/litegraph/src/litegraph'), { spy: true })
LiteGraph.createNode = vi.fn()
LiteGraph.registered_node_types = {}

vi.mock(import('@/core/graph/nodeShell/nodeShellState'), { spy: true })

vi.mock<unknown>(import('@/scripts/app'), () => ({
  app: { rootGraph: null },
}))

vi.mock(import('@/utils/graphTraversalUtil'), { spy: true })

vi.mock(import('@/i18n'))

import {
  commitNodeReplacement,
  prepareNodeReplacement,
} from '@/core/graph/nodeShell/nodeShellLifecycle'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { app } from '@/scripts/app'
import { collectAllNodes } from '@/utils/graphTraversalUtil'

import { useNodeReplacementStore } from './nodeReplacementStore'
import { useNodeReplacement } from './useNodeReplacement'

beforeEach(() => {
  vi.mocked(canTransferReplacementOwnership).mockReturnValue(true)
  vi.mocked(transferReplacementOwnership).mockImplementation(
    (node, replacement) => {
      replacement.pos = [...node.pos]
      replacement.size = [...node.size]
      return true
    },
  )
  vi.mocked(st).mockImplementation((_key, fallback) => fallback)
  vi.mocked(t).mockImplementation((key: unknown, params?: unknown) =>
    params ? `${String(key)}:${JSON.stringify(params)}` : String(key),
  )
  useWorkflowStore().activeWorkflow = fromPartial({
    pendingWarnings: null,
    changeTracker: {
      beforeChange: vi.fn(),
      afterChange: vi.fn(),
    },
  })
})

function createMockLink(
  id: number,
  originId: number,
  originSlot: number,
  targetId: number,
  targetSlot: number,
) {
  return {
    id,
    origin_id: originId,
    origin_slot: originSlot,
    target_id: targetId,
    target_slot: targetSlot,
    type: 'IMAGE',
    disconnect: vi.fn(),
  }
}

const GRAPH_ID: UUID = 'node-replacement-graph'
const GRAPH_SCOPE = {
  rootGraphId: toRootGraphId(GRAPH_ID),
  owningGraphId: toOwningGraphId(GRAPH_ID),
}

function createMockGraph(
  nodes: LGraphNode[],
  links: ReturnType<typeof createMockLink>[] = [],
): LGraph {
  const linksMap = new Map(links.map((l) => [l.id, l]))
  const linkStore = useLinkStore()
  for (const l of links) {
    const topology = linkStore.registerLink(GRAPH_SCOPE, {
      id: toLinkId(l.id),
      graphId: GRAPH_SCOPE.owningGraphId,
      originNodeId: toNodeId(l.origin_id),
      originSlot: l.origin_slot,
      targetNodeId: toNodeId(l.target_id),
      targetSlot: l.target_slot,
      type: l.type,
    })
    if (!topology) throw new Error('expected registered link')
    Object.defineProperties(l, {
      origin_id: { get: () => topology.originNodeId },
      origin_slot: { get: () => topology.originSlot },
      target_id: { get: () => topology.targetNodeId },
      target_slot: { get: () => topology.targetSlot },
    })
    l.disconnect.mockImplementation(() => {
      linksMap.delete(l.id)
    })
  }
  return fromAny<LGraph, unknown>({
    _nodes: nodes,
    _nodes_by_id: Object.fromEntries(nodes.map((n) => [n.id, n])),
    links: linksMap,
    getLink: (id: number) => linksMap.get(id),
    getNodeById: (id: number | string) =>
      nodes.find((node) => String(node.id) === String(id)),
    removeLink: (id: number) => {
      const topology = [...linkStore.graphTopologies(GRAPH_SCOPE)].find(
        (link) => link.id === id,
      )
      if (topology) linkStore.deleteLink(GRAPH_SCOPE, topology)
      linksMap.delete(id)
    },
    id: GRAPH_ID,
    get rootGraph() {
      return this
    },
    events: new CustomEventTarget<LGraphEventMap>(),
    incrementVersion: vi.fn(),
    updateExecutionOrder: vi.fn(),
    setDirtyCanvas: vi.fn(),
  })
}

function createPlaceholderNode(
  id: number,
  type: string,
  inputs: { name: string; link: number | null }[] = [],
  outputs: { name: string; links: number[] | null }[] = [],
  graph?: LGraph,
): LGraphNode {
  return fromAny<LGraphNode, unknown>({
    id,
    type,
    pos: [100, 200],
    size: [200, 100],
    order: 0,
    mode: 0,
    flags: {},
    has_errors: true,
    properties: {},
    last_serialization: {
      id,
      type,
      pos: [100, 200],
      size: [200, 100],
      flags: {},
      order: 0,
      mode: 0,
      inputs: inputs.map((i) => ({ ...i, type: 'IMAGE' })),
      outputs: outputs.map((o) => ({ ...o, type: 'IMAGE' })),
      widgets_values: [],
    },
    inputs: inputs.map((i) => ({ ...i, type: 'IMAGE' })),
    outputs: outputs.map((o) => ({ ...o, type: 'IMAGE' })),
    graph: graph ?? null,
    serialize: vi.fn(() => ({
      id,
      type,
      pos: [100, 200],
      size: [200, 100],
      flags: {},
      order: 0,
      mode: 0,
      inputs: inputs.map((i) => ({ ...i, type: 'IMAGE' })),
      outputs: outputs.map((o) => ({ ...o, type: 'IMAGE' })),
      widgets_values: [],
    })),
  })
}

function createNewNode(
  inputs: { name: string; link: number | null }[] = [],
  outputs: { name: string; links: number[] | null }[] = [],
  widgets: { name: string; value: unknown }[] = [],
): LGraphNode {
  return fromAny<LGraphNode, unknown>({
    id: 0,
    type: '',
    pos: [0, 0],
    size: [100, 50],
    order: 0,
    mode: 0,
    flags: {},
    has_errors: false,
    properties: {},
    inputs: inputs.map((i) => ({ ...i, type: 'IMAGE' })),
    outputs: outputs.map((o) => ({ ...o, type: 'IMAGE' })),
    widgets: widgets.map((w) => ({ ...w, type: 'combo', options: {} })),
    configure: vi.fn(),
    serialize: vi.fn(),
  })
}

function showRootGraph(graph: LGraph) {
  Object.assign(app, { rootGraph: graph })
  showGraphOnCanvas(graph)
}

function createReplacementGraph(): LGraph {
  const graph = new LGraph()
  showRootGraph(graph)
  return graph
}

function createSlottedNode(
  type: string,
  inputs: string[] = [],
  outputs: string[] = [],
): LGraphNode {
  const node = new LGraphNode(type, type)
  for (const name of inputs) node.addInput(name, 'IMAGE')
  for (const name of outputs) node.addOutput(name, 'IMAGE')
  return node
}

function addSlottedNode(
  graph: LGraph,
  type: string,
  inputs: string[] = [],
  outputs: string[] = [],
): LGraphNode {
  const node = createSlottedNode(type, inputs, outputs)
  graph.add(node)
  return node
}

function markPlaceholder(node: LGraphNode): void {
  node.last_serialization = node.serialize()
  vi.mocked(collectAllNodes).mockReturnValue([node])
}

function graphLinkIds(graph: LGraph) {
  return [...graph.links.keys()].sort((a, b) => a - b)
}

function topologyLinkIds(graph: LGraph) {
  return [...useLinkStore().graphTopologies(graphScopeOf(graph))]
    .map((link) => link.id)
    .sort((a, b) => a - b)
}

function makeMissingNodeType(
  type: string,
  replacement: NodeReplacement,
): MissingNodeType {
  return {
    type,
    isReplaceable: true,
    replacement,
  }
}

function getActiveWorkflowMock() {
  const activeWorkflow = useWorkflowStore().activeWorkflow
  if (!activeWorkflow) throw new Error('Expected an active workflow')
  return activeWorkflow
}

function seedMissingNodeTypes(
  rootGraph: LGraph,
  types: MissingNodeType[],
): void {
  const workflow = getActiveWorkflowMock()
  Object.assign(workflow, {
    graph: rootGraph,
    pendingWarnings: { missingNodeTypes: types },
  })
  Object.assign(useWorkflowStore(), { openWorkflows: [workflow] })
  useMissingNodesErrorStore().setMissingNodeTypes(
    toRootGraphId(rootGraph.id),
    types,
  )
}

function registerStringFixture(type: string, module: string, widget: string) {
  class StringNode extends LGraphNode {
    static override nodeData = new ComfyNodeDefImpl({
      name: type,
      display_name: type,
      description: '',
      category: 'utils',
      python_module: module,
      input: { required: { [widget]: ['STRING', {}] } },
      output: ['STRING'],
      output_is_list: [false],
      output_name: ['STRING'],
      output_node: false,
    })

    constructor() {
      super(type, type)
      this.serialize_widgets = true
      this.addWidget('text', widget, '', () => {})
      this.addOutput('STRING', 'STRING')
    }
  }
  LiteGraph.registered_node_types[type] = StringNode
  onTestFinished(() => {
    delete LiteGraph.registered_node_types[type]
  })
  return StringNode
}

describe('useNodeReplacement', () => {
  it('prepares without changing the live graph and refuses a detached source at commit', () => {
    const graph = createReplacementGraph()
    const source = addSlottedNode(graph, 'Source', [], ['image'])
    const placeholder = addSlottedNode(graph, 'OldNode', ['image'])
    source.connect(0, placeholder, 0)
    markPlaceholder(placeholder)
    const newNode = createSlottedNode('NewNode', ['image'])
    newNode.onAdded = vi.fn()
    const before = graph.serialize()

    const prepared = prepareNodeReplacement(placeholder, newNode)

    assert.exists(prepared)
    expect(prepared.newNode).toBe(newNode)
    expect(graph.serialize()).toEqual(before)
    expect(graph.getNodeById(placeholder.id)).toBe(placeholder)
    expect(transferReplacementOwnership).not.toHaveBeenCalled()
    expect(newNode.onAdded).not.toHaveBeenCalled()

    const competing = prepareNodeReplacement(
      placeholder,
      createSlottedNode('NewNode', ['image']),
    )
    assert.exists(competing)
    competing.newNode.properties.finalValue = 42
    const description = {
      editorOnly: true,
      assignedWidgets: [],
      outputSources: [],
      topologyPlan: { updates: [], removals: [] },
    }
    expect(commitNodeReplacement(competing, description)).toBe(true)
    expect(graph.getNodeById(placeholder.id)?.properties.finalValue).toBe(42)
    const afterReplacement = graph.serialize()
    vi.mocked(transferReplacementOwnership).mockClear()

    expect(commitNodeReplacement(prepared, description)).toBe(false)
    expect(graph.serialize()).toEqual(afterReplacement)
    expect(transferReplacementOwnership).not.toHaveBeenCalled()
    expect(newNode.onAdded).not.toHaveBeenCalled()
  })

  it.for([
    { readOnly: false, type: 'PrimitiveString', widget: 'value' },
    { readOnly: true, type: 'JWString', widget: 'text' },
  ])(
    'preserves the installed node value and link when readOnly is $readOnly',
    ({ readOnly, type, widget }) => {
      useSettingStore().settingValues['Comfy.NodeReplacement.Enabled'] = true
      const SourceNode = registerStringFixture(
        'JWString',
        'custom_nodes.comfyui-various',
        'text',
      )
      const TargetNode = registerStringFixture(
        'PrimitiveString',
        'comfy_extras.nodes_primitive',
        'value',
      )
      const graph = createReplacementGraph()
      const previousCanvas = app.canvas
      Object.assign(app, {
        canvas: { graph, state: { readOnly }, selectedItems: new Set() },
      })
      onTestFinished(() => {
        Object.assign(app, { canvas: previousCanvas })
      })
      const source = new SourceNode()
      const savedWidget = source.widgets?.[0]
      assert.exists(savedWidget)
      savedWidget.value = '  keep me  '
      graph.add(source)
      const consumer = new LGraphNode('Consumer')
      consumer.addInput('text', 'STRING')
      graph.add(consumer)
      const link = source.connect(0, consumer, 0)
      assert.exists(link)
      vi.mocked(LiteGraph.createNode).mockReturnValue(new TargetNode())

      useNodeReplacement().replaceInstalledNodes([source])

      expect(graph.getNodeById(source.id)?.serialize()).toMatchObject({
        type,
        widgets_values_named: { [widget]: '  keep me  ' },
      })
      expect(inputLink(graph, consumer.id, 0)).toBe(link)
    },
  )

  it('preserves shell properties and mapped widgets from the same serialization', () => {
    useSettingStore().settingValues['Comfy.NodeReplacement.Enabled'] = true
    const SourceNode = registerStringFixture(
      'JWString',
      'custom_nodes.comfyui-various',
      'text',
    )
    const TargetNode = registerStringFixture(
      'PrimitiveString',
      'comfy_extras.nodes_primitive',
      'value',
    )
    const graph = createReplacementGraph()
    const previousCanvas = app.canvas
    Object.assign(app, {
      canvas: { graph, state: { readOnly: false }, selectedItems: new Set() },
    })
    onTestFinished(() => {
      Object.assign(app, { canvas: previousCanvas })
    })
    const source = new SourceNode()
    graph.add(source)
    let revision = 0
    source.onSerialize = (serialized) => {
      revision += 1
      serialized.title = `Revision ${revision}`
      serialized.properties = { snapshotTitle: serialized.title }
      serialized.widgets_values_named = { text: serialized.title }
    }
    vi.mocked(LiteGraph.createNode).mockReturnValue(new TargetNode())

    useNodeReplacement().replaceInstalledNodes([source])

    const saved = graph.getNodeById(source.id)?.serialize()
    assert.exists(saved)
    expect(saved.title).toMatch(/^Revision \d+$/)
    expect(saved).toMatchObject({
      properties: { snapshotTitle: saved.title },
      widgets_values_named: { value: saved.title },
    })
  })

  it('replaces two eligible installed nodes and leaves an ineligible node alone', () => {
    useSettingStore().settingValues['Comfy.NodeReplacement.Enabled'] = true
    const SourceNode = registerStringFixture(
      'JWString',
      'custom_nodes.comfyui-various',
      'text',
    )
    const TargetNode = registerStringFixture(
      'PrimitiveString',
      'comfy_extras.nodes_primitive',
      'value',
    )
    const graph = createReplacementGraph()
    const previousCanvas = app.canvas
    Object.assign(app, {
      canvas: { graph, state: { readOnly: false }, selectedItems: new Set() },
    })
    onTestFinished(() => {
      Object.assign(app, { canvas: previousCanvas })
    })
    const first = new SourceNode()
    const second = new SourceNode()
    const other = new LGraphNode('Other')
    graph.add(first)
    graph.add(other)
    graph.add(second)
    vi.mocked(LiteGraph.createNode).mockImplementation(() => new TargetNode())

    useNodeReplacement().replaceInstalledNodes([first, other, second])

    expect(graph.getNodeById(first.id)?.type).toBe('PrimitiveString')
    expect(graph.getNodeById(second.id)?.type).toBe('PrimitiveString')
    expect(graph.getNodeById(other.id)).toBe(other)
  })

  it('keeps the other pack’s missing-node warning when its node type is the same', () => {
    useSettingStore().settingValues['Comfy.NodeReplacement.Enabled'] = true
    const TargetNode = registerStringFixture(
      'PrimitiveString',
      'comfy_extras.nodes_primitive',
      'value',
    )
    const graph = createReplacementGraph()
    const known = new LGraphNode('JWString', 'JWString')
    known.addOutput('STRING', 'STRING')
    known.properties.aux_id = 'jameswalker55/comfyui-various'
    graph.add(known)
    markPlaceholder(known)
    assert.exists(known.last_serialization)
    known.last_serialization.widgets_values = ['known value']
    const other = new LGraphNode('JWString', 'JWString')
    other.addOutput('STRING', 'STRING')
    other.properties.aux_id = 'other-pack'
    graph.add(other)
    markPlaceholder(other)
    assert.exists(other.last_serialization)
    other.last_serialization.widgets_values = ['other value']
    vi.mocked(collectAllNodes).mockReturnValue([other, known])

    const replacement = useNodeReplacementStore().getMissingNodeReplacement(
      known.last_serialization,
    )
    assert.exists(replacement)
    const knownWarning = {
      type: 'JWString',
      nodeId: String(known.id),
      isReplaceable: true,
      replacement,
    }
    const otherWarning = {
      type: 'JWString',
      nodeId: String(other.id),
      cnrId: 'other-pack',
    }
    seedMissingNodeTypes(graph, [otherWarning, knownWarning])
    vi.mocked(LiteGraph.createNode).mockReturnValue(new TargetNode())

    useNodeReplacement().replaceAllGroups([
      { type: 'JWString', nodeTypes: [otherWarning, knownWarning] },
    ])

    expect(graph.getNodeById(known.id)?.serialize()).toMatchObject({
      type: 'PrimitiveString',
      widgets_values_named: { value: 'known value' },
    })
    expect(graph.getNodeById(other.id)).toBe(other)
    expect(getActiveWorkflowMock().pendingWarnings?.missingNodeTypes).toEqual([
      otherWarning,
    ])
    expect(
      useMissingNodesErrorStore().visibleMissingNodesErrorFor(
        toRootGraphId(graph.id),
      )?.nodeTypes,
    ).toEqual([otherWarning])
  })

  describe('replaceNodesInPlace', () => {
    it('should return empty array when no placeholders exist', () => {
      const graph = createMockGraph([])
      showRootGraph(graph)
      vi.mocked(collectAllNodes).mockReturnValue([])

      const { replaceNodesInPlace } = useNodeReplacement()
      const result = replaceNodesInPlace([])

      expect(result).toEqual([])
    })

    it('should use default mapping when no explicit mapping exists', () => {
      const placeholder = createPlaceholderNode(1, 'Load3DAnimation')
      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([placeholder])

      const newNode = createNewNode()
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const { replaceNodesInPlace } = useNodeReplacement()
      const result = replaceNodesInPlace([
        makeMissingNodeType('Load3DAnimation', {
          new_node_id: 'Load3D',
          old_node_id: 'Load3DAnimation',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      expect(result).toEqual(['Load3DAnimation'])
      expect(newNode.configure).not.toHaveBeenCalled()
      expect(newNode.id).toBe(1)
      expect(newNode.has_errors).toBe(false)
    })

    it('preserves saved customizations alongside replacement defaults', () => {
      const placeholder = createPlaceholderNode(1, 'OldNode')
      assert.exists(placeholder.last_serialization)
      placeholder.last_serialization.properties = {
        precision: 'fp16',
        'Node name for S&R': 'OldNode',
      }
      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)
      vi.mocked(collectAllNodes).mockReturnValue([placeholder])
      const newNode = createNewNode()
      newNode.type = 'Replacement'
      newNode.properties = {
        precision: 'fp32',
        device: 'auto',
        'Node name for S&R': 'Replacement',
      }
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const result = useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldNode', {
          old_node_id: 'OldNode',
          new_node_id: 'Replacement',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      expect(result).toEqual(['OldNode'])
      expect(newNode.properties).toEqual({
        precision: 'fp16',
        device: 'auto',
        'Node name for S&R': 'Replacement',
      })
    })

    it('preserves live components instead of stale cached overrides during replacement', () => {
      const graph = createReplacementGraph()
      const placeholder = addSlottedNode(graph, 'MissingNode')
      placeholder.configure({
        ...placeholder.serialize(),
        properties: {
          widget_folder_locks: { model: ['old'] },
          widgetHeights: { notes: 101, keep: 137 },
        },
      })
      markPlaceholder(placeholder)
      const modelId = widgetId(graph.id, placeholder.id, 'model')
      const notesId = widgetId(graph.id, placeholder.id, 'notes')
      useWidgetFolderLockStore().set(modelId, { directory: ['live'] })
      useWidgetHeightStore().set(notesId, undefined)
      const newNode = createSlottedNode('Replacement')
      newNode.addWidget('combo', 'model', 'live/a.safetensors', () => {}, {
        values: ['live/a.safetensors'],
      })
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const result = useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('MissingNode', {
          old_node_id: 'MissingNode',
          new_node_id: 'Replacement',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      expect(result).toEqual(['MissingNode'])
      expect(graph.nodes).toContain(newNode)
      expect(useWidgetFolderLockStore().get(modelId)).toEqual({
        directory: ['live'],
      })
      expect(useWidgetHeightStore().get(notesId)).toBeUndefined()
      expect(newNode.serialize().properties).toEqual({
        widget_folder_locks: { model: ['live'] },
        widgetHeights: { keep: 137 },
      })
    })

    it('clears stale node-owned records before binding the replacement', () => {
      const placeholder = createPlaceholderNode(1, 'MissingNode')
      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)
      vi.mocked(collectAllNodes).mockReturnValue([placeholder])
      vi.mocked(LiteGraph.createNode).mockReturnValue(createNewNode())
      const id = widgetId(GRAPH_ID, toNodeId(1), 'stale')
      useWidgetValueStore().registerWidget(id, {
        type: 'number',
        value: 1,
        options: {},
      })
      usePreviewExposureStore().addExposure(GRAPH_ID, '1', {
        sourceNodeId: '2',
        sourcePreviewName: 'preview',
      })

      useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('MissingNode', {
          new_node_id: 'Replacement',
          old_node_id: 'MissingNode',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      expect(useWidgetValueStore().getWidget(id)).toBeUndefined()
      expect(usePreviewExposureStore().getExposures(GRAPH_ID, '1')).toEqual([])
    })

    it('should transfer input connections using input_mapping', () => {
      const graph = createReplacementGraph()
      const source = addSlottedNode(graph, 'Source', [], ['IMAGE'])
      const placeholder = addSlottedNode(graph, 'T2IAdapterLoader', [
        'unmapped',
        't2i_adapter_name',
      ])
      const link = createTestLink(graph, source, 0, placeholder, 1)
      markPlaceholder(placeholder)
      const newNode = createSlottedNode('ControlNetLoader', [
        'control_net_name',
      ])
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const { replaceNodesInPlace } = useNodeReplacement()
      const result = replaceNodesInPlace([
        makeMissingNodeType('T2IAdapterLoader', {
          new_node_id: 'ControlNetLoader',
          old_node_id: 'T2IAdapterLoader',
          old_widget_ids: null,
          input_mapping: [
            { new_id: 'control_net_name', old_id: 't2i_adapter_name' },
          ],
          output_mapping: null,
        }),
      ])

      expect(result).toEqual(['T2IAdapterLoader'])
      expect(link.target_id).toBe(placeholder.id)
      expect(link.target_slot).toBe(0)
      expect(graph.getNodeById(placeholder.id)).toBe(newNode)
      expect(inputLink(graph, newNode.id, 0)).toBe(link)
    })

    it('should transfer output connections and output names using output_mapping, dropping the names of unmapped outputs', () => {
      const graph = createReplacementGraph()
      const placeholder = addSlottedNode(
        graph,
        'ResizeImagesByLongerEdge',
        [],
        ['unmapped', 'IMAGE', 'unconnected'],
      )
      const target = addSlottedNode(graph, 'Target', ['image'])
      const link = createTestLink(graph, placeholder, 1, target, 0)
      markPlaceholder(placeholder)
      const [unmappedKey, imageKey, unconnectedKey] = outputKeys(
        graph,
        placeholder,
      )
      useOutputNameStore().set(unmappedKey, [{ name: 'lost', label: 'lost' }])
      useOutputNameStore().set(imageKey, [
        { name: 'picture', label: 'picture' },
      ])
      useOutputNameStore().set(unconnectedKey, [
        { name: 'saved', label: 'saved' },
      ])
      const newNode = createSlottedNode(
        'ImageScaleToMaxDimension',
        ['image'],
        ['IMAGE', 'unconnected'],
      )
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const { replaceNodesInPlace } = useNodeReplacement()
      replaceNodesInPlace([
        makeMissingNodeType('ResizeImagesByLongerEdge', {
          new_node_id: 'ImageScaleToMaxDimension',
          old_node_id: 'ResizeImagesByLongerEdge',
          old_widget_ids: ['longer_edge'],
          input_mapping: [
            { new_id: 'image', old_id: 'images' },
            { new_id: 'largest_size', old_id: 'longer_edge' },
            { new_id: 'upscale_method', set_value: 'lanczos' },
          ],
          output_mapping: [
            { new_idx: 0, old_idx: 1 },
            { new_idx: 1, old_idx: 2 },
          ],
        }),
      ])

      expect(link.origin_id).toBe(placeholder.id)
      expect(link.origin_slot).toBe(0)
      expect(graph.getNodeById(placeholder.id)).toBe(newNode)
      expect(outputLinks(graph, newNode.id, 0)).toEqual([link])
      expect(newNode.serialize().properties?.outputNames).toEqual({
        [newNode.outputs[0].name]: [{ name: 'picture', label: 'picture' }],
        [newNode.outputs[1].name]: [{ name: 'saved', label: 'saved' }],
      })
    })

    it('removes unmapped links without removing mapped links', () => {
      const graph = createReplacementGraph()
      const placeholder = addSlottedNode(
        graph,
        'OldNode',
        [],
        ['kept', 'removed'],
      )
      const keptTarget = addSlottedNode(graph, 'KeptTarget', ['in'])
      const removedTarget = addSlottedNode(graph, 'RemovedTarget', ['in'])
      const mapped = createTestLink(graph, placeholder, 0, keptTarget, 0)
      createTestLink(graph, placeholder, 1, removedTarget, 0)
      markPlaceholder(placeholder)
      vi.mocked(LiteGraph.createNode).mockReturnValue(
        createSlottedNode('NewNode', [], ['kept']),
      )

      useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldNode', {
          new_node_id: 'NewNode',
          old_node_id: 'OldNode',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: [{ new_idx: 0, old_idx: 0 }],
        }),
      ])

      expect(graphLinkIds(graph)).toEqual([mapped.id])
      expect(topologyLinkIds(graph)).toEqual([mapped.id])
    })

    it('preserves output links when only input mappings are provided', () => {
      const graph = createReplacementGraph()
      const source = addSlottedNode(graph, 'Source', [], ['out'])
      const placeholder = addSlottedNode(graph, 'OldNode', ['in'], ['out'])
      const target = addSlottedNode(graph, 'Target', ['in'])
      const incoming = createTestLink(graph, source, 0, placeholder, 0)
      const outgoing = createTestLink(graph, placeholder, 0, target, 0)
      markPlaceholder(placeholder)
      vi.mocked(LiteGraph.createNode).mockReturnValue(
        createSlottedNode('NewNode', ['in'], ['out']),
      )

      useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldNode', {
          new_node_id: 'NewNode',
          old_node_id: 'OldNode',
          old_widget_ids: null,
          input_mapping: [{ old_id: 'in', new_id: 'in' }],
          output_mapping: null,
        }),
      ])

      expect(graphLinkIds(graph)).toEqual([incoming.id, outgoing.id])
      expect(topologyLinkIds(graph)).toEqual([incoming.id, outgoing.id])
    })

    it('preserves input links when only output mappings are provided', () => {
      const graph = createReplacementGraph()
      const source = addSlottedNode(graph, 'Source', [], ['out'])
      const placeholder = addSlottedNode(graph, 'OldNode', ['in'], ['out'])
      const target = addSlottedNode(graph, 'Target', ['in'])
      const incoming = createTestLink(graph, source, 0, placeholder, 0)
      const outgoing = createTestLink(graph, placeholder, 0, target, 0)
      markPlaceholder(placeholder)
      vi.mocked(LiteGraph.createNode).mockReturnValue(
        createSlottedNode('NewNode', ['in'], ['out']),
      )

      useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldNode', {
          new_node_id: 'NewNode',
          old_node_id: 'OldNode',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: [{ old_idx: 0, new_idx: 0 }],
        }),
      ])

      expect(graphLinkIds(graph)).toEqual([incoming.id, outgoing.id])
      expect(topologyLinkIds(graph)).toEqual([incoming.id, outgoing.id])
    })

    it('bails out when an untouched side cannot preserve a link', () => {
      const graph = createReplacementGraph()
      const placeholder = addSlottedNode(graph, 'OldNode', ['in'], ['out'])
      const target = addSlottedNode(graph, 'Target', ['in'])
      const outgoing = createTestLink(graph, placeholder, 0, target, 0)
      markPlaceholder(placeholder)
      vi.mocked(LiteGraph.createNode).mockReturnValue(
        createSlottedNode('NewNode', ['in']),
      )

      const result = useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldNode', {
          new_node_id: 'NewNode',
          old_node_id: 'OldNode',
          old_widget_ids: null,
          input_mapping: [{ old_id: 'in', new_id: 'in' }],
          output_mapping: null,
        }),
      ])

      expect(result).toEqual([])
      expect(graph._nodes[0]).toBe(placeholder)
      expect(graphLinkIds(graph)).toEqual([outgoing.id])
      expect(outputLinks(graph, placeholder.id, 0)).toEqual([outgoing])
    })

    it('runs canonical disconnect lifecycle after committing removals', () => {
      const graph = createReplacementGraph()
      const placeholder = addSlottedNode(graph, 'OldNode', [], ['removed'])
      const peer = addSlottedNode(graph, 'Peer', ['in'])
      const link = createTestLink(graph, placeholder, 0, peer, 0)
      markPlaceholder(placeholder)
      placeholder.onConnectionsChange = vi.fn()
      peer.onConnectionsChange = vi.fn()
      vi.mocked(LiteGraph.createNode).mockReturnValue(
        createSlottedNode('NewNode'),
      )

      useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldNode', {
          new_node_id: 'NewNode',
          old_node_id: 'OldNode',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: [],
        }),
      ])

      expect(graphLinkIds(graph)).toEqual([])
      expect(topologyLinkIds(graph)).toEqual([])
      expect(peer.onConnectionsChange).toHaveBeenCalledWith(
        NodeSlotType.INPUT,
        0,
        false,
        link,
        peer.inputs[0],
      )
      expect(placeholder.onConnectionsChange).toHaveBeenCalledWith(
        NodeSlotType.OUTPUT,
        0,
        false,
        link,
        placeholder.outputs[0],
      )
    })

    it('invalidates graph version caches when the replaced node has no links', () => {
      const graph = createReplacementGraph()
      const placeholder = addSlottedNode(graph, 'OldNode', [], [])
      markPlaceholder(placeholder)
      const versionBefore = graph._version
      vi.mocked(LiteGraph.createNode).mockReturnValue(
        createSlottedNode('NewNode'),
      )

      useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldNode', {
          new_node_id: 'NewNode',
          old_node_id: 'OldNode',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      expect(graph._nodes.map((node) => node.type)).toEqual(['NewNode'])
      expect(graph._version).toBeGreaterThan(versionBefore)
    })

    it('runs the replacement onAdded hook once it belongs to the graph', () => {
      const graph = createReplacementGraph()
      const placeholder = addSlottedNode(graph, 'OldNode', [], [])
      markPlaceholder(placeholder)
      const replacement = createSlottedNode('NewNode')
      const graphsSeenOnAdd: unknown[] = []
      replacement.onAdded = (addedTo) => {
        graphsSeenOnAdd.push(addedTo, replacement.graph)
      }
      vi.mocked(LiteGraph.createNode).mockReturnValue(replacement)

      useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldNode', {
          new_node_id: 'NewNode',
          old_node_id: 'OldNode',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      expect(graphsSeenOnAdd).toEqual([graph, graph])
    })

    it('bails out before lifecycle when endpoint validation rejects', () => {
      const link = createMockLink(21, 1, 0, 6, 0)
      const placeholder = createPlaceholderNode(
        1,
        'OldNode',
        [],
        [{ name: 'removed', links: [21] }],
      )
      placeholder.onRemoved = vi.fn()
      const graph = createMockGraph([placeholder], [link])
      placeholder.graph = graph
      showRootGraph(graph)
      vi.mocked(collectAllNodes).mockReturnValue([placeholder])
      const newNode = createNewNode([], [], [{ name: 'value', value: 0 }])
      const callback = vi.fn()
      newNode.widgets![0].callback = callback
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)
      vi.spyOn(useLinkStore(), 'validateEndpointUpdates').mockReturnValue({
        code: 'duplicate-target',
        message: 'forced',
      })

      const result = useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldNode', {
          new_node_id: 'NewNode',
          old_node_id: 'OldNode',
          old_widget_ids: null,
          input_mapping: [{ new_id: 'value', set_value: 1 }],
          output_mapping: [],
        }),
      ])

      expect(result).toEqual([])
      expect(graph._nodes[0]).toBe(placeholder)
      expect(graph.links.has(toLinkId(21))).toBe(true)
      expect(placeholder.onRemoved).not.toHaveBeenCalled()
      expect(callback).not.toHaveBeenCalled()
    })

    it('keeps a committed replacement when removal notification fails', () => {
      const link = createMockLink(21, 1, 0, 6, 0)
      const placeholder = createPlaceholderNode(
        1,
        'OldNode',
        [],
        [{ name: 'removed', links: [21] }],
      )
      placeholder.onRemoved = vi.fn(() => {
        throw new Error('removal failed')
      })
      const graph = createMockGraph([placeholder], [link])
      placeholder.graph = graph
      showRootGraph(graph)
      vi.mocked(collectAllNodes).mockReturnValue([placeholder])
      const newNode = createNewNode([], [{ name: 'removed', links: null }])
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)
      const staleWidgetId = widgetId(GRAPH_ID, toNodeId(1), 'stale')
      useWidgetValueStore().registerWidget(staleWidgetId, {
        type: 'number',
        value: 1,
        options: {},
      })

      const result = useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldNode', {
          new_node_id: 'NewNode',
          old_node_id: 'OldNode',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      expect(result).toEqual(['OldNode'])
      expect(graph._nodes[0]).toBe(newNode)
      expect(graph.links.has(toLinkId(21))).toBe(true)
      expect(useWidgetValueStore().getWidget(staleWidgetId)).toBeUndefined()
    })

    it('should apply set_value to widget', () => {
      const placeholder = createPlaceholderNode(1, 'ImageScaleBy')
      placeholder.onRemoved = vi.fn()
      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([placeholder])

      const newNode = createNewNode(
        [{ name: 'input', link: null }],
        [],
        [
          { name: 'resize_type', value: '' },
          { name: 'scale_method', value: '' },
        ],
      )
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const { replaceNodesInPlace } = useNodeReplacement()
      replaceNodesInPlace([
        makeMissingNodeType('ImageScaleBy', {
          new_node_id: 'ResizeImageMaskNode',
          old_node_id: 'ImageScaleBy',
          old_widget_ids: ['upscale_method', 'scale_by'],
          input_mapping: [
            { new_id: 'input', old_id: 'image' },
            { new_id: 'resize_type', set_value: 'scale by multiplier' },
            { new_id: 'resize_type.multiplier', old_id: 'scale_by' },
            { new_id: 'scale_method', old_id: 'upscale_method' },
          ],
          output_mapping: null,
        }),
      ])

      // set_value should be applied to the widget
      expect(newNode.widgets![0].value).toBe('scale by multiplier')
      expect(
        placeholder.onRemoved,
        'call onRemoved on old node',
      ).toHaveBeenCalledTimes(1)
    })

    it('assigns a dynamic child value mapped before the value that creates it', () => {
      const placeholder = createPlaceholderNode(1, 'OldScaler')
      placeholder.last_serialization!.widgets_values = [1.5, 'multiplier']
      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)
      vi.mocked(collectAllNodes).mockReturnValue([placeholder])

      const newNode = createNewNode(
        [],
        [],
        [{ name: 'resize_type', value: '' }],
      )
      const resizeType = newNode.widgets![0]
      let resizeTypeValue: unknown = ''
      Object.defineProperty(resizeType, 'value', {
        get: () => resizeTypeValue,
        set(value) {
          resizeTypeValue = value
          newNode.widgets!.splice(1, Infinity, {
            ...resizeType,
            name: 'resize_type.multiplier',
            value: 1,
          })
        },
      })
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldScaler', {
          new_node_id: 'NewScaler',
          old_node_id: 'OldScaler',
          old_widget_ids: ['scale_by', 'mode'],
          input_mapping: [
            { new_id: 'resize_type.multiplier', old_id: 'scale_by' },
            { new_id: 'resize_type', old_id: 'mode' },
          ],
          output_mapping: null,
        }),
      ])

      expect(
        graph.getNodeById(toNodeId(1))!.widgets!.map((widget) => widget.value),
      ).toEqual(['multiplier', 1.5])
    })

    it('carries a widget value from an installed deprecated node, which has no last_serialization', () => {
      const installedNode = createPlaceholderNode(1, 'OldScaler')
      installedNode.last_serialization = fromAny<
        LGraphNode['last_serialization'],
        unknown
      >(undefined)
      vi.mocked(installedNode.serialize).mockReturnValue({
        ...installedNode.serialize(),
        widgets_values: [1.5],
      })
      const graph = createMockGraph([installedNode])
      installedNode.graph = graph
      showRootGraph(graph)
      vi.mocked(collectAllNodes).mockReturnValue([installedNode])

      const newNode = createNewNode([], [], [{ name: 'scale', value: 1 }])
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldScaler', {
          new_node_id: 'NewScaler',
          old_node_id: 'OldScaler',
          old_widget_ids: ['scale_by'],
          input_mapping: [{ new_id: 'scale', old_id: 'scale_by' }],
          output_mapping: null,
        }),
      ])

      expect(graph._nodes[0].widgets?.map((widget) => widget.value)).toEqual([
        1.5,
      ])
    })

    it('restores and notifies the value widgets of a swap, not its buttons', () => {
      const placeholder = createPlaceholderNode(1, 'OldGradient')
      placeholder.last_serialization!.widgets_values = [1.5, 'stale']
      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)
      vi.mocked(collectAllNodes).mockReturnValue([placeholder])
      const newNode = createNewNode(
        [],
        [],
        [
          { name: 'scale', value: 1 },
          { name: '+', value: undefined },
        ],
      )
      const [scale, button] = newNode.widgets!
      scale.callback = vi.fn()
      button.type = 'button'
      button.callback = vi.fn()
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldGradient', {
          new_node_id: 'NewGradient',
          old_node_id: 'OldGradient',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      expect([scale.value, button.value]).toEqual([1.5, undefined])
      expect(scale.callback).toHaveBeenCalledWith(1.5)
      expect(button.callback).not.toHaveBeenCalled()
    })

    it('lets the later mapping win when two mappings target one widget', () => {
      const placeholder = createPlaceholderNode(1, 'OldScaler')
      placeholder.last_serialization!.widgets_values = ['saved']
      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)
      vi.mocked(collectAllNodes).mockReturnValue([placeholder])

      const newNode = createNewNode([], [], [{ name: 'mode', value: '' }])
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldScaler', {
          new_node_id: 'NewScaler',
          old_node_id: 'OldScaler',
          old_widget_ids: ['mode'],
          input_mapping: [
            { new_id: 'mode', old_id: 'mode' },
            { new_id: 'mode', set_value: 'forced' },
          ],
          output_mapping: null,
        }),
      ])

      expect(graph.getNodeById(toNodeId(1))!.widgets![0].value).toBe('forced')
    })

    it('keeps a restored value that an earlier widget callback resets', () => {
      const placeholder = createPlaceholderNode(1, 'OldSampler')
      placeholder.last_serialization!.widgets_values = ['portrait', 7]
      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)
      vi.mocked(collectAllNodes).mockReturnValue([placeholder])

      const newNode = createNewNode(
        [],
        [],
        [
          { name: 'preset', value: '' },
          { name: 'steps', value: 0 },
        ],
      )
      newNode.widgets![0].callback = () => {
        newNode.widgets![1].value = 20
      }
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldSampler', {
          new_node_id: 'NewSampler',
          old_node_id: 'OldSampler',
          old_widget_ids: ['preset', 'steps'],
          input_mapping: [
            { new_id: 'preset', old_id: 'preset' },
            { new_id: 'steps', old_id: 'steps' },
          ],
          output_mapping: null,
        }),
      ])

      expect(
        graph.getNodeById(toNodeId(1))!.widgets!.map((widget) => widget.value),
      ).toEqual(['portrait', 7])
    })

    it('replaces a node reached through two instances of one subgraph once', () => {
      const placeholder = createPlaceholderNode(1, 'OldType')
      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)
      vi.mocked(collectAllNodes).mockReturnValue([placeholder, placeholder])
      vi.mocked(LiteGraph.createNode).mockReturnValue(createNewNode())

      const result = useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldType', {
          new_node_id: 'NewType',
          old_node_id: 'OldType',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      expect(result).toEqual(['OldType'])
      expect(useToast().error).not.toHaveBeenCalled()
    })

    it('should transfer widget values using old_widget_ids', () => {
      const placeholder = createPlaceholderNode(1, 'ResizeImagesByLongerEdge')
      // Set widget values in serialized data
      placeholder.last_serialization!.widgets_values = [512]

      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([placeholder])

      const newNode = createNewNode(
        [
          { name: 'image', link: null },
          { name: 'largest_size', link: null },
        ],
        [{ name: 'IMAGE', links: null }],
        [
          { name: 'largest_size', value: 0 },
          { name: 'face_point_size', value: 1 },
        ],
      )
      const setNodeId = vi.fn()
      Object.assign(newNode.widgets![1], { setNodeId })
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const { replaceNodesInPlace } = useNodeReplacement()
      replaceNodesInPlace([
        makeMissingNodeType('ResizeImagesByLongerEdge', {
          new_node_id: 'ImageScaleToMaxDimension',
          old_node_id: 'ResizeImagesByLongerEdge',
          old_widget_ids: ['longer_edge'],
          input_mapping: [
            { new_id: 'image', old_id: 'images' },
            { new_id: 'largest_size', old_id: 'longer_edge' },
            { new_id: 'upscale_method', set_value: 'lanczos' },
          ],
          output_mapping: [{ new_idx: 0, old_idx: 0 }],
        }),
      ])

      expect(newNode.widgets![0].value).toBe(512)
      expect(setNodeId).toHaveBeenCalledWith(1)
    })

    it('should skip replacement when new node type is not registered', () => {
      const placeholder = createPlaceholderNode(1, 'UnknownNode')
      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([placeholder])
      vi.mocked(LiteGraph.createNode).mockReturnValue(null)

      const { replaceNodesInPlace } = useNodeReplacement()
      const result = replaceNodesInPlace([
        makeMissingNodeType('UnknownNode', {
          new_node_id: 'NonExistentNode',
          old_node_id: 'UnknownNode',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      expect(result).toEqual([])
    })

    it.for([
      ['preflight', false, true],
      ['transfer', true, false],
    ] as const)(
      'reports an ownership %s refusal',
      ([_stage, canTransfer, didTransfer]) => {
        const placeholder = createPlaceholderNode(1, 'OldNode')
        placeholder.onRemoved = vi.fn()
        const graph = createMockGraph([placeholder])
        placeholder.graph = graph
        showRootGraph(graph)
        vi.mocked(collectAllNodes).mockReturnValue([placeholder])
        vi.mocked(LiteGraph.createNode).mockReturnValue(createNewNode())
        vi.mocked(canTransferReplacementOwnership).mockReturnValue(canTransfer)
        vi.mocked(transferReplacementOwnership).mockReturnValue(didTransfer)

        const result = useNodeReplacement().replaceNodesInPlace([
          makeMissingNodeType('OldNode', {
            new_node_id: 'NewNode',
            old_node_id: 'OldNode',
            old_widget_ids: null,
            input_mapping: null,
            output_mapping: null,
          }),
        ])

        expect(result).toEqual([])
        expect(graph._nodes[0]).toBe(placeholder)
        expect(placeholder.onRemoved).not.toHaveBeenCalled()
        expect(useToast().error).toHaveBeenCalled()
      },
    )

    it('should replace multiple different node types at once', () => {
      const placeholder1 = createPlaceholderNode(1, 'Load3DAnimation')
      const placeholder2 = createPlaceholderNode(
        2,
        'ConditioningAverage',
        [],
        [],
      )

      const graph = createMockGraph([placeholder1, placeholder2])
      placeholder1.graph = graph
      placeholder2.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([placeholder1, placeholder2])

      const newNode1 = createNewNode()
      const newNode2 = createNewNode()
      vi.mocked(LiteGraph.createNode)
        .mockReturnValueOnce(newNode1)
        .mockReturnValueOnce(newNode2)

      const { replaceNodesInPlace } = useNodeReplacement()
      const result = replaceNodesInPlace([
        makeMissingNodeType('Load3DAnimation', {
          new_node_id: 'Load3D',
          old_node_id: 'Load3DAnimation',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
        makeMissingNodeType('ConditioningAverage&', {
          new_node_id: 'ConditioningAverage',
          old_node_id: 'ConditioningAverage&',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      expect(result).toHaveLength(2)
      expect(result).toContain('Load3DAnimation')
      expect(result).toContain('ConditioningAverage&')
    })

    it('should copy position and identity for mapped replacements', () => {
      const link = createMockLink(10, 5, 0, 1, 0)
      const placeholder = createPlaceholderNode(
        42,
        'T2IAdapterLoader',
        [{ name: 't2i_adapter_name', link: 10 }],
        [],
      )
      placeholder.pos = [300, 400]
      placeholder.size = [250, 150]
      placeholder.onRemoved = vi.fn()

      const graph = createMockGraph([placeholder], [link])
      placeholder.graph = graph
      placeholder.order = 6
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([placeholder])

      const newNode = createNewNode(
        [{ name: 'control_net_name', link: null }],
        [],
      )
      const replacementGeometryBeforeTransfer: Array<{
        pos: LGraphNode['pos']
        size: LGraphNode['size']
      }> = []
      vi.mocked(transferReplacementOwnership).mockImplementationOnce(
        (node, replacement) => {
          replacementGeometryBeforeTransfer.push({
            pos: [...replacement.pos],
            size: [...replacement.size],
          })
          replacement.pos = [...node.pos]
          replacement.size = [...node.size]
          return true
        },
      )
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const { replaceNodesInPlace } = useNodeReplacement()
      replaceNodesInPlace([
        makeMissingNodeType('T2IAdapterLoader', {
          new_node_id: 'ControlNetLoader',
          old_node_id: 'T2IAdapterLoader',
          old_widget_ids: null,
          input_mapping: [
            { new_id: 'control_net_name', old_id: 't2i_adapter_name' },
          ],
          output_mapping: null,
        }),
      ])

      expect(newNode.id).toBe(42)
      expect(replacementGeometryBeforeTransfer).toEqual([
        { pos: [0, 0], size: [100, 50] },
      ])
      expect(newNode.pos).toEqual([300, 400])
      expect(newNode.size).toEqual([250, 150])
      expect(newNode.order).toBe(6)
      expect(placeholder.order).toBe(6)
      expect(graph._nodes[0]).toBe(newNode)
      expect(placeholder.onRemoved).toHaveBeenCalledOnce()
    })

    it('should transfer all widget values for ImageScaleBy with real workflow data', () => {
      const placeholder = createPlaceholderNode(
        12,
        'ImageScaleBy',
        [{ name: 'image', link: 2 }],
        [{ name: 'IMAGE', links: [3, 4] }],
      )
      // Real workflow data: widgets_values: ["lanczos", 2.0]
      placeholder.last_serialization!.widgets_values = ['lanczos', 2.0]

      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([placeholder])

      const newNode = createNewNode(
        [{ name: 'input', link: null }],
        [],
        [
          { name: 'resize_type', value: '' },
          { name: 'scale_method', value: '' },
        ],
      )
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const { replaceNodesInPlace } = useNodeReplacement()
      replaceNodesInPlace([
        makeMissingNodeType('ImageScaleBy', {
          new_node_id: 'ResizeImageMaskNode',
          old_node_id: 'ImageScaleBy',
          old_widget_ids: ['upscale_method', 'scale_by'],
          input_mapping: [
            { new_id: 'input', old_id: 'image' },
            { new_id: 'resize_type', set_value: 'scale by multiplier' },
            { new_id: 'resize_type.multiplier', old_id: 'scale_by' },
            { new_id: 'scale_method', old_id: 'upscale_method' },
          ],
          output_mapping: null,
        }),
      ])

      // set_value should be applied
      expect(newNode.widgets![0].value).toBe('scale by multiplier')
      // upscale_method (idx 0, value "lanczos") → scale_method widget
      expect(newNode.widgets![1].value).toBe('lanczos')
    })

    it('should transfer widget value for ResizeImagesByLongerEdge with real workflow data', () => {
      const link = createMockLink(1, 5, 0, 8, 0)
      const placeholder = createPlaceholderNode(
        8,
        'ResizeImagesByLongerEdge',
        [{ name: 'images', link: 1 }],
        [{ name: 'IMAGE', links: [2] }],
      )
      // Real workflow data: widgets_values: [1024]
      placeholder.last_serialization!.widgets_values = [1024]

      const graph = createMockGraph([placeholder], [link])
      placeholder.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([placeholder])

      const newNode = createNewNode(
        [
          { name: 'image', link: null },
          { name: 'largest_size', link: null },
        ],
        [{ name: 'IMAGE', links: null }],
        [
          { name: 'largest_size', value: 0 },
          { name: 'upscale_method', value: '' },
        ],
      )
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const { replaceNodesInPlace } = useNodeReplacement()
      replaceNodesInPlace([
        makeMissingNodeType('ResizeImagesByLongerEdge', {
          new_node_id: 'ImageScaleToMaxDimension',
          old_node_id: 'ResizeImagesByLongerEdge',
          old_widget_ids: ['longer_edge'],
          input_mapping: [
            { new_id: 'image', old_id: 'images' },
            { new_id: 'largest_size', old_id: 'longer_edge' },
            { new_id: 'upscale_method', set_value: 'lanczos' },
          ],
          output_mapping: [{ new_idx: 0, old_idx: 0 }],
        }),
      ])

      // longer_edge (idx 0, value 1024) → largest_size widget
      expect(newNode.widgets![0].value).toBe(1024)
      // set_value "lanczos" → upscale_method widget
      expect(newNode.widgets![1].value).toBe('lanczos')
    })

    it('should transfer ConditioningAverage widget value with real workflow data', () => {
      const link = createMockLink(4, 7, 0, 13, 0)
      const outLink = createMockLink(6, 13, 0, 20, 0)
      // sanitizeNodeName doesn't strip spaces, so placeholder keeps trailing space
      const placeholder = createPlaceholderNode(
        13,
        'ConditioningAverage ',
        [
          { name: 'conditioning_to', link: 4 },
          { name: 'conditioning_from', link: null },
        ],
        [{ name: 'CONDITIONING', links: [6] }],
      )
      placeholder.last_serialization!.widgets_values = [0.75]

      const graph = createMockGraph([placeholder], [link, outLink])
      placeholder.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([placeholder])

      const newNode = createNewNode(
        [
          { name: 'conditioning_to', link: null },
          { name: 'conditioning_from', link: null },
        ],
        [{ name: 'CONDITIONING', links: null }],
        [{ name: 'conditioning_average', value: 0 }],
      )
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const { replaceNodesInPlace } = useNodeReplacement()
      replaceNodesInPlace([
        makeMissingNodeType('ConditioningAverage ', {
          new_node_id: 'ConditioningAverage',
          old_node_id: 'ConditioningAverage ',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      // Default mapping transfers connections and widget values by name
      expect(newNode.id).toBe(13)
      expect(link.target_id).toBe(toNodeId(13))
      expect(link.target_slot).toBe(0)
      expect(outLink.origin_id).toBe(toNodeId(13))
      expect(outLink.origin_slot).toBe(0)
      expect(newNode.widgets![0].value).toBe(0.75)
    })

    it('moves input links onto dotted dynamic input names', () => {
      const firstLink = createMockLink(30, 5, 0, 1, 0)
      const secondLink = createMockLink(31, 6, 0, 1, 1)
      const placeholder = createPlaceholderNode(1, 'ImageBatch', [
        { name: 'image1', link: 30 },
        { name: 'image2', link: 31 },
      ])
      const graph = createMockGraph([placeholder], [firstLink, secondLink])
      placeholder.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([placeholder])

      const newNode = createNewNode([
        { name: 'images.image1', link: null },
        { name: 'images.image0', link: null },
      ])
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const result = useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('ImageBatch', {
          new_node_id: 'BatchImagesNode',
          old_node_id: 'ImageBatch',
          old_widget_ids: null,
          input_mapping: [
            { new_id: 'images.image0', old_id: 'image1' },
            { new_id: 'images.image1', old_id: 'image2' },
          ],
          output_mapping: null,
        }),
      ])

      expect(result).toEqual(['ImageBatch'])
      expect(graph.links.has(toLinkId(30))).toBe(true)
      expect(graph.links.has(toLinkId(31))).toBe(true)
      expect(firstLink.target_slot).toBe(1)
      expect(secondLink.target_slot).toBe(0)
    })
  })

  describe('placeholder detection predicate', () => {
    /**
     * replaceNodesInPlace calls collectAllNodes with a predicate.
     * These tests capture the predicate by inspecting the mock call
     * and verify it matches only nodes whose serialized type is in
     * the targetTypes set — regardless of has_errors or registered_node_types.
     */

    function capturedPredicate(): (n: LGraphNode) => boolean {
      const calls = vi.mocked(collectAllNodes).mock.calls
      expect(calls.length).toBeGreaterThan(0)
      return calls[calls.length - 1][1] as (n: LGraphNode) => boolean
    }

    it('should detect placeholder when type is in targetTypes even if has_errors is false', () => {
      const placeholder = createPlaceholderNode(1, 'OldNode')
      placeholder.has_errors = false
      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([])

      const { replaceNodesInPlace } = useNodeReplacement()
      replaceNodesInPlace([
        makeMissingNodeType('OldNode', {
          new_node_id: 'NewNode',
          old_node_id: 'OldNode',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      const predicate = capturedPredicate()
      expect(predicate(placeholder)).toBe(true)
    })

    it('should detect placeholder when type is in targetTypes even if type is registered', () => {
      // Simulate the pack being reinstalled — type is now registered
      ;(LiteGraph.registered_node_types as Record<string, unknown>)['OldNode'] =
        {}

      const placeholder = createPlaceholderNode(1, 'OldNode')
      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([])

      const { replaceNodesInPlace } = useNodeReplacement()
      replaceNodesInPlace([
        makeMissingNodeType('OldNode', {
          new_node_id: 'NewNode',
          old_node_id: 'OldNode',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      const predicate = capturedPredicate()
      expect(predicate(placeholder)).toBe(true)

      // Cleanup
      delete (LiteGraph.registered_node_types as Record<string, unknown>)[
        'OldNode'
      ]
    })

    it('should exclude nodes whose type is NOT in targetTypes', () => {
      const unrelatedNode = createPlaceholderNode(1, 'UnrelatedNode')
      const graph = createMockGraph([unrelatedNode])
      unrelatedNode.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([])

      const { replaceNodesInPlace } = useNodeReplacement()
      replaceNodesInPlace([
        makeMissingNodeType('SomeOtherNode', {
          new_node_id: 'NewNode',
          old_node_id: 'SomeOtherNode',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      const predicate = capturedPredicate()
      expect(predicate(unrelatedNode)).toBe(false)
    })

    it('should exclude nodes without last_serialization', () => {
      const freshNode = createPlaceholderNode(1, 'OldNode')
      freshNode.last_serialization = fromAny<
        LGraphNode['last_serialization'],
        unknown
      >(undefined)
      const graph = createMockGraph([freshNode])
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([])

      const { replaceNodesInPlace } = useNodeReplacement()
      replaceNodesInPlace([
        makeMissingNodeType('OldNode', {
          new_node_id: 'NewNode',
          old_node_id: 'OldNode',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      const predicate = capturedPredicate()
      expect(predicate(freshNode)).toBe(false)
    })

    it('detects an installed node without last_serialization when its definition is deprecated', () => {
      const installedNode = createPlaceholderNode(1, 'OldNode')
      installedNode.last_serialization = fromAny<
        LGraphNode['last_serialization'],
        unknown
      >(undefined)
      installedNode.constructor = Object.assign({}, installedNode.constructor, {
        nodeData: { deprecated: true },
      })
      showRootGraph(createMockGraph([installedNode]))
      vi.mocked(collectAllNodes).mockReturnValue([])

      useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldNode', {
          new_node_id: 'NewNode',
          old_node_id: 'OldNode',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      expect(capturedPredicate()(installedNode)).toBe(true)
    })

    it('should fall back to node.type when last_serialization.type is undefined', () => {
      const node = createPlaceholderNode(1, 'FallbackType')
      node.last_serialization!.type = fromAny<string, unknown>(undefined)
      const graph = createMockGraph([node])
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([])

      const { replaceNodesInPlace } = useNodeReplacement()
      replaceNodesInPlace([
        makeMissingNodeType('FallbackType', {
          new_node_id: 'NewNode',
          old_node_id: 'FallbackType',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      const predicate = capturedPredicate()
      expect(predicate(node)).toBe(true)
    })

    it('should match node via sanitized type when last_serialization.type is absent and live type contains HTML special chars', () => {
      // Simulates an old serialization format (no last_serialization.type)
      // where app.ts has already run sanitizeNodeName on n.type,
      // stripping '&' from "OldNode&Special" → "OldNodeSpecial".
      // targetTypes still holds the original unsanitized name "OldNode&Special",
      // so the predicate must fall back to checking sanitizeNodeName(originalType).
      const node = createPlaceholderNode(1, 'OldNodeSpecial')
      node.last_serialization!.type = fromAny<string, unknown>(undefined)
      const graph = createMockGraph([node])
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([])

      const { replaceNodesInPlace } = useNodeReplacement()
      replaceNodesInPlace([
        // targetTypes will contain the original name with '&'
        makeMissingNodeType('OldNode&Special', {
          new_node_id: 'NewNode',
          old_node_id: 'OldNode&Special',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      const predicate = capturedPredicate()
      // Without the sanitize fallback this would return false.
      expect(predicate(node)).toBe(true)
    })
  })

  describe('replaceGroup', () => {
    it('removes replaced types from the cache and rendered state', () => {
      const placeholder = createPlaceholderNode(1, 'OldNode')
      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)

      const newNode = createNewNode()
      vi.mocked(collectAllNodes).mockReturnValue([placeholder])
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const oldNodeType = makeMissingNodeType('OldNode', {
        new_node_id: 'NewNode',
        old_node_id: 'OldNode',
        old_widget_ids: null,
        input_mapping: null,
        output_mapping: null,
      })
      seedMissingNodeTypes(graph, [oldNodeType, 'OtherNode'])

      const { replaceGroup } = useNodeReplacement()
      replaceGroup({
        type: 'OldNode',
        nodeTypes: [oldNodeType],
      })

      expect(
        getActiveWorkflowMock().pendingWarnings?.missingNodeTypes,
      ).toStrictEqual(['OtherNode'])
      expect(
        useMissingNodesErrorStore().missingNodesErrorFor(
          GRAPH_SCOPE.rootGraphId,
        )?.nodeTypes,
      ).toStrictEqual(['OtherNode'])
    })

    it('clears the cache and rendered state when the last missing type is replaced', () => {
      const placeholder = createPlaceholderNode(1, 'OldNode')
      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)

      const newNode = createNewNode()
      vi.mocked(collectAllNodes).mockReturnValue([placeholder])
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const oldNodeType = makeMissingNodeType('OldNode', {
        new_node_id: 'NewNode',
        old_node_id: 'OldNode',
        old_widget_ids: null,
        input_mapping: null,
        output_mapping: null,
      })
      seedMissingNodeTypes(graph, [oldNodeType])

      const { replaceGroup } = useNodeReplacement()
      replaceGroup({
        type: 'OldNode',
        nodeTypes: [oldNodeType],
      })

      expect(getActiveWorkflowMock().pendingWarnings).toBeNull()
      expect(
        useMissingNodesErrorStore().missingNodesErrorFor(
          GRAPH_SCOPE.rootGraphId,
        ),
      ).toBeNull()
    })

    it('keeps missing node state when only some nodes of a type are replaced', () => {
      const firstPlaceholder = createPlaceholderNode(1, 'OldNode')
      const secondPlaceholder = createPlaceholderNode(2, 'OldNode')
      const graph = createMockGraph([firstPlaceholder, secondPlaceholder])
      firstPlaceholder.graph = graph
      secondPlaceholder.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([
        firstPlaceholder,
        secondPlaceholder,
      ])
      const firstReplacement = createNewNode()
      vi.mocked(LiteGraph.createNode)
        .mockReturnValueOnce(firstReplacement)
        .mockReturnValueOnce(createNewNode())
      vi.mocked(canTransferReplacementOwnership)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(false)

      const oldNodeType = makeMissingNodeType('OldNode', {
        new_node_id: 'NewNode',
        old_node_id: 'OldNode',
        old_widget_ids: null,
        input_mapping: null,
        output_mapping: null,
      })
      seedMissingNodeTypes(graph, [oldNodeType])

      useNodeReplacement().replaceGroup({
        type: 'OldNode',
        nodeTypes: [oldNodeType],
      })

      expect(graph._nodes).toStrictEqual([firstReplacement, secondPlaceholder])
      expect(
        getActiveWorkflowMock().pendingWarnings?.missingNodeTypes,
      ).toStrictEqual([oldNodeType])
      expect(
        useMissingNodesErrorStore().missingNodesErrorFor(
          GRAPH_SCOPE.rootGraphId,
        )?.nodeTypes,
      ).toStrictEqual([oldNodeType])
      expect(graph.updateExecutionOrder).toHaveBeenCalledOnce()
      expect(graph.setDirtyCanvas).toHaveBeenCalledWith(true, true)
    })

    it('keeps missing node state when a failed node precedes a successful node', () => {
      const firstPlaceholder = createPlaceholderNode(1, 'OldNode')
      const secondPlaceholder = createPlaceholderNode(2, 'OldNode')
      const graph = createMockGraph([firstPlaceholder, secondPlaceholder])
      firstPlaceholder.graph = graph
      secondPlaceholder.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([
        firstPlaceholder,
        secondPlaceholder,
      ])
      const secondReplacement = createNewNode()
      vi.mocked(LiteGraph.createNode)
        .mockReturnValueOnce(createNewNode())
        .mockReturnValueOnce(secondReplacement)
      vi.mocked(canTransferReplacementOwnership)
        .mockReturnValueOnce(false)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)

      const oldNodeType = makeMissingNodeType('OldNode', {
        new_node_id: 'NewNode',
        old_node_id: 'OldNode',
        old_widget_ids: null,
        input_mapping: null,
        output_mapping: null,
      })
      seedMissingNodeTypes(graph, [oldNodeType])

      useNodeReplacement().replaceGroup({
        type: 'OldNode',
        nodeTypes: [oldNodeType],
      })

      expect(graph._nodes).toStrictEqual([firstPlaceholder, secondReplacement])
      expect(
        getActiveWorkflowMock().pendingWarnings?.missingNodeTypes,
      ).toStrictEqual([oldNodeType])
      expect(
        useMissingNodesErrorStore().missingNodesErrorFor(
          GRAPH_SCOPE.rootGraphId,
        )?.nodeTypes,
      ).toStrictEqual([oldNodeType])
    })

    it('keeps missing node state when a replacement node cannot be created', () => {
      const firstPlaceholder = createPlaceholderNode(1, 'OldNode')
      const secondPlaceholder = createPlaceholderNode(2, 'OldNode')
      const graph = createMockGraph([firstPlaceholder, secondPlaceholder])
      firstPlaceholder.graph = graph
      secondPlaceholder.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([
        firstPlaceholder,
        secondPlaceholder,
      ])
      const firstReplacement = createNewNode()
      vi.mocked(LiteGraph.createNode)
        .mockReturnValueOnce(firstReplacement)
        .mockReturnValueOnce(null)
      vi.mocked(canTransferReplacementOwnership).mockReturnValue(true)

      const oldNodeType = makeMissingNodeType('OldNode', {
        new_node_id: 'NewNode',
        old_node_id: 'OldNode',
        old_widget_ids: null,
        input_mapping: null,
        output_mapping: null,
      })
      seedMissingNodeTypes(graph, [oldNodeType])

      useNodeReplacement().replaceGroup({
        type: 'OldNode',
        nodeTypes: [oldNodeType],
      })

      expect(graph._nodes).toStrictEqual([firstReplacement, secondPlaceholder])
      expect(
        getActiveWorkflowMock().pendingWarnings?.missingNodeTypes,
      ).toStrictEqual([oldNodeType])
      expect(
        useMissingNodesErrorStore().missingNodesErrorFor(
          GRAPH_SCOPE.rootGraphId,
        )?.nodeTypes,
      ).toStrictEqual([oldNodeType])
    })

    it('keeps store-only missing types that never reached the cache', () => {
      const placeholder = createPlaceholderNode(1, 'OldNode')
      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)

      const newNode = createNewNode()
      vi.mocked(collectAllNodes).mockReturnValue([placeholder])
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const oldNodeType = makeMissingNodeType('OldNode', {
        new_node_id: 'NewNode',
        old_node_id: 'OldNode',
        old_widget_ids: null,
        input_mapping: null,
        output_mapping: null,
      })
      // Surfaced by a rescan (e.g. missing_node_type prompt failure): the
      // rendered store has both types but the workflow cache saw neither.
      useMissingNodesErrorStore().setMissingNodeTypes(GRAPH_SCOPE.rootGraphId, [
        oldNodeType,
        'RescanOnly',
      ])

      const { replaceGroup } = useNodeReplacement()
      replaceGroup({
        type: 'OldNode',
        nodeTypes: [oldNodeType],
      })

      expect(
        useMissingNodesErrorStore().missingNodesErrorFor(
          GRAPH_SCOPE.rootGraphId,
        )?.nodeTypes,
      ).toStrictEqual(['RescanOnly'])
      expect(getActiveWorkflowMock().pendingWarnings).toBeNull()
    })

    it('keeps missing node state when no nodes are replaced', () => {
      const graph = createMockGraph([])
      showRootGraph(graph)
      vi.mocked(collectAllNodes).mockReturnValue([])

      const oldNodeType = makeMissingNodeType('OldNode', {
        new_node_id: 'NewNode',
        old_node_id: 'OldNode',
        old_widget_ids: null,
        input_mapping: null,
        output_mapping: null,
      })
      seedMissingNodeTypes(graph, [oldNodeType])

      const { replaceGroup } = useNodeReplacement()
      replaceGroup({
        type: 'OldNode',
        nodeTypes: [oldNodeType],
      })

      expect(
        getActiveWorkflowMock().pendingWarnings?.missingNodeTypes,
      ).toStrictEqual([oldNodeType])
      expect(
        useMissingNodesErrorStore().missingNodesErrorFor(
          GRAPH_SCOPE.rootGraphId,
        )?.nodeTypes,
      ).toStrictEqual([oldNodeType])
    })

    it('removes replaced types from rendered state without an active workflow', () => {
      const placeholder = createPlaceholderNode(1, 'OldNode')
      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)

      const newNode = createNewNode()
      vi.mocked(collectAllNodes).mockReturnValue([placeholder])
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const oldNodeType = makeMissingNodeType('OldNode', {
        new_node_id: 'NewNode',
        old_node_id: 'OldNode',
        old_widget_ids: null,
        input_mapping: null,
        output_mapping: null,
      })
      useMissingNodesErrorStore().setMissingNodeTypes(GRAPH_SCOPE.rootGraphId, [
        oldNodeType,
        'OtherNode',
      ])
      useWorkflowStore().activeWorkflow = null

      const { replaceGroup } = useNodeReplacement()
      replaceGroup({
        type: 'OldNode',
        nodeTypes: [oldNodeType],
      })

      expect(
        useMissingNodesErrorStore().missingNodesErrorFor(
          GRAPH_SCOPE.rootGraphId,
        )?.nodeTypes,
      ).toStrictEqual(['OtherNode'])
    })
  })

  describe('replaceAllGroups', () => {
    it('removes every successfully replaced type from both states', () => {
      const p1 = createPlaceholderNode(1, 'TypeA')
      const p2 = createPlaceholderNode(2, 'TypeB')
      const graph = createMockGraph([p1, p2])
      p1.graph = graph
      p2.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([p1, p2])
      vi.mocked(LiteGraph.createNode)
        .mockReturnValueOnce(createNewNode())
        .mockReturnValueOnce(createNewNode())

      const typeA = makeMissingNodeType('TypeA', {
        new_node_id: 'NewA',
        old_node_id: 'TypeA',
        old_widget_ids: null,
        input_mapping: null,
        output_mapping: null,
      })
      const typeB = makeMissingNodeType('TypeB', {
        new_node_id: 'NewB',
        old_node_id: 'TypeB',
        old_widget_ids: null,
        input_mapping: null,
        output_mapping: null,
      })
      seedMissingNodeTypes(graph, [typeA, typeB, 'OtherNode'])

      const { replaceAllGroups } = useNodeReplacement()
      replaceAllGroups([
        {
          type: 'TypeA',
          nodeTypes: [typeA],
        },
        {
          type: 'TypeB',
          nodeTypes: [typeB],
        },
      ])

      expect(
        getActiveWorkflowMock().pendingWarnings?.missingNodeTypes,
      ).toStrictEqual(['OtherNode'])
      expect(
        useMissingNodesErrorStore().missingNodesErrorFor(
          GRAPH_SCOPE.rootGraphId,
        )?.nodeTypes,
      ).toStrictEqual(['OtherNode'])
    })

    it('removes only the types that were actually replaced when some fail', () => {
      const p1 = createPlaceholderNode(1, 'TypeA')
      const graph = createMockGraph([p1])
      p1.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([p1])
      vi.mocked(LiteGraph.createNode).mockReturnValueOnce(createNewNode())

      const typeA = makeMissingNodeType('TypeA', {
        new_node_id: 'NewA',
        old_node_id: 'TypeA',
        old_widget_ids: null,
        input_mapping: null,
        output_mapping: null,
      })
      const typeB = makeMissingNodeType('TypeB', {
        new_node_id: 'NewB',
        old_node_id: 'TypeB',
        old_widget_ids: null,
        input_mapping: null,
        output_mapping: null,
      })
      seedMissingNodeTypes(graph, [typeA, typeB])

      const { replaceAllGroups } = useNodeReplacement()
      replaceAllGroups([
        {
          type: 'TypeA',
          nodeTypes: [typeA],
        },
        {
          type: 'TypeB',
          nodeTypes: [typeB],
        },
      ])

      expect(
        getActiveWorkflowMock().pendingWarnings?.missingNodeTypes,
      ).toStrictEqual([typeB])
      expect(
        useMissingNodesErrorStore().missingNodesErrorFor(
          GRAPH_SCOPE.rootGraphId,
        )?.nodeTypes,
      ).toStrictEqual([typeB])
    })
  })

  describe('transfer edge cases', () => {
    it('skips input transfer when the old node has no matching input slot', () => {
      const placeholder = createPlaceholderNode(1, 'OldType', [
        { name: 'present_input', link: null },
      ])
      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([placeholder])

      const newNode = createNewNode([{ name: 'new_input', link: null }], [])
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const { replaceNodesInPlace } = useNodeReplacement()
      const result = replaceNodesInPlace([
        makeMissingNodeType('OldType', {
          new_node_id: 'NewType',
          old_node_id: 'OldType',
          old_widget_ids: null,
          // old_id refers to an input that does not exist on the placeholder.
          input_mapping: [
            { new_id: 'new_input', old_id: 'missing_input_name' },
          ],
          output_mapping: null,
        }),
      ])

      // Replacement still completes; the missing-old-slot transfer is a no-op.
      expect(result).toEqual(['OldType'])
      expect(newNode.inputs[0].link).toBeNull()
    })

    it('does not throw when output_mapping references a new output index that does not exist', () => {
      // NOTE: The current source skips transfer silently in this case, leaving
      // the link's origin_slot pointing at a now-missing slot on the new node.
      // That dangling state is a separate source-level concern; this test only
      // pins that the missing-slot branch does not crash the replacement loop.
      // Do not extend this test to assert specific link state on the dangling
      // path — codifying that as "correct" would block fixing the underlying
      // cleanup gap in transferOutputConnections.
      const link = createMockLink(20, 1, 0, 5, 0)
      const placeholder = createPlaceholderNode(
        1,
        'OldType',
        [],
        [{ name: 'IMAGE', links: [20] }],
      )
      const graph = createMockGraph([placeholder], [link])
      placeholder.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([placeholder])

      // newNode has NO outputs; output_mapping points at index 0 which does not exist.
      const newNode = createNewNode([], [])
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const { replaceNodesInPlace } = useNodeReplacement()
      expect(() =>
        replaceNodesInPlace([
          makeMissingNodeType('OldType', {
            new_node_id: 'NewType',
            old_node_id: 'OldType',
            old_widget_ids: null,
            input_mapping: null,
            output_mapping: [{ new_idx: 0, old_idx: 0 }],
          }),
        ]),
      ).not.toThrow()
    })

    it('is a no-op when set_value targets a widget that does not exist on the new node', () => {
      const placeholder = createPlaceholderNode(1, 'OldType', [
        { name: 'image', link: null },
      ])
      placeholder.onRemoved = vi.fn()
      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([placeholder])

      // newNode has only one widget; set_value targets a different name.
      const newNode = createNewNode(
        [{ name: 'image', link: null }],
        [],
        [{ name: 'resize_method', value: 'bilinear' }],
      )
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const { replaceNodesInPlace } = useNodeReplacement()
      const result = replaceNodesInPlace([
        makeMissingNodeType('OldType', {
          new_node_id: 'NewType',
          old_node_id: 'OldType',
          old_widget_ids: null,
          input_mapping: [
            { new_id: 'nonexistent_widget', set_value: 'should-not-stick' },
          ],
          output_mapping: null,
        }),
      ])

      expect(result).toEqual(['OldType'])
      // Existing widget is unchanged; no new widget was created.
      expect(newNode.widgets).toHaveLength(1)
      expect(newNode.widgets![0].value).toBe('bilinear')
    })

    it.for([
      {
        name: 'saved names without old_widget_ids',
        inputs: [],
        widgetsValues: ['a.safetensors', 0.4],
        widgetsValuesNamed: { model_name: 'a.safetensors', strength: 0.4 },
        oldWidgetIds: null,
        expected: ['a.safetensors', 0.4],
      },
      {
        name: 'saved names over disagreeing old_widget_ids',
        inputs: [],
        widgetsValues: ['a.safetensors', 0.4],
        widgetsValuesNamed: { model_name: 'a.safetensors', strength: 0.4 },
        oldWidgetIds: ['strength', 'model_name'],
        expected: ['a.safetensors', 0.4],
      },
      {
        name: 'a lone positional value for the lone mapped widget',
        inputs: [{ name: 'strength', link: null }],
        widgetsValues: ['a.safetensors'],
        widgetsValuesNamed: undefined,
        oldWidgetIds: null,
        expected: ['a.safetensors', 1],
      },
      {
        name: 'no values when positional values are ambiguous',
        inputs: [],
        widgetsValues: ['a.safetensors', 0.4],
        widgetsValuesNamed: undefined,
        oldWidgetIds: null,
        expected: ['', 1],
      },
    ])(
      'transfers widget values from $name',
      ({
        inputs,
        widgetsValues,
        widgetsValuesNamed,
        oldWidgetIds,
        expected,
      }) => {
        const placeholder = createPlaceholderNode(1, 'OldLoader', inputs)
        Object.assign(placeholder.last_serialization!, {
          widgets_values: widgetsValues,
          widgets_values_named: widgetsValuesNamed,
        })
        const graph = createMockGraph([placeholder])
        placeholder.graph = graph
        showRootGraph(graph)
        vi.mocked(collectAllNodes).mockReturnValue([placeholder])

        const newNode = createNewNode(
          [],
          [],
          [
            { name: 'model', value: '' },
            { name: 'strength', value: 1 },
          ],
        )
        vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

        useNodeReplacement().replaceNodesInPlace([
          makeMissingNodeType('OldLoader', {
            new_node_id: 'NewLoader',
            old_node_id: 'OldLoader',
            old_widget_ids: oldWidgetIds,
            input_mapping: [
              { new_id: 'model', old_id: 'model_name' },
              { new_id: 'strength', old_id: 'strength' },
            ],
            output_mapping: null,
          }),
        ])

        expect(
          graph
            .getNodeById(toNodeId(1))!
            .widgets!.map((widget) => widget.value),
        ).toEqual(expected)
      },
    )

    it('invokes nodeGraph.onNodeAdded for each replaced node so VueNode data refreshes', () => {
      const placeholder = createPlaceholderNode(1, 'OldType')
      const graph = createMockGraph([placeholder])
      const onNodeAdded = vi.fn()
      ;(graph as { onNodeAdded?: (n: LGraphNode) => void }).onNodeAdded =
        onNodeAdded
      placeholder.graph = graph
      showRootGraph(graph)

      vi.mocked(collectAllNodes).mockReturnValue([placeholder])

      const newNode = createNewNode()
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const { replaceNodesInPlace } = useNodeReplacement()
      replaceNodesInPlace([
        makeMissingNodeType('OldType', {
          new_node_id: 'NewType',
          old_node_id: 'OldType',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      expect(onNodeAdded).toHaveBeenCalledTimes(1)
      expect(onNodeAdded).toHaveBeenCalledWith(newNode)
    })

    it('reports a widget callback that throws and still replaces the node', () => {
      const placeholder = createPlaceholderNode(1, 'OldLoader')
      placeholder.last_serialization!.widgets_values = ['a.safetensors']
      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)
      vi.mocked(collectAllNodes).mockReturnValue([placeholder])
      const newNode = createNewNode([], [], [{ name: 'model', value: '' }])
      newNode.widgets![0].callback = () => {
        throw new Error('callback failed')
      }
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldLoader', {
          new_node_id: 'NewLoader',
          old_node_id: 'OldLoader',
          old_widget_ids: ['model_name'],
          input_mapping: [{ new_id: 'model', old_id: 'model_name' }],
          output_mapping: null,
        }),
      ])

      expect(graph.getNodeById(toNodeId(1))).toBe(newNode)
      expect(reportError).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'callback failed' }),
        expect.objectContaining({
          errorType: 'failure_invoking_replacement_widget_callback',
        }),
      )
    })

    it('reports a mapped widget assignment failure and still replaces the node', () => {
      const placeholder = createPlaceholderNode(1, 'OldLoader')
      placeholder.last_serialization!.widgets_values = ['a.safetensors']
      const graph = createMockGraph([placeholder])
      placeholder.graph = graph
      showRootGraph(graph)
      vi.mocked(collectAllNodes).mockReturnValue([placeholder])
      const newNode = createNewNode([], [], [{ name: 'model', value: '' }])
      const assignmentError = new Error('assignment failed')
      Object.defineProperty(newNode.widgets![0], 'value', {
        get: () => '',
        set: () => {
          throw assignmentError
        },
      })
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const result = useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldLoader', {
          new_node_id: 'NewLoader',
          old_node_id: 'OldLoader',
          old_widget_ids: ['model_name'],
          input_mapping: [{ new_id: 'model', old_id: 'model_name' }],
          output_mapping: null,
        }),
      ])

      expect(result).toEqual(['OldLoader'])
      expect(graph.getNodeById(toNodeId(1))).toBe(newNode)
      expect(vi.mocked(reportError).mock.calls).toEqual([
        [
          assignmentError,
          {
            surface: 'graph',
            errorType: 'failure_assigning_replacement_widget_value',
            tags: { node_type: 'NewLoader', widget_name: 'model' },
          },
        ],
      ])
    })

    it('reports an input notification failure after preserving the moved link', () => {
      const link = createMockLink(21, 6, 0, 1, 0)
      const placeholder = createPlaceholderNode(1, 'OldNode', [
        { name: 'old_input', link: 21 },
      ])
      const upstream = createPlaceholderNode(
        6,
        'Upstream',
        [],
        [{ name: 'output', links: [21] }],
      )
      const graph = createMockGraph([placeholder, upstream], [link])
      placeholder.graph = graph
      upstream.graph = graph
      const onNodeAdded = vi.fn()
      graph.onNodeAdded = onNodeAdded
      const dispatch = vi.spyOn(graph.events, 'dispatch')
      showRootGraph(graph)
      vi.mocked(collectAllNodes).mockReturnValue([placeholder])
      const newNode = createNewNode([
        { name: 'unused', link: null },
        { name: 'new_input', link: null },
      ])
      newNode.type = 'NewNode'
      const notificationError = new Error('input notification failed')
      newNode.onConnectionsChange = vi.fn(() => {
        throw notificationError
      })
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      const result = useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldNode', {
          new_node_id: 'NewNode',
          old_node_id: 'OldNode',
          old_widget_ids: null,
          input_mapping: [{ old_id: 'old_input', new_id: 'new_input' }],
          output_mapping: null,
        }),
      ])

      expect(result).toEqual(['OldNode'])
      expect(graph.getNodeById(toNodeId(1))).toBe(newNode)
      expect(graph.getLink(toLinkId(21))).toBe(link)
      expect(link).toMatchObject({
        origin_id: toNodeId(6),
        origin_slot: 0,
        target_id: toNodeId(1),
        target_slot: 1,
      })
      expect(newNode.onConnectionsChange).toHaveBeenCalledWith(
        NodeSlotType.INPUT,
        1,
        true,
        link,
        newNode.inputs[1],
      )
      expect(vi.mocked(reportError).mock.calls).toEqual([
        [
          notificationError,
          {
            surface: 'graph',
            errorType: 'failure_notifying_replacement_input_connection',
            tags: { node_type: 'NewNode', input_name: 'new_input' },
          },
        ],
      ])
      expect(onNodeAdded).toHaveBeenCalledWith(newNode)
      expect(dispatch).toHaveBeenCalledWith('node:added', { node: newNode })
    })

    it('dispatches node:added when onNodeAdded throws', () => {
      const placeholder = createPlaceholderNode(1, 'OldType')
      const graph = createMockGraph([placeholder])
      graph.onNodeAdded = vi.fn(() => {
        throw new Error('notification failed')
      })
      const dispatch = vi.spyOn(graph.events, 'dispatch')
      placeholder.graph = graph
      showRootGraph(graph)
      vi.mocked(collectAllNodes).mockReturnValue([placeholder])
      const newNode = createNewNode()
      vi.mocked(LiteGraph.createNode).mockReturnValue(newNode)

      useNodeReplacement().replaceNodesInPlace([
        makeMissingNodeType('OldType', {
          new_node_id: 'NewType',
          old_node_id: 'OldType',
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }),
      ])

      expect(dispatch).toHaveBeenCalledWith('node:added', { node: newNode })
    })
  })
})
