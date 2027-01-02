import { readFileSync } from 'node:fs'

import {
  applyOps,
  mint,
  nodesMap,
  NODE_INCARNATION_KEY,
  OPAQUE_WIDGETS_KEY,
  project,
  WIDGET_FORM_KEY,
} from '@comfyorg/comfy-multi-player'
import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { ISerialisedNode } from '@comfyorg/graph-model/serialisation'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { GET_CONFIG } from '@comfyorg/graph-model/widgets'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { validateComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import type { ComfyNodeDef as ComfyNodeDefV1 } from '@comfyorg/object-info-parser'
import { transformInputSpecV1ToV2 } from '@comfyorg/object-info-parser/migration'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { z } from 'zod'

import { asAutomaticWidgetWrite } from '@/core/graph/widgets/automaticWidgetWrite'
import { placeholderInputSlot } from '@/core/graph/widgets/documentSlots'
import { setNodeWidgetValue } from '@/core/graph/widgets/nodeWidgetValues'
import { PrimitiveNode } from '@/extensions/core/widgetInputs'
import { isRootGraphDocBound } from '@/lib/litegraph/src/docBoundGraphs'
import {
  emitGraphIntent,
  withGraphIntentSource,
} from '@/lib/litegraph/src/graphIntents'
import {
  LGraph,
  LGraphEventMode,
  LGraphNode,
  LiteGraph,
} from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { app } from '@/scripts/app'
import {
  emitGraphRestored,
  emitGraphStateCaptured,
} from '@/scripts/graphRestore'
import { useLitegraphService } from '@/services/litegraphService'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { createUuidv4 } from '@/utils/uuid'

import { followedDoc } from './__fixtures__/followedDoc'
import {
  docStoresWidgetsOpaquely,
  readDocPromotedWidgets,
} from './agentSubgraphDefinitions'
import {
  PROMOTED_WRITE_CATCH_UP_DEADLINE_MS,
  PROMOTED_WRITE_RETRY_MS,
  attachDocOpMinter,
  wireNodeSnapshot,
} from './docOpMinter'
import type {
  DeferredLinkInput,
  DocOpMinter,
  DocOpMinterDeps,
} from './docOpMinter'
import type { GraphOperation } from './graphOperations'
import {
  LiveGraphApplier,
  readDocSlotNames,
  readDocWidgetValue,
} from './liveGraphApplier'
import { mintWireOps } from './opEnvelope'
import { promotedHostInputs } from './promotedHostInputs'

class TestSource extends LGraphNode {
  constructor() {
    super('Test Source')
    this.addWidget('number', 'steps', 20, () => {})
    this.addWidget('button', 'upload', 'button-slot', () => {})
    this.addOutput('image', 'IMAGE')
    this.serialize_widgets = true
  }
}

function shrinkingSink(inputs: readonly string[]): LGraphNode {
  const sink = new LGraphNode('Shrinking Sink')
  inputs.forEach((name) => sink.addInput(name, 'IMAGE'))
  return sink
}

function connectEach(
  source: LGraphNode,
  sink: LGraphNode,
  slots: readonly number[],
): void {
  slots.forEach((slot) => source.connect(0, sink, slot))
}

class TestSink extends LGraphNode {
  constructor() {
    super('Test Sink')
    this.addInput('image', 'IMAGE')
  }
}

const IMAGES_GROUP = 'model.images'

/** Mirrors the GPT Image node's `model.images.image_N` autogrow group. */
class TestAutogrowSink extends LGraphNode {
  constructor() {
    super('Test Autogrow Sink')
    useLitegraphService().addNodeInput(
      this,
      transformInputSpecV1ToV2(
        [
          'COMFY_AUTOGROW_V3',
          {
            template: {
              input: { required: { image: ['IMAGE', {}] } },
              names: ['image_1', 'image_2', 'image_3'],
              min: 0,
            },
          },
        ],
        { name: IMAGES_GROUP, isOptional: false },
      ),
    )
  }
}

/**
 * A custom node whose first input is unnamed (read as '') and whose next is a
 * widget input the document lacks, also named ''.
 */
class TestEmptyNamedSink extends LGraphNode {
  constructor() {
    super('Test Empty Named Sink')
    this.addInput('', '*')
    this.addInput('', '*', { widget: { name: '' } })
  }
}

class TestPlaceholderSink extends LGraphNode {
  constructor() {
    super('Test Placeholder Sink')
    this.addInput('', '*')
    this.addInput('', '*')
  }
}

class TestIntSource extends LGraphNode {
  constructor() {
    super('Test Int Source')
    this.addOutput('INT', 'INT')
  }
}

class TestLoadVideo extends LGraphNode {
  constructor() {
    super('Test Load Video')
    this.addInput('frame_load_cap', 'INT', {
      widget: { name: 'frame_load_cap' },
    })
    this.addWidget('number', 'frame_load_cap', 1000, () => {})
    this.serialize_widgets = true
  }
}

class TestNote extends LGraphNode {
  override isVirtualNode = true
  constructor() {
    super('Test Note')
    this.addWidget('text', 'text', 'a note', () => {})
    this.serialize_widgets = true
  }
}

/** A widget-backed input, so a subgraph can promote it onto its instance. */
class TestPrompt extends LGraphNode {
  constructor() {
    super('Test Prompt')
    const input = this.addInput('text', 'STRING')
    input.widget = { name: 'text' }
    this.addWidget('text', 'text', 'an interior default', () => {})
    this.serialize_widgets = true
  }
}

class TestDynamicGroup extends LGraphNode {
  constructor() {
    super('Test Dynamic Group')
    this.serialize_widgets = true
    useLitegraphService().addNodeInput(this, {
      name: 'loras',
      type: 'COMFY_DYNAMICGROUP_V3',
      isOptional: false,
      min: 0,
      max: 3,
      template: {
        required: {
          lora_name: ['COMBO', { options: ['A', 'B'] }],
          seed: ['INT', { default: 1, control_after_generate: true }],
        },
      },
    })
  }
}

class TestEmptyComboGroup extends LGraphNode {
  constructor() {
    super('Test Empty Combo Group')
    this.serialize_widgets = true
    useLitegraphService().addNodeInput(this, {
      name: 'loras',
      type: 'COMFY_DYNAMICGROUP_V3',
      isOptional: false,
      min: 0,
      max: 3,
      template: { required: { lora_name: ['COMBO', { options: [] }] } },
    })
  }
}

const CATALOG: WidgetCatalog = {
  types: {
    TestSource: { widget_order: ['steps'] },
    TestSink: { widget_order: [] },
    TestAutogrowSink: { widget_order: [] },
    TestPrompt: { widget_order: ['text'] },
    TestIntSource: { widget_order: [] },
    TestLoadVideo: { widget_order: ['frame_load_cap'] },
  },
}

function mintDocFrom(graph: LGraph, catalog: WidgetCatalog = CATALOG) {
  const serialized = graph.serialize() as unknown as WorkflowJSON
  return mint(serialized, catalog)
}

const zDocInputs = z.array(
  z.object({ name: z.string(), link: z.number().nullable() }),
)

function applyOutcomes(
  doc: ReturnType<typeof mint>,
  ops: GraphOperation[],
  catalog: WidgetCatalog = CATALOG,
  baseVersion = 1,
) {
  return applyOps(
    doc,
    mintWireOps(ops, { actor: 'human:user:tab', baseVersion }),
    catalog,
  ).outcomes
}

function applyMinted(
  doc: ReturnType<typeof mint>,
  ops: GraphOperation[],
  catalog: WidgetCatalog = CATALOG,
  baseVersion = 1,
) {
  return applyOutcomes(doc, ops, catalog, baseVersion).map(
    (outcome) => outcome.outcome,
  )
}

function docInputs(
  doc: ReturnType<typeof mint>,
  nodeId: unknown,
  catalog: WidgetCatalog = CATALOG,
) {
  const node = project(doc, catalog).nodes.find(
    (candidate) => String(candidate.id) === String(nodeId),
  )
  return node ? zDocInputs.parse(node.inputs) : null
}

function afterFlush(): Promise<void> {
  return new Promise((resolve) => queueMicrotask(resolve))
}

async function workflowJson(graph: LGraph): Promise<ComfyWorkflowJSON> {
  const state = await validateComfyWorkflow(graph.serialize(), (error) => {
    throw new Error(error)
  })
  if (!state) throw new Error('graph did not serialize to a valid workflow')
  return JSON.parse(JSON.stringify(state)) as ComfyWorkflowJSON
}

function dynamicComboScenario(graph: LGraph) {
  const resizeType: ComfyNodeDefV1['input'] = {
    required: {
      resize_type: [
        'COMFY_DYNAMICCOMBO_V3',
        {
          options: [
            {
              key: 'scale by multiplier',
              inputs: { required: { multiplier: ['FLOAT', {}] } },
            },
            {
              key: 'match size',
              inputs: { required: { match: ['IMAGE,MASK', {}] } },
            },
          ],
        },
      ],
      images: [
        'COMFY_AUTOGROW_V3',
        {
          template: {
            input: { required: { image: ['IMAGE', {}] } },
            names: ['image_1', 'image_2', 'image_3'],
            min: 0,
          },
        },
      ],
    },
  }
  useNodeDefStore().addNodeDef({
    name: 'TestResize',
    display_name: 'Test Resize',
    category: 'test',
    python_module: 'custom_nodes.test',
    description: '',
    input: resizeType,
    output: ['IMAGE'],
    output_name: ['IMAGE'],
    output_is_list: [false],
    output_node: false,
  })
  const source = new TestSource()
  const resize = new LGraphNode('Test Resize', 'TestResize')
  resize.widgets = []
  useLitegraphService().addNodeInput(
    resize,
    transformInputSpecV1ToV2(resizeType.required!.resize_type, {
      name: 'resize_type',
    }),
  )
  useLitegraphService().addNodeInput(
    resize,
    transformInputSpecV1ToV2(resizeType.required!.images, { name: 'images' }),
  )
  withGraphIntentSource('load', () => {
    graph.add(source)
    graph.add(resize)
  })
  const catalog: WidgetCatalog = {
    types: {
      ...CATALOG.types,
      TestResize: { widget_order: ['resize_type'] },
    },
  }
  const doc = mintDocFrom(graph, catalog)
  const selector = resize.widgets[0]
  assert(selector)
  withGraphIntentSource('load', () => {
    selector.value = 'match size'
  })
  const match = resize.findInputSlot('resize_type.match')
  expect(match).toBeGreaterThanOrEqual(0)
  return { source, resize, doc, catalog, match }
}

function temporaryWorkflowFor(graph: LGraph) {
  const workflow = useWorkflowStore().createTemporary(`${createUuidv4()}.json`)
  workflow.adoptGraph(graph)
  return workflow
}

function seedGraph(graph: LGraph) {
  const source = new TestSource()
  const sink = new TestSink()
  withGraphIntentSource('load', () => {
    graph.add(source)
    graph.add(sink)
    source.connect(0, sink, 0)
  })
  const link = graph.getLink(sink.inputs[0].link)
  if (!link) throw new Error('seed link missing')
  return { source, sink, link }
}

function reportedErrorTypes() {
  return vi.mocked(reportError).mock.calls.map(([, meta]) => meta.errorType)
}

function reportedReasons() {
  return vi.mocked(reportError).mock.calls.map(([, meta]) => meta.tags?.reason)
}

beforeEach(() => {
  LiteGraph.registerNodeType('TestSource', TestSource)
  LiteGraph.registerNodeType('TestSink', TestSink)
  LiteGraph.registerNodeType('TestAutogrowSink', TestAutogrowSink)
  LiteGraph.registerNodeType('TestIntSource', TestIntSource)
  LiteGraph.registerNodeType('TestLoadVideo', TestLoadVideo)
  LiteGraph.registerNodeType('TestNote', TestNote)
  LiteGraph.registerNodeType('TestPrompt', TestPrompt)
  LiteGraph.registerNodeType('TestDynamicGroup', TestDynamicGroup)
  LiteGraph.registerNodeType('TestEmptyComboGroup', TestEmptyComboGroup)
})

describe('attachDocOpMinter', () => {
  let graph: LGraph
  let rootGraphId: RootGraphId
  let minted: GraphOperation[]
  let minter: DocOpMinter
  let enabled: boolean
  let deps: DocOpMinterDeps
  let bound: boolean
  let docInputNames: DocOpMinterDeps['docInputNames']
  let docWidgetValue: DocOpMinterDeps['docWidgetValue']
  let docPromotedWidgets: DocOpMinterDeps['docPromotedWidgets']
  let mayWrite: boolean
  let preMint: boolean
  let docDefinitionIds: Set<string>
  let docRoutesInterior: NonNullable<
    DocOpMinterDeps['docRoutesInteriorThroughHost']
  >
  let docAddsInterior: NonNullable<
    DocOpMinterDeps['docAddsInteriorThroughHost']
  >
  let unechoedInterior: NonNullable<DocOpMinterDeps['unechoedInteriorAdd']>
  let docInteriorInputNames: NonNullable<
    DocOpMinterDeps['docInteriorInputNames']
  >
  let docFeedsInteriorInputFromIo: NonNullable<
    DocOpMinterDeps['docFeedsInteriorInputFromIo']
  >
  let graphAvailable: boolean
  let unbound: boolean
  let refusals: Array<[string, string]>
  let seededPromotedDocs: Set<ReturnType<typeof mint>>
  let dynamicComboDocs: Set<ReturnType<typeof mint>>
  let docStoresOpaquely: NonNullable<
    DocOpMinterDeps['docStoresWidgetsOpaquely']
  >
  const onUnbound = vi.fn()
  let unboundLocalIntents: number
  let boundWorkflow: ComfyWorkflow
  let unboundVisibleIntentRootGraphIds: string[]
  let backgroundWorkflowRootIds: Set<string>
  let liveBoundGraph: LGraph | null
  let heldByUnboundTab: boolean
  let endedLinkIntents: DeferredLinkInput[]
  let boundWorkflowIdValue: string | null
  let droppedWorkflowEdits: string[]
  let boundDoc: ReturnType<NonNullable<DocOpMinterDeps['boundDoc']>>

  function registeredDynamicComboScenario() {
    const scenario = dynamicComboScenario(graph)
    dynamicComboDocs.add(scenario.doc)
    return scenario
  }

  beforeEach(() => {
    graph = new LGraph()
    rootGraphId = toRootGraphId(graph.id)
    minted = []
    enabled = true
    bound = true
    docInputNames = () => null
    docWidgetValue = () => undefined
    docPromotedWidgets = () => null
    docStoresOpaquely = () => false
    mayWrite = true
    preMint = false
    docDefinitionIds = new Set()
    docRoutesInterior = () => false
    docAddsInterior = () => false
    unechoedInterior = () => false
    docInteriorInputNames = () => null
    docFeedsInteriorInputFromIo = () => false
    graphAvailable = true
    unbound = false
    refusals = []
    seededPromotedDocs = new Set()
    dynamicComboDocs = new Set()
    unboundLocalIntents = 0
    boundWorkflow = fromPartial<ComfyWorkflow>({
      path: 'workflows/bound.json',
    })
    unboundVisibleIntentRootGraphIds = []
    backgroundWorkflowRootIds = new Set()
    liveBoundGraph = null
    heldByUnboundTab = false
    endedLinkIntents = []
    boundWorkflowIdValue = 'workflow-bound'
    droppedWorkflowEdits = []
    boundDoc = null
    deps = {
      isEnabled: () => enabled,
      isDocBound: () => bound,
      isBoundWorkflow: (workflow) => workflow === boundWorkflow,
      onUnboundLocalIntent: (reason) => {
        unboundLocalIntents++
        onUnbound(reason)
      },
      onUnboundVisibleIntent: (rootGraph) =>
        unboundVisibleIntentRootGraphIds.push(rootGraph.id),
      enqueue: (operations) => minted.push(...operations),
      getGraph: () => (graphAvailable ? graph : null),
      boundRootGraphId: () => (unbound ? null : rootGraphId),
      isBackgroundWorkflowWrite: (graphId) =>
        backgroundWorkflowRootIds.has(graphId),
      boundGraph: () => liveBoundGraph,
      isHeldByUnboundTab: () => heldByUnboundTab,
      docInputNames: (nodeId) => docInputNames(nodeId),
      docWidgetValue: (nodeId, widgetName) =>
        docWidgetValue(nodeId, widgetName),
      docPromotedWidgets: (nodeId) => docPromotedWidgets(nodeId),
      docStoresWidgetsOpaquely: (nodeId, definitionId) =>
        docStoresOpaquely(nodeId, definitionId),
      mayWritePromotedHost: () => mayWrite,
      isPreMintBinding: () => preMint,
      docHasSubgraphDefinition: (id) => docDefinitionIds.has(id),
      docRoutesInteriorThroughHost: (
        hostId,
        definitionId,
        interiorNodeId,
        interiorLinkIds,
      ) =>
        docRoutesInterior(
          hostId,
          definitionId,
          interiorNodeId,
          interiorLinkIds,
        ),
      docAddsInteriorThroughHost: (address) => docAddsInterior(address),
      unechoedInteriorAdd: (address, take) => unechoedInterior(address, take),
      docInteriorInputNames: (address) => docInteriorInputNames(address),
      docFeedsInteriorInputFromIo: (address, targetSlot) =>
        docFeedsInteriorInputFromIo(address, targetSlot),
      boundDoc: () => boundDoc,
      onWidgetWriteRefused: (nodeId, widgetName) =>
        refusals.push([nodeId, widgetName]),
      onDeferredLinkIntentEnded: (input) => endedLinkIntents.push(input),
      boundWorkflowId: () => boundWorkflowIdValue,
      onWorkflowEditsDropped: (workflowId) =>
        droppedWorkflowEdits.push(workflowId),
    }
    minter = attachDocOpMinter(deps)
  })

  afterEach(() => {
    minter.detach()
    for (const doc of seededPromotedDocs) {
      if (!doc.isDestroyed) doc.destroy()
    }
    for (const doc of dynamicComboDocs) {
      if (!doc.isDestroyed) doc.destroy()
    }
  })

  it('reports mint divergence once when a node cannot be serialized', async () => {
    const node = new TestSource()
    graph.add(node)
    vi.spyOn(node, 'serialize').mockImplementation(() => {
      throw new Error('private widget content')
    })

    await afterFlush()
    await afterFlush()

    expect(minted).toEqual([])
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      new Error('agent_crdt_node_snapshot_missing'),
      expect.objectContaining({
        fingerprint: ['agent_crdt_node_snapshot_missing'],
        context: expect.objectContaining({
          code: 'missing_node_snapshot',
          graphId: graph.id,
          nodeId: node.id,
          operations: ['add_node'],
        }),
      }),
    )
  })

  describe('FRONT-3756: positional values a pack hook appends', () => {
    function packNode(type: string, appendPositional: boolean): LGraphNode {
      const node = new LGraphNode(type)
      node.type = type
      node.serialize_widgets = true
      node.addWidget('text', 'prompt', 'a', () => {})
      if (appendPositional)
        node.onSerialize = (data: ISerialisedNode) => {
          data.widgets_values = [...(data.widgets_values ?? []), 'pack-private']
        }
      return node
    }

    function droppedReports() {
      return vi
        .mocked(reportError)
        .mock.calls.filter(
          ([, meta]) =>
            meta.errorType === 'agent_wire_positional_values_dropped',
        )
    }

    it('reports each dropping node type once per session, across flushes', async () => {
      graph.add(packNode('PositionalPack', true))
      await afterFlush()
      graph.add(packNode('OtherPositionalPack', true))
      await afterFlush()
      graph.add(packNode('PositionalPack', true))
      graph.add(packNode('OtherPositionalPack', true))
      await afterFlush()

      expect(minted.length).toBeGreaterThan(0)
      expect(droppedReports()).toEqual(
        ['PositionalPack', 'OtherPositionalPack'].map((nodeType) => [
          new Error('agent_wire_positional_values_dropped'),
          expect.objectContaining({
            surface: 'agent',
            context: { nodeType, positional: 2, named: 1 },
          }),
        ]),
      )
    })

    it('stays silent when positional and named values line up', async () => {
      graph.add(packNode('PlainPack', false))
      await afterFlush()

      expect(droppedReports()).toEqual([])
    })

    it.for([
      {
        case: 'a virtual node with duplicate widget names',
        build: () => {
          const note = new TestNote()
          note.addWidget('text', 'text', 'b', () => {})
          return note
        },
      },
      {
        case: 'a subgraph host',
        build: () => seedPromotedHost().host,
      },
    ])(
      'keeps the positional payload and stays silent for $case',
      ({ build }) => {
        const node = build()
        node.onSerialize = (data: ISerialisedNode) => {
          data.widgets_values = [...(data.widgets_values ?? []), 'pack-private']
        }
        const dropped = vi.fn()

        const snapshot = wireNodeSnapshot(node, dropped)

        expect(dropped).not.toHaveBeenCalled()
        expect(snapshot?.widgets_values).toEqual(
          node.serialize().widgets_values,
        )
      },
    )
  })

  describe('mints one op per graph command', () => {
    it.for([
      {
        command: 'add_node',
        act: (g: LGraph) => {
          const node = new TestSource()
          node.pos = [10, 20]
          g.add(node)
          return {
            op: 'add_node',
            node_id: node.id,
            class_type: 'TestSource',
            pos: [10, 20],
            node: expect.objectContaining({
              type: 'TestSource',
              widgets_values: { steps: 20 },
            }),
          }
        },
      },
      {
        command: 'connect',
        act: (g: LGraph) => {
          const { source } = seedGraph(g)
          const sink = new TestSink()
          withGraphIntentSource('load', () => g.add(sink))
          source.connect(0, sink, 0)
          return {
            op: 'connect',
            link_id: sink.inputs[0].link,
            from_node: source.id,
            from_slot: 0,
            to_node: sink.id,
            to_slot: 0,
            link_type: 'IMAGE',
          }
        },
      },
      {
        command: 'disconnect',
        act: (g: LGraph) => {
          const { sink, link } = seedGraph(g)
          sink.disconnectInput(0)
          return {
            op: 'disconnect',
            link_id: link.id,
            to_node: sink.id,
            to_slot: 0,
          }
        },
      },
      {
        command: 'delete_node',
        act: (g: LGraph) => {
          const { sink, link } = seedGraph(g)
          g.remove(sink)
          return {
            op: 'delete_node',
            node_id: sink.id,
            removed_links: [link.id],
          }
        },
      },
      {
        command: 'set_widget',
        act: (g: LGraph) => {
          const { source } = seedGraph(g)
          source.widgets![0].value = 42
          return {
            op: 'set_widget',
            node_id: source.id,
            widget: 'steps',
            value: 42,
          }
        },
      },
      {
        command: 'set_node_field title',
        act: (g: LGraph) => {
          const { source } = seedGraph(g)
          source.title = 'Renamed'
          return {
            op: 'set_node_field',
            node_id: source.id,
            field: 'title',
            value: 'Renamed',
          }
        },
      },
      {
        command: 'set_node_field mode',
        act: (g: LGraph) => {
          const { source } = seedGraph(g)
          source.mode = LGraphEventMode.BYPASS
          return {
            op: 'set_node_field',
            node_id: source.id,
            field: 'mode',
            value: LGraphEventMode.BYPASS,
          }
        },
      },
      {
        command: 'set_node_field flags.collapsed',
        act: (g: LGraph) => {
          const { source } = seedGraph(g)
          source.collapse()
          return {
            op: 'set_node_field',
            node_id: source.id,
            field: 'flags.collapsed',
            value: true,
          }
        },
      },
      {
        command: 'set_node_field flags.pinned',
        act: (g: LGraph) => {
          const { source } = seedGraph(g)
          withGraphIntentSource('load', () => source.pin(true))
          source.unpin()
          return {
            op: 'set_node_field',
            node_id: source.id,
            field: 'flags.pinned',
            value: null,
          }
        },
      },
      {
        command: 'clear',
        act: (g: LGraph) => {
          const { source, sink } = seedGraph(g)
          g.clear()
          return { op: 'clear', removed_nodes: [source.id, sink.id] }
        },
      },
    ])('$command', async ({ act }) => {
      const expected = act(graph)
      await afterFlush()

      expect(minted).toEqual([expected])
    })
  })

  describe('an undo/redo restore mints what the restored change would', () => {
    type Seeded = ReturnType<typeof seedGraph>

    async function restoreThrough(
      change: (seeded: Seeded) => unknown,
      workflow = boundWorkflow,
    ) {
      const seeded = seedGraph(graph)
      const previous = await workflowJson(graph)
      const expected = withGraphIntentSource('load', () => change(seeded))
      emitGraphRestored({
        workflow,
        graph,
        previous,
        next: await workflowJson(graph),
      })
      await afterFlush()
      return expected
    }

    it.for([
      {
        change: 'a node move',
        act: ({ source }: Seeded) => {
          source.pos = [300, 200]
          return []
        },
      },
      {
        change: 'a node move and rename',
        act: ({ source }: Seeded) => {
          source.pos = [300, 200]
          source.title = 'Renamed'
          return [
            {
              op: 'set_node_field',
              node_id: source.id,
              field: 'title',
              value: 'Renamed',
            },
          ]
        },
      },
      {
        change: 'a node removal',
        act: ({ sink, link }: Seeded) => {
          graph.remove(sink)
          return [
            { op: 'delete_node', node_id: sink.id, removed_links: [link.id] },
          ]
        },
      },
      {
        change: 'a node addition and its link',
        act: ({ source }: Seeded) => {
          const sink = new TestSink()
          sink.pos = [40, 0]
          graph.add(sink)
          source.connect(0, sink, 0)
          return [
            {
              op: 'add_node',
              node_id: sink.id,
              class_type: 'TestSink',
              pos: [40, 0],
              node: expect.objectContaining({ type: 'TestSink' }),
            },
            {
              op: 'connect',
              link_id: sink.inputs[0].link,
              from_node: source.id,
              from_slot: 0,
              to_node: sink.id,
              to_slot: 0,
              link_type: 'IMAGE',
            },
          ]
        },
      },
      {
        change: 'a link removal between surviving nodes',
        act: ({ sink, link }: Seeded) => {
          sink.disconnectInput(0)
          return [
            {
              op: 'disconnect',
              link_id: link.id,
              to_node: sink.id,
              to_slot: 0,
            },
          ]
        },
      },
      {
        change: 'a widget value',
        act: ({ source }: Seeded) => {
          source.widgets![0].value = 42
          return [
            {
              op: 'set_widget',
              node_id: source.id,
              widget: 'steps',
              value: 42,
            },
          ]
        },
      },
      {
        change: 'a mode',
        act: ({ source }: Seeded) => {
          source.mode = LGraphEventMode.BYPASS
          return [
            {
              op: 'set_node_field',
              node_id: source.id,
              field: 'mode',
              value: LGraphEventMode.BYPASS,
            },
          ]
        },
      },
      {
        change: 'a collapse',
        act: ({ source }: Seeded) => {
          source.collapse()
          return [
            {
              op: 'set_node_field',
              node_id: source.id,
              field: 'flags.collapsed',
              value: true,
            },
          ]
        },
      },
      {
        change: 'a pin',
        act: ({ source }: Seeded) => {
          source.pin(true)
          return [
            {
              op: 'set_node_field',
              node_id: source.id,
              field: 'flags.pinned',
              value: true,
            },
          ]
        },
      },
    ])('$change', async ({ act }) => {
      const expected = await restoreThrough(act)

      expect(minted).toEqual(expected)
    })

    it.for([
      { gate: 'the product is disabled', disable: () => (enabled = false) },
      { gate: 'the minter is detached', disable: () => minter.detach() },
    ])('mints nothing while $gate', async ({ disable }) => {
      disable()

      await restoreThrough(({ sink }) => graph.remove(sink))

      expect(minted).toEqual([])
    })

    it.for([
      { delivery: 'can receive ops', canDeliver: true },
      { delivery: 'cannot receive ops', canDeliver: false },
    ])(
      'leaves the document alone when the restored workflow is not the bound one and its document $delivery',
      async ({ canDeliver }) => {
        bound = canDeliver
        const other = fromPartial<ComfyWorkflow>({
          path: 'workflows/other.json',
        })

        await restoreThrough(({ sink }) => graph.remove(sink), other)
        minter.deliverHeldRestores()
        await afterFlush()

        expect({ minted, unboundLocalIntents }).toEqual({
          minted: [],
          unboundLocalIntents: 0,
        })
      },
    )

    it('records a restore its document cannot receive yet as unsynced', async () => {
      bound = false

      await restoreThrough(({ sink }) => graph.remove(sink))

      expect({ minted, unboundLocalIntents }).toEqual({
        minted: [],
        unboundLocalIntents: 1,
      })
    })

    it('delivers a held restore once its document can receive it again', async () => {
      bound = false
      let removed: Seeded | undefined
      await restoreThrough((seeded) => {
        removed = seeded
        graph.remove(seeded.sink)
      })
      assert(removed)
      const { sink, link } = removed

      bound = true
      minter.deliverHeldRestores()
      minter.deliverHeldRestores()
      await afterFlush()

      expect(minted).toEqual([
        { op: 'delete_node', node_id: sink.id, removed_links: [link.id] },
      ])
    })

    it('delivers a held restore as it was accepted, not as the graph reads at delivery', async () => {
      bound = false
      let added: InstanceType<typeof TestSink> | undefined
      let renamed: Seeded['source'] | undefined
      await restoreThrough(({ source }) => {
        added = new TestSink()
        added.pos = [40, 0]
        graph.add(added)
        source.title = 'Renamed'
        renamed = source
      })
      assert(added)
      assert(renamed)
      const addedId = added.id

      graph.remove(added)
      renamed.title = 'Later'
      bound = true
      minter.deliverHeldRestores()
      await afterFlush()

      expect(minted).toEqual([
        {
          op: 'set_node_field',
          node_id: renamed.id,
          field: 'title',
          value: 'Renamed',
        },
        {
          op: 'add_node',
          node_id: addedId,
          class_type: 'TestSink',
          pos: [40, 0],
          node: expect.objectContaining({ type: 'TestSink' }),
        },
      ])
    })

    it('drops a held restore once the panel is bound to another workflow', async () => {
      bound = false
      await restoreThrough(({ sink }) => graph.remove(sink))

      boundWorkflow = fromPartial<ComfyWorkflow>({
        path: 'workflows/next.json',
      })
      bound = true
      minter.deliverHeldRestores()
      await afterFlush()

      expect(minted).toEqual([])
    })

    it("mints into the restored workflow's own graph, not the canvas graph", async () => {
      graphAvailable = false

      await restoreThrough(({ sink }) => graph.remove(sink))

      expect(minted).toEqual([expect.objectContaining({ op: 'delete_node' })])
    })

    function seedSubgraphInterior() {
      const subgraph = createTestSubgraph({ rootGraph: graph })
      graph.subgraphs.set(subgraph.id, subgraph)
      const host = createTestSubgraphNode(subgraph)
      const interior = seedGraph(subgraph)
      withGraphIntentSource('load', () => graph.add(host))
      return { subgraph, host, ...interior }
    }

    it.for([
      {
        change: 'an interior widget value',
        act: ({ host, source }: ReturnType<typeof seedSubgraphInterior>) => {
          source.widgets![0].value = 42
          return {
            minted: [
              {
                op: 'set_widget',
                node_id: source.id,
                widget: 'steps',
                value: 42,
                path: [String(host.id), String(source.id)],
                inner_widget: 'steps',
              },
            ],
            reported: [],
          }
        },
      },
      {
        change: 'an interior node removal',
        act: ({ subgraph, sink }: ReturnType<typeof seedSubgraphInterior>) => {
          subgraph.remove(sink)
          return {
            minted: [],
            reported: ['agent_crdt_unrepresentable_subgraph_node_delete'],
          }
        },
      },
      {
        change: 'an interior link removal',
        act: ({ sink }: ReturnType<typeof seedSubgraphInterior>) => {
          sink.disconnectInput(0)
          return {
            minted: [],
            reported: ['agent_crdt_unrepresentable_subgraph_disconnect'],
          }
        },
      },
      {
        change: 'an interior rename',
        act: ({ source }: ReturnType<typeof seedSubgraphInterior>) => {
          source.title = 'Renamed'
          return {
            minted: [],
            reported: ['agent_crdt_unrepresentable_subgraph_set_node_field'],
          }
        },
      },
    ])('$change', async ({ act }) => {
      const seeded = seedSubgraphInterior()
      const previous = await workflowJson(graph)
      const expected = withGraphIntentSource('load', () => act(seeded))
      emitGraphRestored({
        workflow: boundWorkflow,
        graph,
        previous,
        next: await workflowJson(graph),
      })
      await afterFlush()

      expect(minted).toEqual(expected.minted)
      expect(reportedErrorTypes()).toEqual(expected.reported)
    })

    it('reports a restored interior disconnect on shrunk inputs as unrepresentable, not as a slot the document lacks', async () => {
      const { subgraph, host, source } = seedSubgraphInterior()
      const sink = shrinkingSink([
        'images.image1',
        'images.image2',
        'videos.video1',
      ])
      withGraphIntentSource('load', () => {
        subgraph.add(sink)
        connectEach(source, sink, [0, 1, 2])
      })
      docRoutesInterior = (hostId, definitionId) =>
        hostId === host.id && definitionId === subgraph.id
      const previous = await workflowJson(graph)
      withGraphIntentSource('load', () => {
        source.disconnectOutput(0)
        sink.removeInput(1)
      })
      emitGraphRestored({
        workflow: boundWorkflow,
        graph,
        previous,
        next: await workflowJson(graph),
      })
      await afterFlush()

      expect(minted.filter((op) => op.op === 'disconnect')).toEqual([])
      expect(reportedErrorTypes()).toEqual([
        'agent_crdt_unrepresentable_subgraph_disconnect',
      ])
    })

    it('mints a restored interior node removal through the routable host', async () => {
      const { subgraph, host, sink } = seedSubgraphInterior()
      docRoutesInterior = (hostId, definitionId) =>
        hostId === host.id && definitionId === subgraph.id
      const previous = await workflowJson(graph)
      withGraphIntentSource('load', () => subgraph.remove(sink))
      emitGraphRestored({
        workflow: boundWorkflow,
        graph,
        previous,
        next: await workflowJson(graph),
      })
      await afterFlush()

      expect(minted).toEqual([
        expect.objectContaining({
          op: 'delete_node',
          path: [String(host.id)],
          node_id: String(sink.id),
        }),
      ])
      expect(reportError).not.toHaveBeenCalled()
    })
  })

  it('mints nothing for the same commands issued as agent-remote writes', async () => {
    const { source, sink } = seedGraph(graph)

    withGraphIntentSource('agent-remote', () => {
      graph.add(new TestSource())
      sink.disconnectInput(0)
      source.connect(0, sink, 0)
      source.widgets![0].value = 7
      source.title = 'Renamed'
      source.mode = LGraphEventMode.NEVER
      source.collapse()
      source.pin()
      graph.remove(sink)
      graph.clear()
    })
    await afterFlush()

    expect(minted).toEqual([])
  })

  it('mints nothing when a workflow is loaded through LGraph.configure', async () => {
    const seeded = new LGraph()
    const { source, sink } = seedGraph(seeded)
    const workflow = { ...seeded.serialize(), id: createUuidv4() }
    rootGraphId = toRootGraphId(workflow.id)

    graph.configure(workflow)
    await afterFlush()
    expect(minted).toEqual([])

    graph.clear()
    await afterFlush()
    expect(minted).toEqual([
      { op: 'clear', removed_nodes: [source.id, sink.id] },
    ])
  })

  it('mints nothing while the gate is closed, without blocking the edit', async () => {
    const { source } = seedGraph(graph)
    enabled = false
    source.widgets![0].value = 5
    enabled = true
    bound = false
    source.widgets![0].value = 6
    await afterFlush()

    expect(source.widgets![0].value).toBe(6)
    expect(minted).toEqual([])
    expect(unboundLocalIntents).toBe(1)
  })

  it('ignores an unbound button action', async () => {
    const { source } = seedGraph(graph)
    bound = false
    source.widgets![1].value = 'clicked'
    await afterFlush()
    expect(unboundLocalIntents).toBe(0)
  })

  it('marks only edits to the bound workflow while its document is unconfirmed', async () => {
    const { source } = seedGraph(graph)
    bound = false
    source.widgets![0].value = 5
    unbound = true
    source.widgets![0].value = 6
    await afterFlush()

    expect(unboundLocalIntents).toBe(1)
    expect(minted).toEqual([])
  })

  it('marks an unbound edit to the visible workflow while another one is bound', async () => {
    const { source } = seedGraph(graph)
    bound = false
    rootGraphId = toRootGraphId('other-root-graph')
    source.widgets![0].value = 5
    unbound = true
    source.widgets![0].value = 6
    await afterFlush()

    expect(unboundLocalIntents).toBe(0)
    expect(unboundVisibleIntentRootGraphIds).toEqual([graph.id, graph.id])
    expect(minted).toEqual([])
  })

  it('marks a visible-workflow edit while another workflow is bound and delivering, instead of reporting it lost', async () => {
    const { source } = seedGraph(graph)
    rootGraphId = toRootGraphId('other-root-graph')

    source.widgets![0].value = 5
    graph.add(new TestSource())
    await afterFlush()

    expect(minted).toEqual([])
    expect(unboundLocalIntents).toBe(0)
    expect(unboundVisibleIntentRootGraphIds).toEqual([graph.id, graph.id])
    expect(reportedErrorTypes()).toEqual(['agent_crdt_op_for_unbound_graph'])
  })

  it('marks a visible-workflow widget edit whose live owner disappeared before routing', async () => {
    const { source } = seedGraph(graph)
    rootGraphId = toRootGraphId('other-root-graph')
    vi.spyOn(graph, 'getNodeById').mockReturnValue(null)

    emitGraphIntent({
      type: 'set_widget',
      graphId: graph.id,
      nodeId: source.id,
      name: 'steps',
      value: 5,
      previous: 20,
    })
    await afterFlush()

    expect(minted).toEqual([])
    expect(unboundVisibleIntentRootGraphIds).toEqual([graph.id])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('snapshots a pasted node after its same-tick configure, folding the widget and field writes into add_node', async () => {
    const node = new TestSource()
    graph.add(node)
    node.configure(fromPartial({ widgets_values: [7], title: 'Pasted' }))
    node.widgets![0].value = 9
    node.mode = LGraphEventMode.BYPASS
    await afterFlush()

    expect(minted).toEqual([
      expect.objectContaining({
        op: 'add_node',
        node: expect.objectContaining({
          widgets_values: { steps: 9 },
          title: 'Pasted',
          mode: LGraphEventMode.BYPASS,
        }),
      }),
    ])
  })

  it('applies a minted field write to the document without touching the widget register', () => {
    const { source } = seedGraph(graph)
    const doc = mintDocFrom(graph)
    const outcomes = applyMinted(doc, [
      {
        op: 'set_node_field',
        node_id: source.id,
        field: 'title',
        value: 'Renamed',
      },
      {
        op: 'set_node_field',
        node_id: source.id,
        field: 'flags.collapsed',
        value: true,
      },
    ])

    expect(outcomes).toEqual(['applied', 'applied'])
    const projected = project(doc, CATALOG).nodes.find(
      (node) => String(node.id) === String(source.id),
    )
    expect(projected).toMatchObject({
      title: 'Renamed',
      flags: { collapsed: true },
      widgets_values: [20, 'button-slot'],
    })
  })

  it('mints nothing for a node added and removed in the same tick', async () => {
    const node = new TestSource()
    graph.add(node)
    graph.remove(node)
    await afterFlush()

    expect(minted).toEqual([])
  })

  it('drops the links wired to a node added and removed in the same tick', async () => {
    const { sink, link } = seedGraph(graph)
    sink.disconnectInput(0)
    const added = new TestSource()
    graph.add(added)
    added.connect(0, sink, 0)
    sink.disconnectInput(0)
    added.connect(0, sink, 0)
    graph.remove(added)
    await afterFlush()

    expect(minted).toEqual([
      expect.objectContaining({ op: 'disconnect', link_id: link.id }),
    ])
  })

  it('keeps command order across one tick and flushes the batch together', async () => {
    const { source, sink } = seedGraph(graph)
    const enqueue = vi.fn((operations: GraphOperation[]) =>
      minted.push(...operations),
    )
    minter.detach()
    minter = attachDocOpMinter({
      isEnabled: () => true,
      isDocBound: () => true,
      isBoundWorkflow: (workflow) => workflow === boundWorkflow,
      enqueue,
      getGraph: () => graph,
      boundRootGraphId: () => rootGraphId,
      docInputNames: () => null,
      docWidgetValue: () => undefined,
      docPromotedWidgets: () => null,
      mayWritePromotedHost: () => true,
      docHasSubgraphDefinition: () => true,
      onWidgetWriteRefused: () => {},
    })

    const added = new TestSink()
    graph.add(added)
    sink.disconnectInput(0)
    source.connect(0, added, 0)
    await afterFlush()

    expect(enqueue).toHaveBeenCalledOnce()
    expect(minted.map((operation) => operation.op)).toEqual([
      'add_node',
      'disconnect',
      'connect',
    ])
  })

  it('drops the placement ghost flag from the add_node snapshot', async () => {
    const node = new TestSource()
    node.flags.ghost = true
    node.flags.collapsed = true
    graph.add(node)
    await afterFlush()

    expect(minted[0]).toMatchObject({
      node: { flags: { collapsed: true } },
    })
    expect(
      (minted[0] as { node: { flags: object } }).node.flags,
    ).not.toHaveProperty('ghost')
  })

  it('declares a frontend-only node own widget form, so the applier takes a later widget write', async () => {
    const note = new TestNote()
    graph.add(note)
    await afterFlush()

    expect(minted).toEqual([
      expect.objectContaining({
        op: 'add_node',
        class_type: 'TestNote',
        node: expect.objectContaining({
          widgets_values: { text: 'a note' },
          widgets_values_form: { order: ['text'] },
        }),
      }),
    ])
    const doc = mint({ nodes: [], links: [] }, CATALOG)
    const { outcomes } = applyOps(
      doc,
      mintWireOps(minted, { actor: 'human:user:tab', baseVersion: 1 }),
      CATALOG,
    )
    expect(outcomes).toEqual([expect.objectContaining({ outcome: 'applied' })])

    expect(
      applyOutcomes(
        doc,
        [
          {
            op: 'set_widget',
            node_id: note.id,
            widget: 'text',
            value: 'edited',
          },
        ],
        CATALOG,
        2,
      ),
    ).toEqual([expect.objectContaining({ outcome: 'applied' })])
    doc.destroy()
  })

  describe("link ops address the document's own input order", () => {
    /** A sink whose live input order (`mask`, `image`) is the reverse of the document's. */
    function seedReorderedSink() {
      const source = new TestSource()
      const sink = new LGraphNode('Reordered Sink')
      sink.addInput('mask', 'MASK')
      sink.addInput('image', 'IMAGE')
      withGraphIntentSource('load', () => {
        graph.add(source)
        graph.add(sink)
        source.connect(0, sink, 1)
      })
      return { source, sink }
    }

    async function restoreThrough(change: () => void) {
      const previous = await workflowJson(graph)
      withGraphIntentSource('load', change)
      emitGraphRestored({
        workflow: boundWorkflow,
        graph,
        previous,
        next: await workflowJson(graph),
      })
    }

    it.for([
      {
        action: 'connect',
        edit: 'a live edit',
        act: async (source: LGraphNode, sink: LGraphNode) => {
          sink.disconnectInput(1)
          source.connect(0, sink, 1)
        },
      },
      {
        action: 'disconnect',
        edit: 'a live edit',
        act: async (_source: LGraphNode, sink: LGraphNode) => {
          sink.disconnectInput(1)
        },
      },
      {
        action: 'connect',
        edit: 'an undo/redo restore',
        act: async (source: LGraphNode, sink: LGraphNode) => {
          withGraphIntentSource('load', () => sink.disconnectInput(1))
          await restoreThrough(() => source.connect(0, sink, 1))
        },
      },
      {
        action: 'disconnect',
        edit: 'an undo/redo restore',
        act: async (_source: LGraphNode, sink: LGraphNode) => {
          await restoreThrough(() => sink.disconnectInput(1))
        },
      },
    ])(
      "$action from $edit mints the doc index of the live slot's name, not its live index",
      async ({ action, act }) => {
        const { source, sink } = seedReorderedSink()
        docInputNames = (nodeId) =>
          nodeId === sink.id ? ['image', 'mask'] : null

        await act(source, sink)
        await afterFlush()

        expect(minted.at(-1)).toMatchObject({
          op: action,
          to_node: sink.id,
          to_slot: 0,
        })
      },
    )

    it('falls back to the live index while the document has no such node yet', async () => {
      const { source, sink } = seedReorderedSink()
      docInputNames = () => null

      sink.disconnectInput(1)
      source.connect(0, sink, 1)
      await afterFlush()

      expect(minted).toEqual([
        expect.objectContaining({ op: 'disconnect', to_slot: 1 }),
        expect.objectContaining({ op: 'connect', to_slot: 1 }),
      ])
    })

    it.for([
      {
        label: 'named inputs, an input ahead removed',
        inputs: ['images.image1', 'images.image2', 'videos.video1', 'tail'],
        document: ['images.image1', 'images.image2', 'videos.video1', 'tail'],
        linked: [0, 1, 2],
        removed: [1],
      },
      {
        label: 'repeated names, an input between them removed',
        inputs: ['dup', 'x', 'dup', 'tail'],
        document: ['dup', 'x', 'dup', 'tail'],
        linked: [0, 2],
        removed: [1],
      },
      {
        label: 'repeated names, the first of them removed',
        inputs: ['dup', 'dup', 'tail'],
        document: ['dup', 'dup', 'tail'],
        linked: [1],
        removed: [0],
      },
      {
        label: 'unprimed unnamed and blank inputs, the unnamed one removed',
        inputs: ['', '', 'z', 'tail'],
        document: [undefined, '', 'z', 'tail'],
        linked: [1, 2],
        removed: [0],
      },
      {
        label: 'an unchanged layout',
        inputs: ['images.image1', 'images.image2', 'videos.video1', 'tail'],
        document: ['images.image1', 'images.image2', 'videos.video1', 'tail'],
        linked: [0, 1, 2],
        removed: [],
      },
    ])(
      'a restore that disconnects and shrinks the inputs addresses each removed link by its own document input: $label',
      async ({ inputs, document, linked, removed }) => {
        const source = new TestSource()
        const sink = shrinkingSink(inputs)
        withGraphIntentSource('load', () => {
          graph.add(source)
          graph.add(sink)
          connectEach(source, sink, linked)
        })
        docInputNames = (nodeId) => (nodeId === sink.id ? document : null)

        await restoreThrough(() => {
          source.disconnectOutput(0)
          removed.toReversed().forEach((slot) => sink.removeInput(slot))
        })
        await afterFlush()

        const slots = minted.flatMap((op) =>
          op.op === 'disconnect' && typeof op.to_slot === 'number'
            ? [op.to_slot]
            : [],
        )
        expect(slots.toSorted((a, b) => a - b)).toEqual(linked)
        expect(reportedErrorTypes()).toEqual([])
      },
    )

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5081410254
    it('a restore that disconnects an input the document lacks sends only the named input it holds', async () => {
      const source = new TestSource()
      const sink = shrinkingSink(['a', 'b', 'extra'])
      withGraphIntentSource('load', () => {
        graph.add(source)
        graph.add(sink)
        connectEach(source, sink, [2, 0])
      })
      docInputNames = (nodeId) => (nodeId === sink.id ? ['a', 'b'] : null)

      await restoreThrough(() => source.disconnectOutput(0))
      await afterFlush()

      expect(
        minted.flatMap((op) => (op.op === 'disconnect' ? [op.to_slot] : [])),
      ).toEqual([0])
    })

    it('mints nothing for a link on a slot the document lacks, reporting once', async () => {
      const { source, sink } = seedReorderedSink()
      docInputNames = (nodeId) => (nodeId === sink.id ? ['mask'] : null)

      source.connect(0, sink, 1)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedErrorTypes()).toEqual(['agent_crdt_link_slot_not_in_doc'])
    })

    it.for([
      {
        label: 'a declared input',
        declares: true,
        divergence: 'declared',
        inputs: ['mask', 'basic_pipe'],
      },
      {
        label: 'an input the definition does not declare',
        declares: false,
        divergence: 'undeclared',
        inputs: ['mask'],
      },
    ])(
      'names the class and both input lists when the document lacks $label',
      async ({ declares, divergence, inputs }) => {
        useNodeDefStore().addNodeDef({
          name: 'PipeSink',
          display_name: 'Pipe Sink',
          category: 'test',
          python_module: 'custom_nodes.test',
          description: '',
          input: {
            required: Object.fromEntries(
              inputs.map((name) => [name, [name.toUpperCase(), {}]]),
            ),
          },
          output: [],
          output_name: [],
          output_is_list: [],
          output_node: false,
        })
        const source = new LGraphNode('Pipe Source')
        source.addOutput('basic_pipe', 'BASIC_PIPE')
        const sink = new LGraphNode('Pipe Sink', 'PipeSink')
        sink.addInput('mask', 'MASK')
        sink.addInput('basic_pipe', 'BASIC_PIPE')
        withGraphIntentSource('load', () => {
          graph.add(source)
          graph.add(sink)
        })
        docInputNames = (nodeId) => (nodeId === sink.id ? ['mask'] : null)

        source.connect(0, sink, 1)
        await afterFlush()

        expect(minted).toEqual([])
        expect(reportError).toHaveBeenCalledWith(
          expect.any(Error),
          expect.objectContaining({
            errorType: 'agent_crdt_link_slot_not_in_doc',
            context: {
              action: 'connect',
              linkId: sink.inputs[1].link,
              nodeId: sink.id,
              input: 'basic_pipe',
              classType: 'PipeSink',
              declared: declares,
              liveInputs: ['mask', 'basic_pipe'],
              docInputs: ['mask'],
            },
            tags: { slot_divergence: divergence },
          }),
        )
      },
    )

    it('grows an autogrow slot the document lacks instead of naming a live index, and the applier appends it', async () => {
      const sources = [new TestSource(), new TestSource(), new TestSource()]
      const sink = new TestAutogrowSink()
      withGraphIntentSource('load', () => {
        for (const source of sources) graph.add(source)
        graph.add(sink)
        sources[0].connect(0, sink, 1)
      })
      const doc = mintDocFrom(graph)
      docInputNames = (nodeId) =>
        readDocSlotNames(doc, String(nodeId), 'inputs')
      expect(docInputs(doc, sink.id)).toEqual([
        { name: IMAGES_GROUP, link: null },
        { name: `${IMAGES_GROUP}.image_1`, link: sink.inputs[1].link },
        { name: `${IMAGES_GROUP}.image_2`, link: null },
      ])

      sources[1].connect(0, sink, 2)
      await afterFlush()
      expect(minted).toEqual([
        expect.objectContaining({ op: 'connect', to_slot: 2 }),
      ])
      expect(applyMinted(doc, minted)).toEqual(['applied'])
      minted.length = 0

      expect(sink.inputs.map(({ name }) => name)).toEqual([
        IMAGES_GROUP,
        `${IMAGES_GROUP}.image_1`,
        `${IMAGES_GROUP}.image_2`,
        `${IMAGES_GROUP}.image_3`,
      ])
      sources[2].connect(0, sink, 3)
      await afterFlush()

      const handWired = sink.inputs[3].link
      expect(minted).toEqual([
        {
          op: 'connect',
          link_id: handWired,
          from_node: sources[2].id,
          from_slot: 0,
          to_node: sink.id,
          to_slot: null,
          link_type: 'IMAGE',
          grow: { name: `${IMAGES_GROUP}.image_3`, type: 'IMAGE' },
        },
      ])
      expect(applyMinted(doc, minted)).toEqual(['applied'])
      expect(docInputs(doc, sink.id)).toEqual([
        { name: IMAGES_GROUP, link: null },
        { name: `${IMAGES_GROUP}.image_1`, link: sink.inputs[1].link },
        { name: `${IMAGES_GROUP}.image_2`, link: sink.inputs[2].link },
        { name: `${IMAGES_GROUP}.image_3`, link: handWired },
      ])
      doc.destroy()
    })

    it('grows a widget input the agent-built document lacks when an undo/redo restore brings its link back', async () => {
      const source = new TestIntSource()
      const video = new TestLoadVideo()
      withGraphIntentSource('load', () => {
        graph.add(source)
        graph.add(video)
      })
      const workflow = graph.serialize() as unknown as WorkflowJSON
      const doc = mint(
        {
          ...workflow,
          nodes: workflow.nodes.map((node) =>
            String(node.id) === String(video.id)
              ? { ...node, inputs: [] }
              : node,
          ),
        },
        CATALOG,
      )
      docInputNames = (nodeId) =>
        readDocSlotNames(doc, String(nodeId), 'inputs')

      await restoreThrough(() => source.connect(0, video, 0))
      await afterFlush()

      const restored = video.inputs[0].link
      expect(minted).toEqual([
        {
          op: 'connect',
          link_id: restored,
          from_node: source.id,
          from_slot: 0,
          to_node: video.id,
          to_slot: null,
          link_type: 'INT',
          grow: {
            name: 'frame_load_cap',
            type: 'INT',
            widget: 'frame_load_cap',
          },
        },
      ])
      expect(applyMinted(doc, minted)).toEqual(['applied'])
      expect(docInputs(doc, video.id)).toEqual([
        { name: 'frame_load_cap', link: restored },
      ])
      doc.destroy()
    })

    it('refuses a dynamic-combo child when the document has another selection', async () => {
      const { source, resize, doc, match } = registeredDynamicComboScenario()
      docInputNames = (nodeId) =>
        readDocSlotNames(doc, String(nodeId), 'inputs')
      docWidgetValue = (nodeId, widgetName) =>
        readDocWidgetValue(doc, String(nodeId), widgetName)

      source.connect(0, resize, match)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_crdt_link_slot_not_in_doc',
        }),
      )
    })

    it.for([
      {
        edit: 'a live edit',
        apply: async (selectAndConnect: () => void) => {
          selectAndConnect()
        },
      },
      {
        edit: 'an undo/redo restore',
        apply: async (selectAndConnect: () => void) => {
          const previous = await workflowJson(graph)
          withGraphIntentSource('load', selectAndConnect)
          emitGraphRestored({
            workflow: boundWorkflow,
            graph,
            previous,
            next: await workflowJson(graph),
          })
        },
      },
    ])(
      'grows a dynamic-combo child selected in the same $edit',
      async ({ apply }) => {
        const { source, resize, doc } = registeredDynamicComboScenario()
        resize.serialize_widgets = true
        docInputNames = (nodeId) =>
          readDocSlotNames(doc, String(nodeId), 'inputs')
        docWidgetValue = (nodeId, widgetName) =>
          readDocWidgetValue(doc, String(nodeId), widgetName)
        const selector = resize.widgets?.[0]
        assert(selector)
        withGraphIntentSource('load', () => {
          selector.value = 'scale by multiplier'
        })

        await apply(() => {
          selector.value = 'match size'
          source.connect(0, resize, resize.findInputSlot('resize_type.match'))
        })
        await afterFlush()

        expect(minted).toEqual([
          expect.objectContaining({
            op: 'set_widget',
            node_id: resize.id,
            widget: 'resize_type',
            value: 'match size',
          }),
          expect.objectContaining({
            op: 'connect',
            to_node: resize.id,
            to_slot: null,
            grow: { name: 'resize_type.match', type: 'IMAGE,MASK' },
          }),
        ])
        expect(reportError).not.toHaveBeenCalled()
      },
    )

    it('refuses a dynamic-combo child after the document supersedes its pending selection', async () => {
      const { source, resize, doc, catalog } = registeredDynamicComboScenario()
      expect(
        applyMinted(
          doc,
          [
            {
              op: 'set_widget',
              node_id: resize.id,
              widget: 'resize_type',
              value: 'match size',
            },
          ],
          catalog,
        ),
      ).toEqual(['applied'])
      docInputNames = (nodeId) =>
        readDocSlotNames(doc, String(nodeId), 'inputs')
      docWidgetValue = (nodeId, widgetName) =>
        readDocWidgetValue(doc, String(nodeId), widgetName)
      const selector = resize.widgets?.[0]
      assert(selector)
      withGraphIntentSource('load', () => {
        selector.value = 'scale by multiplier'
      })

      selector.value = 'match size'
      await afterFlush()
      expect(minted).toEqual([
        expect.objectContaining({
          op: 'set_widget',
          node_id: resize.id,
          widget: 'resize_type',
          value: 'match size',
        }),
      ])
      minted.length = 0
      expect(
        applyMinted(
          doc,
          [
            {
              op: 'set_widget',
              node_id: resize.id,
              widget: 'resize_type',
              value: 'scale by multiplier',
            },
          ],
          catalog,
          2,
        ),
      ).toEqual(['applied'])

      const match = resize.findInputSlot('resize_type.match')
      expect(match).toBeGreaterThanOrEqual(0)
      source.connect(0, resize, match)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_crdt_link_slot_not_in_doc',
        }),
      )
    })

    it('refuses a dynamic-combo child while a conflicting local selection is pending', async () => {
      const { source, resize, doc, catalog } = registeredDynamicComboScenario()
      expect(
        applyMinted(
          doc,
          [
            {
              op: 'set_widget',
              node_id: resize.id,
              widget: 'resize_type',
              value: 'match size',
            },
          ],
          catalog,
        ),
      ).toEqual(['applied'])
      docInputNames = (nodeId) =>
        readDocSlotNames(doc, String(nodeId), 'inputs')
      docWidgetValue = (nodeId, widgetName) =>
        readDocWidgetValue(doc, String(nodeId), widgetName)
      const selector = resize.widgets?.[0]
      assert(selector)

      selector.value = 'scale by multiplier'
      await afterFlush()
      expect(minted).toEqual([
        expect.objectContaining({
          op: 'set_widget',
          node_id: resize.id,
          widget: 'resize_type',
          value: 'scale by multiplier',
        }),
      ])
      minted.length = 0
      withGraphIntentSource('agent-remote', () => {
        selector.value = 'match size'
      })

      const match = resize.findInputSlot('resize_type.match')
      expect(match).toBeGreaterThanOrEqual(0)
      source.connect(0, resize, match)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_crdt_link_slot_not_in_doc',
        }),
      )
    })

    it('grows and disconnects a selected dynamic-combo child before the grow echo lands', async () => {
      const { source, resize, doc, catalog, match } =
        registeredDynamicComboScenario()
      expect(
        applyMinted(
          doc,
          [
            {
              op: 'set_widget',
              node_id: resize.id,
              widget: 'resize_type',
              value: 'match size',
            },
          ],
          catalog,
        ),
      ).toEqual(['applied'])
      docInputNames = (nodeId) =>
        readDocSlotNames(doc, String(nodeId), 'inputs')
      docWidgetValue = (nodeId, widgetName) =>
        readDocWidgetValue(doc, String(nodeId), widgetName)

      source.connect(0, resize, match)
      await afterFlush()

      const handWired = resize.inputs[match].link
      const grow = [...minted]
      expect(grow).toEqual([
        expect.objectContaining({
          op: 'connect',
          link_id: handWired,
          to_node: resize.id,
          to_slot: null,
          grow: { name: 'resize_type.match', type: 'IMAGE,MASK' },
        }),
      ])
      minted.length = 0

      resize.disconnectInput(match)
      await afterFlush()
      expect(minted).toEqual([])

      expect(applyMinted(doc, grow, catalog)).toEqual(['applied'])
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
      await afterFlush()

      expect(minted).toEqual([
        expect.objectContaining({ op: 'disconnect', link_id: handWired }),
      ])
      expect(applyMinted(doc, minted, catalog)).toEqual(['applied'])
      expect(docInputs(doc, resize.id, catalog)).toContainEqual({
        name: 'resize_type.match',
        link: null,
      })
      expect(reportError).not.toHaveBeenCalled()
    })

    it('grows a dynamic-combo child after a settled local selection is overwritten', async () => {
      const { source, resize, doc, catalog, match } =
        registeredDynamicComboScenario()
      docInputNames = (nodeId) =>
        readDocSlotNames(doc, String(nodeId), 'inputs')
      docWidgetValue = (nodeId, widgetName) =>
        readDocWidgetValue(doc, String(nodeId), widgetName)
      const selector = resize.widgets?.[0]
      assert(selector)

      selector.value = 'scale by multiplier'
      await afterFlush()
      expect(applyMinted(doc, minted, catalog)).toEqual(['applied'])
      minted.length = 0

      expect(
        applyMinted(
          doc,
          [
            {
              op: 'set_widget',
              node_id: resize.id,
              widget: 'resize_type',
              value: 'match size',
            },
          ],
          catalog,
          2,
        ),
      ).toEqual(['applied'])
      withGraphIntentSource('agent-remote', () => {
        selector.value = 'match size'
      })

      source.connect(0, resize, match)
      await afterFlush()

      expect(minted).toEqual([
        expect.objectContaining({
          op: 'connect',
          to_node: resize.id,
          to_slot: null,
          grow: { name: 'resize_type.match', type: 'IMAGE,MASK' },
        }),
      ])
      expect(reportError).not.toHaveBeenCalled()
    })

    it('replays a deferred dynamic-combo rewire after the grow echo lands', async () => {
      const { source, resize, doc, catalog, match } =
        registeredDynamicComboScenario()
      expect(
        applyMinted(
          doc,
          [
            {
              op: 'set_widget',
              node_id: resize.id,
              widget: 'resize_type',
              value: 'match size',
            },
          ],
          catalog,
        ),
      ).toEqual(['applied'])
      docInputNames = (nodeId) =>
        readDocSlotNames(doc, String(nodeId), 'inputs')
      docWidgetValue = (nodeId, widgetName) =>
        readDocWidgetValue(doc, String(nodeId), widgetName)

      source.connect(0, resize, match)
      await afterFlush()
      const grow = [...minted]
      expect(grow).toHaveLength(1)
      minted.length = 0

      resize.disconnectInput(match)
      source.connect(0, resize, match)
      await afterFlush()
      const rewired = resize.inputs[match].link
      expect(minted).toEqual([])

      expect(applyMinted(doc, grow, catalog)).toEqual(['applied'])
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
      await afterFlush()
      expect(applyMinted(doc, minted, catalog)).toEqual(['applied', 'applied'])

      expect(docInputs(doc, resize.id, catalog)).toContainEqual({
        name: 'resize_type.match',
        link: rewired,
      })
      expect(reportError).not.toHaveBeenCalled()
    })

    it('drops a deferred dynamic-combo disconnect when another document binds', async () => {
      const { source, resize, doc, catalog, match } =
        registeredDynamicComboScenario()
      expect(
        applyMinted(
          doc,
          [
            {
              op: 'set_widget',
              node_id: resize.id,
              widget: 'resize_type',
              value: 'match size',
            },
          ],
          catalog,
        ),
      ).toEqual(['applied'])
      docInputNames = (nodeId) =>
        readDocSlotNames(doc, String(nodeId), 'inputs')
      docWidgetValue = (nodeId, widgetName) =>
        readDocWidgetValue(doc, String(nodeId), widgetName)

      source.connect(0, resize, match)
      await afterFlush()
      const grow = [...minted]
      expect(grow).toHaveLength(1)
      minted.length = 0

      resize.disconnectInput(match)
      await afterFlush()
      expect(minted).toEqual([])

      rootGraphId = toRootGraphId(new LGraph().id)
      expect(applyMinted(doc, grow, catalog)).toEqual(['applied'])
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_crdt_link_slot_workflow_changed',
        }),
      )
    })

    describe('when a deferred link edit on a grown input is dropped', () => {
      async function deferDisconnect() {
        const { source, resize, doc, catalog, match } =
          registeredDynamicComboScenario()
        expect(
          applyMinted(
            doc,
            [
              {
                op: 'set_widget',
                node_id: resize.id,
                widget: 'resize_type',
                value: 'match size',
              },
            ],
            catalog,
          ),
        ).toEqual(['applied'])
        docInputNames = (nodeId) =>
          readDocSlotNames(doc, String(nodeId), 'inputs')
        docWidgetValue = (nodeId, widgetName) =>
          readDocWidgetValue(doc, String(nodeId), widgetName)

        source.connect(0, resize, match)
        await afterFlush()
        const grow = [...minted]
        expect(grow).toHaveLength(1)
        minted.length = 0

        resize.disconnectInput(match)
        await afterFlush()
        expect(minted).toEqual([])
        return { doc, grow, catalog }
      }

      async function dropDeferredDisconnect(rebind: () => void): Promise<void> {
        const { doc, grow, catalog } = await deferDisconnect()
        rebind()
        expect(applyMinted(doc, grow, catalog)).toEqual(['applied'])
        await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
        await afterFlush()
        expect(minted).toEqual([])
      }

      it('marks the same workflow unsynced when a reload re-keys its root graph', async () => {
        await dropDeferredDisconnect(() => {
          rootGraphId = toRootGraphId(new LGraph().id)
        })

        expect(droppedWorkflowEdits).toEqual(['workflow-bound'])
        expect(reportError).toHaveBeenCalledWith(
          expect.any(Error),
          expect.objectContaining({
            errorType: 'agent_crdt_link_slot_workflow_changed',
            tags: expect.objectContaining({ same_workflow: 'true' }),
          }),
        )
      })

      it('leaves the workflow it left to its document when another workflow binds', async () => {
        await dropDeferredDisconnect(() => {
          rootGraphId = toRootGraphId(new LGraph().id)
          boundWorkflowIdValue = 'workflow-other'
        })

        expect(droppedWorkflowEdits).toEqual([])
        expect(reportError).toHaveBeenCalledWith(
          expect.any(Error),
          expect.objectContaining({
            errorType: 'agent_crdt_link_slot_workflow_changed',
            tags: expect.objectContaining({ same_workflow: 'false' }),
          }),
        )
      })

      it('marks the workflow unsynced when the grow never reaches the document', async () => {
        await deferDisconnect()
        await vi.advanceTimersByTimeAsync(
          PROMOTED_WRITE_CATCH_UP_DEADLINE_MS + PROMOTED_WRITE_RETRY_MS,
        )
        await afterFlush()

        expect(droppedWorkflowEdits).toEqual(['workflow-bound'])
      })

      it('leaves the workflow to its document when the binding goes away first', async () => {
        await deferDisconnect()
        bound = false
        unbound = true
        await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
        await afterFlush()

        expect(droppedWorkflowEdits).toEqual([])
      })
    })

    it('cancels an unsent dynamic-combo grow when disconnected in the same tick', async () => {
      const { source, resize, doc, catalog, match } =
        registeredDynamicComboScenario()
      expect(
        applyMinted(
          doc,
          [
            {
              op: 'set_widget',
              node_id: resize.id,
              widget: 'resize_type',
              value: 'match size',
            },
          ],
          catalog,
        ),
      ).toEqual(['applied'])
      docInputNames = (nodeId) =>
        readDocSlotNames(doc, String(nodeId), 'inputs')
      docWidgetValue = (nodeId, widgetName) =>
        readDocWidgetValue(doc, String(nodeId), widgetName)

      source.connect(0, resize, match)
      resize.disconnectInput(match)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportError).not.toHaveBeenCalled()
    })

    it('cancels an unsent dynamic-combo grow when its added source is removed in the same tick', async () => {
      const { source, resize, doc, catalog, match } =
        registeredDynamicComboScenario()
      expect(
        applyMinted(
          doc,
          [
            {
              op: 'set_widget',
              node_id: resize.id,
              widget: 'resize_type',
              value: 'match size',
            },
          ],
          catalog,
        ),
      ).toEqual(['applied'])
      docInputNames = (nodeId) =>
        readDocSlotNames(doc, String(nodeId), 'inputs')
      docWidgetValue = (nodeId, widgetName) =>
        readDocWidgetValue(doc, String(nodeId), widgetName)

      const unsentSource = new TestSource()
      graph.add(unsentSource)
      unsentSource.connect(0, resize, match)
      graph.remove(unsentSource)
      await afterFlush()
      expect(minted).toEqual([])

      source.connect(0, resize, match)
      await afterFlush()
      expect(minted).toEqual([
        expect.objectContaining({
          op: 'connect',
          from_node: source.id,
          to_slot: null,
          grow: { name: 'resize_type.match', type: 'IMAGE,MASK' },
        }),
      ])
      expect(reportError).not.toHaveBeenCalled()
    })

    it('keeps an autogrow edit off an in-flight dynamic-combo grow on the same node', async () => {
      const { source, resize, doc, catalog, match } =
        registeredDynamicComboScenario()
      expect(
        applyMinted(
          doc,
          [
            {
              op: 'set_widget',
              node_id: resize.id,
              widget: 'resize_type',
              value: 'match size',
            },
          ],
          catalog,
        ),
      ).toEqual(['applied'])
      docInputNames = (nodeId) =>
        readDocSlotNames(doc, String(nodeId), 'inputs')
      docWidgetValue = (nodeId, widgetName) =>
        readDocWidgetValue(doc, String(nodeId), widgetName)

      source.connect(0, resize, match)
      await afterFlush()
      source.connect(0, resize, resize.findInputSlot('images.image_1'))
      await afterFlush()
      source.connect(0, resize, resize.findInputSlot('images.image_2'))
      await afterFlush()
      resize.disconnectInput(resize.findInputSlot('images.image_2'))
      await afterFlush()
      expect(applyMinted(doc, minted, catalog)).toEqual([
        'applied',
        'applied',
        'applied',
      ])
      minted.length = 0
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
      await afterFlush()
      expect(applyMinted(doc, minted, catalog, 2)).toEqual(['applied'])

      expect(docInputs(doc, resize.id, catalog)).toEqual([
        { name: 'resize_type.multiplier', link: null },
        { name: 'resize_type', link: null },
        { name: 'images', link: null },
        {
          name: 'images.image_1',
          link: resize.inputs[resize.findInputSlot('images.image_1')].link,
        },
        { name: 'resize_type.match', link: resize.inputs[match].link },
        { name: 'images.image_2', link: null },
      ])
    })

    it('drops a deferred dynamic-combo operation when its grow never lands', async () => {
      const { source, resize, doc, catalog, match } =
        registeredDynamicComboScenario()
      expect(
        applyMinted(
          doc,
          [
            {
              op: 'set_widget',
              node_id: resize.id,
              widget: 'resize_type',
              value: 'match size',
            },
          ],
          catalog,
        ),
      ).toEqual(['applied'])
      docInputNames = (nodeId) =>
        readDocSlotNames(doc, String(nodeId), 'inputs')
      docWidgetValue = (nodeId, widgetName) =>
        readDocWidgetValue(doc, String(nodeId), widgetName)

      source.connect(0, resize, match)
      await afterFlush()
      minted.length = 0
      resize.disconnectInput(match)
      await afterFlush()

      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_CATCH_UP_DEADLINE_MS)

      expect(minted).toEqual([])
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_crdt_link_slot_not_in_doc',
          context: expect.objectContaining({
            nodeId: resize.id,
            input: 'resize_type.match',
            operations: ['disconnect'],
          }),
        }),
      )

      source.connect(0, resize, match)
      await afterFlush()
      expect(minted).toEqual([
        expect.objectContaining({
          op: 'connect',
          to_node: resize.id,
          to_slot: null,
          grow: { name: 'resize_type.match', type: 'IMAGE,MASK' },
        }),
      ])
    })

    it.for([
      {
        removal: 'a live removal',
        remove: async (node: LGraphNode) => graph.remove(node),
      },
      {
        removal: 'an undo/redo restore',
        remove: async (node: LGraphNode) => {
          const previous = await workflowJson(graph)
          withGraphIntentSource('load', () => graph.remove(node))
          emitGraphRestored({
            workflow: boundWorkflow,
            graph,
            previous,
            next: await workflowJson(graph),
          })
        },
      },
    ])(
      'drops pending dynamic-combo state when $removal removes its node',
      async ({ remove }) => {
        const { source, resize, doc, catalog, match } =
          registeredDynamicComboScenario()
        expect(
          applyMinted(
            doc,
            [
              {
                op: 'set_widget',
                node_id: resize.id,
                widget: 'resize_type',
                value: 'match size',
              },
            ],
            catalog,
          ),
        ).toEqual(['applied'])
        docInputNames = (nodeId) =>
          readDocSlotNames(doc, String(nodeId), 'inputs')
        docWidgetValue = (nodeId, widgetName) =>
          readDocWidgetValue(doc, String(nodeId), widgetName)

        source.connect(0, resize, match)
        await afterFlush()
        minted.length = 0
        resize.disconnectInput(match)
        await remove(resize)
        await afterFlush()
        expect(minted).toEqual([
          expect.objectContaining({ op: 'delete_node', node_id: resize.id }),
        ])
        minted.length = 0

        await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_CATCH_UP_DEADLINE_MS)

        expect(minted).toEqual([])
        expect(reportError).not.toHaveBeenCalled()
      },
    )
  })

  it('mints a live subgraph-interior widget write with the subgraph-node path', async () => {
    const subgraph = createTestSubgraph({ rootGraph: graph })
    const host = createTestSubgraphNode(subgraph)
    const interior = new TestSource()
    withGraphIntentSource('load', () => {
      graph.add(host)
      subgraph.add(interior)
    })
    interior.widgets![0].value = 3
    await afterFlush()

    expect(minted).toEqual([
      {
        op: 'set_widget',
        node_id: interior.id,
        widget: 'steps',
        value: 3,
        path: [String(host.id), String(interior.id)],
        inner_widget: 'steps',
      },
    ])
  })

  it('refuses an interior widget write on a definition with several instances', async () => {
    const subgraph = createTestSubgraph({ rootGraph: graph })
    graph.subgraphs.set(subgraph.id, subgraph)
    const first = createTestSubgraphNode(subgraph)
    const second = createTestSubgraphNode(subgraph)
    const interior = new TestSource()
    withGraphIntentSource('load', () => {
      graph.add(first)
      graph.add(second)
      subgraph.add(interior)
    })
    interior.widgets![0].value = 3
    await afterFlush()

    expect(minted).toEqual([])
    expect(reportedErrorTypes()).toEqual([
      'agent_crdt_unrepresentable_subgraph_set_widget',
    ])
    expect(refusals).toEqual([[interior.id, 'steps']])
  })

  it('restores the earliest value once when a refused widget is written twice', async () => {
    vi.useFakeTimers()
    try {
      const subgraph = createTestSubgraph({ rootGraph: graph })
      graph.subgraphs.set(subgraph.id, subgraph)
      const first = createTestSubgraphNode(subgraph)
      const second = createTestSubgraphNode(subgraph)
      const interior = new TestSource()
      withGraphIntentSource('load', () => {
        graph.add(first)
        graph.add(second)
        subgraph.add(interior)
      })
      const original = interior.widgets![0].value
      interior.widgets![0].value = 3
      interior.widgets![0].value = 4
      await vi.runAllTimersAsync()

      expect(interior.widgets![0].value).toBe(original)
    } finally {
      vi.useRealTimers()
    }
  })

  describe('a peer write between refused shared interior writes', () => {
    function sharedInterior(): TestSource {
      const subgraph = createTestSubgraph({ rootGraph: graph })
      graph.subgraphs.set(subgraph.id, subgraph)
      const first = createTestSubgraphNode(subgraph)
      const second = createTestSubgraphNode(subgraph)
      const interior = new TestSource()
      withGraphIntentSource('load', () => {
        graph.add(first)
        graph.add(second)
        subgraph.add(interior)
        interior.widgets![0].value = 20
      })
      return interior
    }

    it.for([
      { label: 'a different', second: 4 },
      { label: 'the same', second: 3 },
    ])(
      'keeps the peer value when $label refused value follows it',
      async ({ second }) => {
        vi.useFakeTimers()
        try {
          const interior = sharedInterior()
          interior.widgets![0].value = 3
          withGraphIntentSource('agent-remote', () => {
            interior.widgets![0].value = 30
          })
          interior.widgets![0].value = second
          await vi.runAllTimersAsync()

          expect(interior.widgets![0].value).toBe(30)
          expect(minted).toEqual([])
        } finally {
          vi.useRealTimers()
        }
      },
    )

    it('leaves the peer value alone when no refusal follows it', async () => {
      vi.useFakeTimers()
      try {
        const interior = sharedInterior()
        interior.widgets![0].value = 3
        withGraphIntentSource('agent-remote', () => {
          interior.widgets![0].value = 30
        })
        await vi.runAllTimersAsync()

        expect(interior.widgets![0].value).toBe(30)
      } finally {
        vi.useRealTimers()
      }
    })

    it('restores nothing once the minter detaches', async () => {
      vi.useFakeTimers()
      try {
        const interior = sharedInterior()
        interior.widgets![0].value = 3
        withGraphIntentSource('agent-remote', () => {
          interior.widgets![0].value = 30
        })
        interior.widgets![0].value = 4
        minter.detach()
        await vi.runAllTimersAsync()

        expect(interior.widgets![0].value).toBe(4)
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('a widget the document stores without names', () => {
    const AUDIO_CATALOG: WidgetCatalog = {
      types: {
        SaveAudioMP3: { widget_order: ['filename_prefix', 'quality'] },
      },
    }

    function widgetNode(
      type: string,
      widgets: Record<string, string>,
    ): LGraphNode {
      const node = new LGraphNode(type, type)
      node.serialize_widgets = true
      for (const [name, value] of Object.entries(widgets))
        node.addWidget('text', name, value, () => {})
      return node
    }

    function write(node: LGraphNode, name: string, value: string): void {
      const widget = node.widgets?.find((candidate) => candidate.name === name)
      assert.exists(widget)
      widget.value = value
    }

    function read(node: LGraphNode, name: string): unknown {
      return node.widgets?.find((candidate) => candidate.name === name)?.value
    }

    function bindDoc(adjust: (workflow: WorkflowJSON) => void = () => {}) {
      const workflow = graph.serialize() as unknown as WorkflowJSON
      adjust(workflow)
      const doc = mint(workflow, AUDIO_CATALOG)
      onTestFinished(() => doc.destroy())
      docStoresOpaquely = (nodeId, definitionId) =>
        docStoresWidgetsOpaquely(doc, String(nodeId), definitionId)
      return doc
    }

    function load(...nodes: LGraphNode[]): void {
      withGraphIntentSource('load', () => {
        for (const node of nodes) graph.add(node)
      })
    }

    beforeEach(() => {
      vi.useFakeTimers()
    })

    it('keeps the other edits of the batch when a primitive value is refused', async () => {
      const primitive = widgetNode('PrimitiveNode', { value: 'audio/old' })
      const save = widgetNode('SaveAudioMP3', {
        filename_prefix: 'audio/old',
        quality: 'V0',
      })
      load(primitive, save)
      const doc = bindDoc()

      write(primitive, 'value', 'audio/new')
      write(save, 'quality', '320k')
      await vi.runAllTimersAsync()

      expect(minted).toEqual([
        {
          op: 'set_widget',
          node_id: save.id,
          widget: 'quality',
          value: '320k',
        },
      ])
      expect(applyOutcomes(doc, minted, AUDIO_CATALOG)).toEqual([
        expect.objectContaining({ outcome: 'applied' }),
      ])
      expect(refusals).toEqual([[primitive.id, 'value']])
      expect(read(primitive, 'value')).toBe('audio/old')
      expect(read(save, 'quality')).toBe('320k')
    })

    function connectedPrimitive(target: LGraphNode, name: string): LGraphNode {
      LiteGraph.registerNodeType('PrimitiveNode', PrimitiveNode)
      const primitive = LiteGraph.createNode('PrimitiveNode')
      assert.exists(primitive)
      app.canvas = fromPartial({ graph_mouse: [0, 0] })
      target.addInput(name, 'STRING').widget = {
        name,
        [GET_CONFIG]: () => ['STRING', {}],
      }
      load(target, primitive)
      withGraphIntentSource('load', () => primitive.connect(0, target, 0))
      return primitive
    }

    it('puts a connected primitive, its target and the document back together', async () => {
      const save = widgetNode('SaveAudioMP3', {
        filename_prefix: 'audio/old',
        quality: 'V0',
      })
      const primitive = connectedPrimitive(save, 'filename_prefix')
      const doc = bindDoc()

      setNodeWidgetValue(primitive, 'value', 'audio/new')
      expect(read(save, 'filename_prefix')).toBe('audio/new')
      write(save, 'quality', '320k')
      await vi.runAllTimersAsync()

      const outcomes = minted.flatMap((operation, index) =>
        applyMinted(doc, [operation], AUDIO_CATALOG, index + 1),
      )
      expect(new Set(outcomes)).toEqual(new Set(['applied']))
      expect(read(primitive, 'value')).toBe('audio/old')
      expect(read(save, 'filename_prefix')).toBe('audio/old')
      expect(readDocWidgetValue(doc, String(save.id), 'filename_prefix')).toBe(
        'audio/old',
      )
      expect(readDocWidgetValue(doc, String(save.id), 'quality')).toBe('320k')
      expect(refusals).toEqual([[primitive.id, 'value']])
    })

    it('puts a connected primitive and a refused target back without sending either', async () => {
      const custom = widgetNode('UncataloguedCustomNode', { prompt: 'old' })
      const primitive = connectedPrimitive(custom, 'prompt')
      bindDoc()

      setNodeWidgetValue(primitive, 'value', 'new')
      await vi.runAllTimersAsync()

      expect(minted).toEqual([])
      expect(read(primitive, 'value')).toBe('old')
      expect(read(custom, 'prompt')).toBe('old')
      expect(refusals).toEqual([
        [primitive.id, 'value'],
        [custom.id, 'prompt'],
      ])
    })

    it('refuses every unnamed write of a batch, whatever its class', async () => {
      const primitive = widgetNode('PrimitiveNode', { value: 'a' })
      const custom = widgetNode('UncataloguedCustomNode', { prompt: 'b' })
      const save = widgetNode('SaveAudioMP3', {
        filename_prefix: 'c',
        quality: 'V0',
      })
      load(primitive, custom, save)
      bindDoc()

      write(primitive, 'value', 'a2')
      write(custom, 'prompt', 'b2')
      write(save, 'filename_prefix', 'c2')
      await vi.runAllTimersAsync()

      expect(minted).toEqual([
        expect.objectContaining({ node_id: save.id, value: 'c2' }),
      ])
      expect(refusals).toEqual([
        [primitive.id, 'value'],
        [custom.id, 'prompt'],
      ])
    })

    it('still sends a write to an uncatalogued node that declares its widget names', async () => {
      const custom = widgetNode('UncataloguedCustomNode', { prompt: 'b' })
      load(custom)
      const doc = bindDoc(({ nodes }) => {
        Object.assign(nodes[0], {
          widgets_values: { prompt: 'b' },
          widgets_values_form: { order: ['prompt'] },
        })
      })

      write(custom, 'prompt', 'b2')
      await vi.runAllTimersAsync()

      expect(applyOutcomes(doc, minted, AUDIO_CATALOG)).toEqual([
        expect.objectContaining({ outcome: 'applied' }),
      ])
      expect(refusals).toEqual([])
    })

    it('refuses only the unnamed write inside a subgraph', async () => {
      const subgraph = createTestSubgraph({ rootGraph: graph })
      graph.subgraphs.set(subgraph.id, subgraph)
      const host = createTestSubgraphNode(subgraph)
      const primitive = widgetNode('PrimitiveNode', { value: 'a' })
      const save = widgetNode('SaveAudioMP3', {
        filename_prefix: 'c',
        quality: 'V0',
      })
      withGraphIntentSource('load', () => {
        graph.add(host)
        subgraph.add(primitive)
        subgraph.add(save)
      })
      bindDoc()

      write(primitive, 'value', 'a2')
      write(save, 'quality', '320k')
      await vi.runAllTimersAsync()

      expect(minted).toEqual([
        expect.objectContaining({
          path: [String(host.id), String(save.id)],
          inner_widget: 'quality',
        }),
      ])
      expect(refusals).toEqual([[primitive.id, 'value']])
      expect(read(primitive, 'value')).toBe('a')
    })

    it('keeps an automatic value on the canvas without a notice', async () => {
      const primitive = widgetNode('PrimitiveNode', { value: 'a' })
      load(primitive)
      bindDoc()

      asAutomaticWidgetWrite(() => write(primitive, 'value', 'a2'))
      await vi.runAllTimersAsync()

      expect(minted).toEqual([])
      expect(refusals).toEqual([])
      expect(read(primitive, 'value')).toBe('a2')
    })

    it('reports a refused widget once, with its class and cause', async () => {
      const primitive = widgetNode('PrimitiveNode', { value: 'a' })
      load(primitive)
      bindDoc()

      write(primitive, 'value', 'a2')
      write(primitive, 'value', 'a3')
      await vi.runAllTimersAsync()

      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        new Error('agent_crdt_opaque_widget_write_refused'),
        expect.objectContaining({
          level: 'warning',
          tags: { widget_cause: 'no_node_def' },
          context: {
            nodeId: primitive.id,
            widget: 'value',
            classType: 'PrimitiveNode',
          },
        }),
      )
    })
  })

  it('reports but shows no notice when value control writes a shared interior widget', async () => {
    const subgraph = createTestSubgraph({ rootGraph: graph })
    graph.subgraphs.set(subgraph.id, subgraph)
    const first = createTestSubgraphNode(subgraph)
    const second = createTestSubgraphNode(subgraph)
    const interior = new TestSource()
    withGraphIntentSource('load', () => {
      graph.add(first)
      graph.add(second)
      subgraph.add(interior)
    })
    asAutomaticWidgetWrite(() => {
      interior.widgets![0].value = 3
    })
    await afterFlush()

    expect(minted).toEqual([])
    expect(reportedErrorTypes()).toEqual([
      'agent_crdt_unrepresentable_subgraph_set_widget',
    ])
    expect(refusals).toEqual([])
  })

  function seedPromotedHost(hostWidgetValues?: unknown[]) {
    const subgraph = createTestSubgraph({
      rootGraph: graph,
      inputs: [
        { name: 'prefix', type: 'STRING' },
        { name: 'text', type: 'STRING' },
      ],
    })
    graph.subgraphs.set(subgraph.id, subgraph)
    const host = createTestSubgraphNode(subgraph)
    const [prefixInput, textInput] = subgraph.inputs
    withGraphIntentSource('load', () => {
      graph.add(host)
      for (const input of [prefixInput, textInput]) {
        const interior = LiteGraph.createNode('TestPrompt')
        assert.exists(interior)
        subgraph.add(interior)
        input.connect(interior.inputs[0], interior)
      }
    })
    const serialized = graph.serialize() as unknown as WorkflowJSON
    if (hostWidgetValues) {
      const hostNode = serialized.nodes.find(
        (node) => String(node.id) === String(host.id),
      )
      assert.exists(hostNode)
      hostNode.widgets_values = hostWidgetValues
    }
    const doc = mint(serialized, CATALOG)
    seededPromotedDocs.add(doc)
    docPromotedWidgets = (nodeId) => readDocPromotedWidgets(doc, String(nodeId))
    return { host, doc }
  }

  it('keeps a prompt-only legacy host input local without a refusal', async () => {
    const { host } = seedPromotedHost()
    const input = host.addInput('prompt', 'INT')
    input.widget = { name: 'prompt' }
    const prompt = host.addWidget('number', 'prompt', 7, () => {})
    prompt.serialize = false
    prompt.options.serialize = true

    prompt.value = 8
    await afterFlush()

    expect(minted).toEqual([])
    expect(refusals).toEqual([])
  })

  it('3KB: grows a promoted input the subgraph host doc lacks as a promoted claim', async () => {
    const { host, doc } = seedPromotedHost()
    expect(host.inputs[1].widget).toEqual({ name: 'text' })
    const source = new LGraphNode('Text Source')
    source.addOutput('STRING', 'STRING')
    withGraphIntentSource('load', () => graph.add(source))
    docInputNames = (nodeId) => (nodeId === host.id ? [] : null)

    const link = source.connect(0, host, 1)
    assert.exists(link)
    await afterFlush()

    expect(minted).toEqual([
      expect.objectContaining({
        op: 'connect',
        link_id: link.id,
        to_node: host.id,
        to_slot: null,
        grow: { name: 'text', type: 'STRING', widget: 'text', promoted: true },
      }),
    ])
    expect(reportError).not.toHaveBeenCalled()
    doc.destroy()
  })

  it('PM-1995: mints a promoted host write the doc host accepts', async () => {
    const { host, doc } = seedPromotedHost()
    expect(host.inputs.map((input) => input.name)).toEqual(['prefix', 'text'])

    host.widgets[1].value = 'a prompt pasted while the agent panel is open'
    await afterFlush()

    expect(minted).toEqual([
      {
        op: 'set_widget',
        node_id: host.id,
        widget: 'text',
        value: 'a prompt pasted while the agent panel is open',
        promoted: {
          value_index: 1,
          instance_path: [String(host.id)],
          host_widgets_values: ['an interior default', undefined],
        },
      },
    ])
    const [write] = minted
    assert(write.op === 'set_widget' && write.path == null)
    const { promoted: _dropped, ...named } = write
    expect(applyOutcomes(doc, [named])).toEqual([
      expect.objectContaining({
        outcome: 'rejected',
        reason: expect.objectContaining({ code: 'opaque_widgets' }),
      }),
    ])

    expect(applyMinted(doc, minted)).toEqual(['applied'])
    expect(
      project(doc, CATALOG).nodes.find(
        (node) => String(node.id) === String(host.id),
      )?.widgets_values,
    ).toEqual([
      'an interior default',
      'a prompt pasted while the agent panel is open',
    ])
    doc.destroy()
  })

  it('keeps a large promoted host write inside the cost budget by leaving the edited value out of the host array', async () => {
    const { host, doc } = seedPromotedHost()
    const counterfactualDoc = mintDocFrom(graph)
    seededPromotedDocs.add(counterfactualDoc)
    const pasted = 'c'.repeat(140_000)

    host.widgets[1].value = pasted
    await afterFlush()

    expect(minted).toHaveLength(1)
    const [write] = minted
    assert(write.op === 'set_widget' && write.path == null)
    expect(write.promoted?.host_widgets_values).toEqual([
      'an interior default',
      undefined,
    ])
    expect(applyMinted(doc, minted)).toEqual(['applied'])
    expect(
      project(doc, CATALOG).nodes.find(
        (node) => String(node.id) === String(host.id),
      )?.widgets_values,
    ).toEqual(['an interior default', pasted])
    expect(
      applyMinted(counterfactualDoc, [
        {
          ...write,
          promoted: {
            ...write.promoted,
            host_widgets_values: ['an interior default', pasted],
          },
        } as GraphOperation,
      ]),
    ).toEqual(['rejected'])

    doc.destroy()
    counterfactualDoc.destroy()
  })

  it('builds the array from the host values when the document holds none', async () => {
    const { host, doc } = seedPromotedHost([])

    host.widgets[1].value = 'pasted'
    await afterFlush()

    expect(minted).toEqual([
      expect.objectContaining({
        promoted: {
          value_index: 1,
          instance_path: [String(host.id)],
          host_widgets_values: ['an interior default', undefined],
        },
      }),
    ])
    expect(applyMinted(doc, minted)).toEqual(['applied'])
    expect(
      project(doc, CATALOG).nodes.find(
        (node) => String(node.id) === String(host.id),
      )?.widgets_values,
    ).toEqual(['an interior default', 'pasted'])
    doc.destroy()
  })

  it.for([
    { name: 'outnumbers', stored: ['first', 'second', 'extra'] },
    { name: 'undercounts', stored: ['only'] },
  ])(
    'refuses a document whose stored array $name its matching promoted names',
    async ({ stored }) => {
      const { host, doc } = seedPromotedHost(stored)
      expect(readDocPromotedWidgets(doc, String(host.id))).toMatchObject({
        valueCount: stored.length,
        promotedNames: ['prefix', 'text'],
      })

      host.widgets[1].value = 'pasted'
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_crdt_promoted_widget_order_drift',
        }),
      )
      doc.destroy()
    },
  )

  it.for([
    {
      name: 'sizes its array for a different set of widgets',
      doc: {
        valueCount: 3,
        declaredNames: [],
        promotedNames: ['prefix', 'text', 'other'],
      },
    },
    {
      name: 'declares the promoted widgets in another order',
      doc: {
        valueCount: 2,
        declaredNames: ['text', 'clip', 'prefix'],
        promotedNames: ['text', 'prefix'],
      },
    },
    {
      name: 'stores another same-size promoted widget sequence',
      doc: {
        valueCount: 2,
        declaredNames: ['prefix', 'clip', 'text'],
        promotedNames: ['prefix', 'clip'],
      },
    },
    {
      name: 'cannot read the promoted widget sequence',
      doc: { valueCount: 2, declaredNames: [], promotedNames: null },
    },
    {
      name: 'cannot read the stored widget array',
      doc: { valueCount: null, declaredNames: [], promotedNames: null },
    },
  ])(
    'keeps the refusal rather than misplacing a value when the document $name',
    async ({ doc: docWidgets }) => {
      const { host, doc } = seedPromotedHost()
      docPromotedWidgets = () => docWidgets

      host.widgets[1].value = 'pasted'
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_crdt_promoted_widget_order_drift',
        }),
      )
      doc.destroy()
    },
  )

  describe('FRONT-5492: after a promoted interior is deleted', () => {
    function deletePromotedInterior(
      host: ReturnType<typeof createTestSubgraphNode>,
      index = 0,
    ): GraphOperation {
      const input = host.subgraph.inputs[index]
      const linkIds = [...input.linkIds]
      const interior = host.subgraph.getLink(linkIds[0])?.target_id
      assert.exists(interior)
      const node = host.subgraph.getNodeById(interior)
      assert.exists(node)
      withGraphIntentSource('load', () => host.subgraph.remove(node))
      expect(input.linkIds).toEqual([])
      return {
        op: 'delete_node',
        path: [String(host.id)],
        node_id: interior,
        removed_links: linkIds,
      }
    }

    it('refuses to skip a name shared with a linked declaration', async () => {
      const { host, doc } = seedPromotedHost(['stale prompt', 'before'])
      const deletion = deletePromotedInterior(host)
      expect(applyMinted(doc, [deletion])).toEqual(['applied'])
      withGraphIntentSource('load', () => {
        host.subgraph.addInput('prefix', 'STRING')
        const sink = new LGraphNode('Sink')
        const target = sink.addInput('input', 'STRING')
        host.subgraph.add(sink)
        host.subgraph.inputs.at(-1)!.connect(target, sink)
      })
      await afterFlush()
      minted.length = 0
      host.widgets.find((widget) => widget.name === 'text')!.value = 'after'
      await afterFlush()
      expect(minted).toEqual([])
      doc.destroy()
    })

    it('keeps the full document width when the last prompt was deleted', async () => {
      const { host, doc } = seedPromotedHost(['before', 'stale prompt'])
      const deletion = deletePromotedInterior(host, 1)
      expect(applyMinted(doc, [deletion])).toEqual(['applied'])
      await afterFlush()
      minted.length = 0
      host.widgets.find((widget) => widget.name === 'prefix')!.value = 'after'
      await afterFlush()

      expect(minted[0]).toMatchObject({
        promoted: {
          value_index: 0,
          host_widgets_values: [undefined, undefined],
        },
      })
      expect(applyMinted(doc, minted)).toEqual(['applied'])
      expect(
        project(doc, CATALOG).nodes.find(
          (node) => String(node.id) === String(host.id),
        )?.widgets_values,
      ).toEqual(['after', 'stale prompt'])
      doc.destroy()
    })

    it('addresses the document slot past the stale prompt both sides hold unbacked', async () => {
      const { host, doc } = seedPromotedHost(['stale prompt', 'before'])
      const deletion = deletePromotedInterior(host)
      expect(applyMinted(doc, [deletion])).toEqual(['applied'])
      await afterFlush()
      expect(promotedHostInputs(host).map(({ input }) => input.name)).toEqual([
        'text',
      ])
      minted.length = 0

      host.widgets.find((widget) => widget.name === 'text')!.value = 'after'
      await afterFlush()

      expect(refusals).toEqual([])
      expect(minted).toEqual([
        expect.objectContaining({
          widget: 'text',
          value: 'after',
          promoted: {
            value_index: 1,
            instance_path: [String(host.id)],
            host_widgets_values: [undefined, undefined],
          },
        }),
      ])
      expect(applyMinted(doc, minted)).toEqual(['applied'])
      expect(
        project(doc, CATALOG).nodes.find(
          (node) => String(node.id) === String(host.id),
        )?.widgets_values,
      ).toEqual(['stale prompt', 'after'])
      doc.destroy()
    })

    it('refuses when the document still links the input the live host dropped', async () => {
      const { host, doc } = seedPromotedHost(['kept prompt', 'before'])
      deletePromotedInterior(host)
      await afterFlush()
      minted.length = 0

      host.widgets.find((widget) => widget.name === 'text')!.value = 'after'
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_crdt_promoted_widget_order_drift',
        }),
      )
      doc.destroy()
    })

    it.for([
      {
        name: 'an unrelated document input precedes the surviving widget',
        unbackedNames: ['other'],
        promotedNames: ['other', 'text'],
      },
      {
        name: 'a second copy of the surviving widget makes its slot ambiguous',
        unbackedNames: ['prefix'],
        promotedNames: ['prefix', 'text', 'text'],
        valueCount: 3,
      },
      {
        name: 'the stale name is not unbacked in the document',
        unbackedNames: [],
        promotedNames: ['prefix', 'text'],
      },
      {
        name: 'the array is not sized by the document names',
        unbackedNames: ['prefix'],
        promotedNames: ['prefix', 'text'],
        valueCount: 3,
      },
      {
        name: 'the live name is missing from the document names',
        unbackedNames: ['prefix'],
        promotedNames: ['prefix', 'other'],
      },
    ])(
      'refuses when $name',
      async ({ unbackedNames, promotedNames, valueCount = 2 }) => {
        const { host, doc } = seedPromotedHost(['stale prompt', 'before'])
        deletePromotedInterior(host)
        await afterFlush()
        minted.length = 0
        docPromotedWidgets = () => ({
          valueCount,
          declaredNames: ['prefix', 'text'],
          promotedNames,
          unbackedNames,
        })

        host.widgets.find((widget) => widget.name === 'text')!.value = 'after'
        await afterFlush()

        expect(minted).toEqual([])
        expect(reportError).toHaveBeenCalledWith(
          expect.any(Error),
          expect.objectContaining({
            errorType: 'agent_crdt_promoted_widget_order_drift',
          }),
        )
        doc.destroy()
      },
    )
  })

  it('drops a drifted host write without poisoning its same-tick batch', async () => {
    const source = new TestSource()
    withGraphIntentSource('load', () => graph.add(source))
    const { host, doc } = seedPromotedHost()
    docPromotedWidgets = () => ({
      valueCount: 2,
      declaredNames: ['text', 'prefix'],
      promotedNames: ['text', 'prefix'],
    })

    host.widgets[1].value = 'misplaced'
    source.widgets![0].value = 42
    await afterFlush()

    expect(minted).toEqual([
      {
        op: 'set_widget',
        node_id: source.id,
        widget: 'steps',
        value: 42,
      },
    ])
    expect(applyMinted(doc, minted)).toEqual(['applied'])
    doc.destroy()
  })

  it('drops an unpromoted host widget without poisoning its same-tick batch', async () => {
    const source = new TestSource()
    withGraphIntentSource('load', () => graph.add(source))
    const { host, doc } = seedPromotedHost()
    const extra = host.addWidget('text', 'extra', 'before', () => {})

    extra.value = 'after'
    source.widgets![0].value = 42
    await afterFlush()

    expect(minted).toEqual([
      {
        op: 'set_widget',
        node_id: source.id,
        widget: 'steps',
        value: 42,
      },
    ])
    expect(applyMinted(doc, minted)).toEqual(['applied'])
    doc.destroy()
  })

  it('seeds an unset sibling exactly as serializing the host would', async () => {
    const { host, doc } = seedPromotedHost([])
    host.widgets[0].value = undefined
    await afterFlush()
    minted.length = 0

    host.widgets[1].value = 'pasted'
    await afterFlush()

    const [write] = minted
    assert(write.op === 'set_widget' && write.path == null)
    expect(write.promoted?.host_widgets_values).toEqual(
      host
        .serialize()
        .widgets_values?.map((value, index) =>
          index === write.promoted?.value_index ? undefined : value,
        ),
    )

    // Over the wire, where an unset sibling becomes the same `null` a saved
    // workflow carries for it (`widgetValueNullContract`).
    const overTheWire = JSON.parse(JSON.stringify(minted)) as GraphOperation[]
    expect(applyMinted(doc, overTheWire)).toEqual(['applied'])
    expect(
      project(doc, CATALOG).nodes.find(
        (node) => String(node.id) === String(host.id),
      )?.widgets_values,
    ).toEqual([null, 'pasted'])
    doc.destroy()
  })

  it.for([
    {
      name: 'an unpromoted host widget',
      errorType: 'agent_crdt_promoted_widget_not_promoted',
      widgetName: 'extra',
      act: (host: ReturnType<typeof createTestSubgraphNode>) => {
        host.addWidget('text', 'extra', 'before', () => {}).value = 'after'
      },
    },
    {
      name: 'a drifted host layout',
      errorType: 'agent_crdt_promoted_widget_order_drift',
      widgetName: 'text',
      act: (host: ReturnType<typeof createTestSubgraphNode>) => {
        docPromotedWidgets = () => ({
          valueCount: 2,
          declaredNames: ['text', 'prefix'],
          promotedNames: ['text', 'prefix'],
        })
        host.widgets[1].value = 'misplaced'
      },
    },
  ])(
    'reports and notifies a refused write to $name',
    async ({ errorType, widgetName, act }) => {
      const { host, doc } = seedPromotedHost()

      act(host)
      await afterFlush()

      expect(minted).toEqual([])
      expect(refusals).toEqual([[host.id, widgetName]])
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({ errorType }),
      )
      doc.destroy()
    },
  )

  describe('a link edit deferred until the document learns a grown input', () => {
    const IMAGE_3 = `${IMAGES_GROUP}.image_3`

    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
    })

    async function sentGrow() {
      const sources = [new TestSource(), new TestSource(), new TestSource()]
      const sink = new TestAutogrowSink()
      withGraphIntentSource('load', () => {
        for (const source of sources) graph.add(source)
        graph.add(sink)
        sources[0].connect(0, sink, 1)
      })
      const doc = mintDocFrom(graph)
      docInputNames = (nodeId) =>
        readDocSlotNames(doc, String(nodeId), 'inputs')
      sources[1].connect(0, sink, 2)
      await afterFlush()
      expect(applyMinted(doc, minted)).toEqual(['applied'])
      minted.length = 0
      sources[2].connect(0, sink, 3)
      await afterFlush()
      expect(minted).toEqual([
        expect.objectContaining({ op: 'connect', grow: expect.anything() }),
      ])
      const grow = [...minted]
      minted.length = 0
      return { sources, sink, doc, grow }
    }

    it('reports the input only while an edit on it waits for the grown slot', async () => {
      const { sources, sink, doc, grow } = await sentGrow()
      const defers = (graphId: string = graph.id) =>
        minter.defersLinkIntent(graphId, sink.id, IMAGE_3, 3)
      expect(defers()).toBe(false)

      sources[0].connect(0, sink, 3)
      await afterFlush()
      expect(minted).toEqual([])
      expect(defers()).toBe(true)
      expect(defers('another-root-graph')).toBe(false)
      expect(minter.defersLinkIntent(graph.id, sink.id, 'image_1', 1)).toBe(
        false,
      )

      expect(applyMinted(doc, grow)).toEqual(['applied'])
      expect(defers()).toBe(true)

      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
      expect(defers()).toBe(false)
      expect(minted).toContainEqual(
        expect.objectContaining({
          op: 'connect',
          from_node: sources[0].id,
          to_slot: 3,
        }),
      )
      expect(endedLinkIntents).toEqual([])
      doc.destroy()
    })

    it('announces a deferred edit dropped because the grow never landed', async () => {
      const { sources, sink, doc } = await sentGrow()
      sources[0].connect(0, sink, 3)
      await afterFlush()
      expect(minter.defersLinkIntent(graph.id, sink.id, IMAGE_3, 3)).toBe(true)

      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_CATCH_UP_DEADLINE_MS)

      expect(minter.defersLinkIntent(graph.id, sink.id, IMAGE_3, 3)).toBe(false)
      expect(minted).toEqual([])
      expect(endedLinkIntents).toEqual([
        { rootGraphId, nodeId: String(sink.id), inputName: IMAGE_3 },
      ])
      doc.destroy()
    })

    it('announces a released edit that mints nothing', async () => {
      const { sink, doc, grow } = await sentGrow()
      sink.disconnectInput(3)
      await afterFlush()
      expect(minter.defersLinkIntent(graph.id, sink.id, IMAGE_3, 3)).toBe(true)

      expect(applyMinted(doc, grow)).toEqual(['applied'])
      let released = false
      docInputNames = (nodeId) => {
        const names = readDocSlotNames(doc, String(nodeId), 'inputs')
        if (!released || names === null) {
          released = names?.includes(IMAGE_3) ?? false
          return names
        }
        return names.filter((name) => name !== IMAGE_3)
      }
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)

      expect(minter.defersLinkIntent(graph.id, sink.id, IMAGE_3, 3)).toBe(false)
      expect(minted).toEqual([])
      expect(endedLinkIntents).toEqual([
        { rootGraphId, nodeId: String(sink.id), inputName: IMAGE_3 },
      ])
      doc.destroy()
    })
  })

  // Raised in https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5059431166
  describe('a deferred link edit on an empty-named input beside an unnamed one', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
    })

    async function deferredOnGrownInput() {
      const sources = [new TestSource(), new TestSource(), new TestSource()]
      const sink = new TestEmptyNamedSink()
      withGraphIntentSource('load', () => {
        for (const source of sources) graph.add(source)
        graph.add(sink)
        sources[0].connect(0, sink, 0)
      })
      let sinkInputs: (string | undefined)[] = [undefined]
      docInputNames = (nodeId) =>
        String(nodeId) === String(sink.id) ? sinkInputs : []
      sources[1].connect(0, sink, 1)
      await afterFlush()
      expect(minted).toEqual([
        expect.objectContaining({ op: 'connect', grow: expect.anything() }),
      ])
      const growId = String(sink.inputs[1].link)
      deps.docGrowSlot = (_node, id) => (id === growId ? 1 : undefined)
      minted.length = 0
      sources[2].connect(0, sink, 1)
      await afterFlush()
      expect(minted).toEqual([])
      return {
        sources,
        sink,
        setDocumentInputs: (names: (string | undefined)[]) => {
          sinkInputs = names
        },
      }
    }

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5060180966
    it('follows a retained blank input and refuses the new occupant of its index', async () => {
      const { sink, sources } = await deferredOnGrownInput()
      sink.removeInput(0)
      sink.addInput('', '*', { widget: { name: '' } })
      expect(minter.defersLinkIntent(graph.id, sink.id, '', 0)).toBe(true)
      expect(minter.defersLinkIntent(graph.id, sink.id, '', 1)).toBe(false)
      sources[0].connect(0, sink, 0)
      await afterFlush()
      expect(minted).toEqual([])
    })

    it('does not transfer a removed blank input hold to its replacement', async () => {
      const { sink, setDocumentInputs } = await deferredOnGrownInput()
      sink.removeInput(1)
      sink.addInput('', '*', { widget: { name: '' } })
      expect(minter.defersLinkIntent(graph.id, sink.id, '', 1)).toBe(false)
      setDocumentInputs([undefined, ''])
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
      expect(minted).toEqual([])
    })

    it('keeps two pending blank grows separate after a shift', async () => {
      const { sink, sources, setDocumentInputs } = await deferredOnGrownInput()
      sink.removeInput(0)
      sink.addInput('', '*', { widget: { name: '' } })
      sources[1].connect(0, sink, 1)
      await afterFlush()
      expect(minted).toEqual([
        expect.objectContaining({ op: 'connect', grow: expect.anything() }),
      ])
      sources[2].connect(0, sink, 1)
      await afterFlush()
      expect(minter.defersLinkIntent(graph.id, sink.id, '', 0)).toBe(true)
      expect(minter.defersLinkIntent(graph.id, sink.id, '', 1)).toBe(true)
      setDocumentInputs([undefined, ''])
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
      expect(minter.defersLinkIntent(graph.id, sink.id, '', 0)).toBe(false)
      expect(minter.defersLinkIntent(graph.id, sink.id, '', 1)).toBe(true)
      expect(minted).toContainEqual(
        expect.objectContaining({
          op: 'connect',
          from_node: sources[2].id,
          to_slot: 1,
        }),
      )
    })

    it('holds only the grown input, not the unnamed input before it', async () => {
      const { sink } = await deferredOnGrownInput()

      expect(minter.defersLinkIntent(graph.id, sink.id, '', 1)).toBe(true)
      expect(minter.defersLinkIntent(graph.id, sink.id, '', 0)).toBe(false)
    })

    it('waits for the grown input rather than an empty name the document already shows', async () => {
      const { sources, sink, setDocumentInputs } = await deferredOnGrownInput()

      // The document now names the first input '', but has not grown.
      setDocumentInputs([''])
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
      expect(minted).toEqual([])
      expect(minter.defersLinkIntent(graph.id, sink.id, '', 1)).toBe(true)

      setDocumentInputs(['', ''])
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
      expect(minter.defersLinkIntent(graph.id, sink.id, '', 1)).toBe(false)
      expect(minted).toContainEqual(
        expect.objectContaining({
          op: 'connect',
          from_node: sources[2].id,
          to_node: sink.id,
          to_slot: 1,
        }),
      )
    })
  })

  // Raised in https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#pullrequestreview-6513476386
  describe('a link edit after a custom node shifts its unnamed inputs', () => {
    const DOCUMENT_INPUTS = [undefined, '']

    function shiftedSink() {
      const sources = [new TestSource(), new TestSource()]
      const sink = new TestPlaceholderSink()
      withGraphIntentSource('load', () => {
        for (const source of sources) graph.add(source)
        graph.add(sink)
        sources[0].connect(0, sink, 1)
      })
      docInputNames = (nodeId) =>
        String(nodeId) === String(sink.id) ? DOCUMENT_INPUTS : []
      expect(placeholderInputSlot(sink, DOCUMENT_INPUTS, 1)).toBe(1)
      const surviving = sink.inputs[1]
      withGraphIntentSource('load', () => {
        sink.removeInput(0)
        sink.addInput('', '*')
      })
      expect(sink.inputs[0]).toBe(surviving)
      return { sources, sink }
    }

    it('addresses the surviving input by the document slot it came from', async () => {
      const { sources, sink } = shiftedSink()

      sources[1].connect(0, sink, 0)
      await afterFlush()

      expect(minted).toContainEqual(
        expect.objectContaining({
          op: 'connect',
          from_node: sources[1].id,
          to_node: sink.id,
          to_slot: 1,
        }),
      )
      expect(minted).not.toContainEqual(
        expect.objectContaining({ op: 'connect', to_slot: 0 }),
      )
    })

    it('does not send a cable on the appended input onto the surviving one', async () => {
      const { sources, sink } = shiftedSink()

      sources[1].connect(0, sink, 1)
      await afterFlush()

      expect(minted).not.toContainEqual(
        expect.objectContaining({ op: 'connect', from_node: sources[1].id }),
      )
    })
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5085307231
  describe('an undo of a cable on a blank input after a custom node shifts its inputs', () => {
    async function restoreThrough(change: () => void) {
      const previous = await workflowJson(graph)
      withGraphIntentSource('load', change)
      emitGraphRestored({
        workflow: boundWorkflow,
        graph,
        previous,
        next: await workflowJson(graph),
      })
    }

    function shiftedSinkWithCable() {
      const documentInputs = [undefined, '']
      const source = new TestSource()
      const sink = new TestPlaceholderSink()
      withGraphIntentSource('load', () => {
        graph.add(source)
        graph.add(sink)
      })
      docInputNames = (nodeId) =>
        String(nodeId) === String(sink.id) ? documentInputs : []
      expect(placeholderInputSlot(sink, documentInputs, 1)).toBe(1)
      withGraphIntentSource('load', () => {
        sink.removeInput(0)
        sink.addInput('', '*')
        source.connect(0, sink, 0)
      })
      const linkId = sink.inputs[0].link!
      deps.docGrowSlot = (nodeId, id) =>
        String(nodeId) === String(sink.id) && id === String(linkId)
          ? 1
          : undefined
      return { sink, linkId }
    }

    it('disconnects the document input that holds the link', async () => {
      const { sink, linkId } = shiftedSinkWithCable()

      await restoreThrough(() => sink.disconnectInput(0))
      await afterFlush()

      expect(minted).toContainEqual(
        expect.objectContaining({
          op: 'disconnect',
          link_id: linkId,
          to_slot: 1,
        }),
      )
      expect(minted).not.toContainEqual(
        expect.objectContaining({ op: 'disconnect', to_slot: 0 }),
      )
    })
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5087334597
  describe('an undo that rebuilds a node whose inputs shifted without a new undo step', () => {
    const DOCUMENT_INPUTS = [undefined, '']

    // The shift leaves the layout reading ['', ''], so the tracker keeps the
    // pre-shift state; the next edit pushes that same object for undo.
    async function shiftThenUnrelatedEdit() {
      const source = new TestSource()
      const sink = new TestPlaceholderSink()
      withGraphIntentSource('load', () => {
        graph.add(source)
        graph.add(sink)
      })
      docInputNames = (nodeId) =>
        String(nodeId) === String(sink.id) ? DOCUMENT_INPUTS : []
      expect(placeholderInputSlot(sink, DOCUMENT_INPUTS, 1)).toBe(1)
      const beforeShift = await workflowJson(graph)
      emitGraphStateCaptured({
        workflow: boundWorkflow,
        graph,
        state: beforeShift,
        previous: await workflowJson(graph),
      })
      withGraphIntentSource('load', () => {
        sink.removeInput(0)
        sink.addInput('', '*')
      })
      source.pos = [0, 600]
      const afterEdit = await workflowJson(graph)
      emitGraphStateCaptured({
        workflow: boundWorkflow,
        graph,
        state: afterEdit,
        previous: beforeShift,
      })
      return { source, sink, entry: beforeShift, previous: afterEdit }
    }

    async function undoRebuildingSink(
      sink: LGraphNode,
      entry: Awaited<ReturnType<typeof workflowJson>>,
      previous: Awaited<ReturnType<typeof workflowJson>>,
    ): Promise<LGraphNode> {
      const rebuilt = new TestPlaceholderSink()
      withGraphIntentSource('load', () => {
        graph.remove(sink)
        rebuilt.id = sink.id
        graph.add(rebuilt)
      })
      emitGraphRestored({
        workflow: boundWorkflow,
        graph,
        previous,
        next: await workflowJson(graph),
        entry,
      })
      return rebuilt
    }

    it('sends a local cable on the surviving input to document slot 1', async () => {
      const { source, sink, entry, previous } = await shiftThenUnrelatedEdit()
      const rebuilt = await undoRebuildingSink(sink, entry, previous)
      minted.length = 0

      source.connect(0, rebuilt, 0)
      await afterFlush()

      expect(minted).toContainEqual(
        expect.objectContaining({ op: 'connect', to_slot: 1 }),
      )
      expect(minted).not.toContainEqual(
        expect.objectContaining({ op: 'connect', to_slot: 0 }),
      )
    })

    it('leaves the appended input without a document slot', async () => {
      const { sink, entry, previous } = await shiftThenUnrelatedEdit()
      const rebuilt = await undoRebuildingSink(sink, entry, previous)

      expect(placeholderInputSlot(rebuilt, DOCUMENT_INPUTS, 1)).toBe(0)
      expect(placeholderInputSlot(rebuilt, DOCUMENT_INPUTS, 0)).toBe(-1)
    })
  })

  // Raised in https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5060415796
  describe('a disconnect queued before a custom node shifts its unnamed inputs', () => {
    const DOCUMENT_INPUTS = [undefined, '']

    function boundSink() {
      const source = new TestSource()
      const sink = new TestPlaceholderSink()
      withGraphIntentSource('load', () => {
        graph.add(source)
        graph.add(sink)
        source.connect(0, sink, 1)
      })
      docInputNames = (nodeId) =>
        String(nodeId) === String(sink.id) ? DOCUMENT_INPUTS : []
      expect(placeholderInputSlot(sink, DOCUMENT_INPUTS, 1)).toBe(1)
      return sink
    }

    it('disconnects the document input the captured input is bound to', async () => {
      const sink = boundSink()
      const disconnected = sink.inputs[1]

      sink.disconnectInput(1)
      withGraphIntentSource('load', () => {
        sink.removeInput(0)
        sink.addInput('', '*')
      })
      expect(sink.inputs[0]).toBe(disconnected)
      await afterFlush()

      expect(minted).toContainEqual(
        expect.objectContaining({ op: 'disconnect', to_slot: 1 }),
      )
    })

    it('refuses the disconnect when the captured input is gone at flush', async () => {
      const sink = boundSink()

      sink.disconnectInput(1)
      withGraphIntentSource('load', () => {
        sink.removeInput(1)
        sink.addInput('', '*')
      })
      await afterFlush()

      expect(minted).not.toContainEqual(
        expect.objectContaining({ op: 'disconnect' }),
      )
    })
  })

  // Raised in https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5060415792
  describe('a named input a custom node replaces beside an unnamed one', () => {
    function boundNamedSink(documentInputs: (string | undefined)[]) {
      const sink = new LGraphNode('Test Named Sink')
      for (const name of documentInputs) sink.addInput(name ?? '', '*')
      withGraphIntentSource('load', () => graph.add(sink))
      for (const [slot] of documentInputs.entries())
        expect(placeholderInputSlot(sink, documentInputs, slot)).toBe(slot)
      return sink
    }

    it('resolves the replacement that carries the same unique name', () => {
      const documentInputs = [undefined, 'image']
      const sink = boundNamedSink(documentInputs)
      sink.removeInput(1)
      sink.addInput('mask', '*')
      sink.addInput('image', '*')

      expect(placeholderInputSlot(sink, documentInputs, 1)).toBe(2)
      expect(placeholderInputSlot(sink, documentInputs, 0)).toBe(0)
    })

    it('does not guess between replacements for a name the document repeats', () => {
      const documentInputs = [undefined, 'image', 'image']
      const sink = boundNamedSink(documentInputs)
      sink.removeInput(1)
      sink.addInput('image', '*')

      expect(placeholderInputSlot(sink, documentInputs, 1)).toBe(-1)
      expect(placeholderInputSlot(sink, documentInputs, 2)).toBe(1)
    })

    it('does not guess between two live inputs with the missing name', () => {
      const documentInputs = [undefined, 'image']
      const sink = boundNamedSink(documentInputs)
      sink.removeInput(1)
      sink.addInput('image', '*')
      sink.addInput('image', '*')

      expect(placeholderInputSlot(sink, documentInputs, 1)).toBe(-1)
    })

    it('still refuses a missing input with no name', () => {
      const documentInputs = [undefined, '']
      const sink = boundNamedSink(documentInputs)
      sink.removeInput(1)
      sink.addInput('', '*')

      expect(placeholderInputSlot(sink, documentInputs, 1)).toBe(-1)
    })
  })

  describe('PM-2003: a promoted write made while the document is catching up', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
    })

    it('is held without a notice and minted once the document catches up', async () => {
      const { host, doc } = seedPromotedHost()
      mayWrite = false

      host.widgets[1].value = 'randomized'
      await afterFlush()

      expect(minted).toEqual([])
      expect(refusals).toEqual([])
      expect(reportError).not.toHaveBeenCalled()

      mayWrite = true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)

      expect(minted).toEqual([
        expect.objectContaining({
          op: 'set_widget',
          node_id: host.id,
          widget: 'text',
          value: 'randomized',
          promoted: expect.objectContaining({ value_index: 1 }),
        }),
      ])
      expect(refusals).toEqual([])
      expect(reportError).not.toHaveBeenCalled()
      doc.destroy()
    })

    it('mints the latest value once when the same widget changes again before catch-up', async () => {
      const { host, doc } = seedPromotedHost()
      mayWrite = false

      host.widgets[1].value = 'first'
      host.widgets[1].value = 'second'
      await afterFlush()
      mayWrite = true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)

      expect(minted).toHaveLength(1)
      const [write] = minted
      assert(write.op === 'set_widget')
      expect(write.value).toBe('second')
      expect(write.promoted?.host_widgets_values[1]).toBeUndefined()
      doc.destroy()
    })

    it('is superseded by a newer write to the same widget made after catch-up', async () => {
      const { host, doc } = seedPromotedHost()
      mayWrite = false

      host.widgets[1].value = 'held'
      await afterFlush()
      mayWrite = true
      host.widgets[1].value = 'newer'
      await afterFlush()
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)

      expect(
        minted.map((op) => (op.op === 'set_widget' ? op.value : op.op)),
      ).toEqual(['newer'])
      doc.destroy()
    })

    it('carries every held sibling in the host values once caught up', async () => {
      const { host, doc } = seedPromotedHost()
      mayWrite = false

      host.widgets[0].value = 'prefix edit'
      host.widgets[1].value = 'text edit'
      await afterFlush()
      mayWrite = true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)

      expect(minted.map((op) => op.op === 'set_widget' && op.widget)).toEqual([
        'prefix',
        'text',
      ])
      const last = minted.at(-1)
      assert(last?.op === 'set_widget')
      expect(last.promoted?.host_widgets_values).toEqual([
        'prefix edit',
        undefined,
      ])
      doc.destroy()
    })

    it('is refused with one notice when the document never catches up', async () => {
      const { host, doc } = seedPromotedHost()
      mayWrite = false

      host.widgets[1].value = 'never synced'
      await afterFlush()
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_CATCH_UP_DEADLINE_MS - 1)
      expect(refusals).toEqual([])

      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)

      expect(minted).toEqual([])
      expect(refusals).toEqual([[host.id, 'text']])
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_crdt_promoted_widget_doc_not_synced',
        }),
      )
      doc.destroy()
    })

    it('stays on the canvas, unrefused, when the workflow has no document yet', async () => {
      const { host, doc } = seedPromotedHost()
      mayWrite = false
      preMint = true

      host.widgets[1].value = 'seed bumped by Run'
      await afterFlush()
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_CATCH_UP_DEADLINE_MS)

      expect(minted).toEqual([])
      expect(refusals).toEqual([])
      expect(reportError).not.toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_crdt_promoted_widget_doc_not_synced',
        }),
      )
      expect(unboundLocalIntents).toBe(1)
      expect(onUnbound).toHaveBeenLastCalledWith(undefined)
      expect(host.widgets[1].value).toBe('seed bumped by Run')
      expect(vi.getTimerCount()).toBe(0)
      doc.destroy()
    })

    it('still lands when the first document mint arrives before the deadline', async () => {
      const { host, doc } = seedPromotedHost()
      mayWrite = false
      preMint = true

      host.widgets[1].value = 'before the mint'
      await afterFlush()
      await vi.advanceTimersByTimeAsync(10_000)
      preMint = false
      mayWrite = true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)

      expect(
        minted.map((op) => (op.op === 'set_widget' ? op.value : op.op)),
      ).toEqual(['before the mint'])
      expect(refusals).toEqual([])
      expect(unboundLocalIntents).toBe(0)
      doc.destroy()
    })

    it('is checked against the caught-up layout, not the one it was made against', async () => {
      const { host, doc } = seedPromotedHost()
      mayWrite = false

      host.widgets[1].value = 'misplaced'
      await afterFlush()
      docPromotedWidgets = () => ({
        valueCount: 2,
        declaredNames: ['text', 'prefix'],
        promotedNames: ['text', 'prefix'],
      })
      mayWrite = true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)

      expect(minted).toEqual([])
      expect(refusals).toEqual([[host.id, 'text']])
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_crdt_promoted_widget_order_drift',
        }),
      )
      doc.destroy()
    })

    it('is refused, not minted into another workflow, when the bound workflow changes first', async () => {
      const { host, doc } = seedPromotedHost()
      mayWrite = false

      host.widgets[1].value = 'for the old workflow'
      await afterFlush()
      rootGraphId = toRootGraphId(createUuidv4())
      mayWrite = true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)

      expect(minted).toEqual([])
      expect(refusals).toEqual([[host.id, 'text']])
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_crdt_promoted_widget_workflow_changed',
        }),
      )
      doc.destroy()
    })

    it('still lands when the catch-up arrives after one ack-timeout retry', async () => {
      const { host, doc } = seedPromotedHost()
      mayWrite = false

      host.widgets[1].value = 'slow relay'
      await afterFlush()
      await vi.advanceTimersByTimeAsync(15_500)
      mayWrite = true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)

      expect(
        minted.map((op) => (op.op === 'set_widget' ? op.value : op.op)),
      ).toEqual(['slow relay'])
      expect(refusals).toEqual([])
      doc.destroy()
    })

    it('is superseded by a newer write made while the document is unbound', async () => {
      const { host, doc } = seedPromotedHost()
      mayWrite = false

      host.widgets[1].value = 'older'
      await afterFlush()
      bound = false
      host.widgets[1].value = 'newer'
      await afterFlush()
      bound = true
      mayWrite = true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)

      expect(minted).toEqual([])
      expect(refusals).toEqual([])
      doc.destroy()
    })

    it('is dropped when the catch-up replaced the value on the canvas', async () => {
      const { host, doc } = seedPromotedHost()
      mayWrite = false

      host.widgets[1].value = 'human value'
      await afterFlush()
      withGraphIntentSource('agent-remote', () => {
        host.widgets[1].value = 'agent value'
      })
      mayWrite = true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)

      expect(minted).toEqual([])
      expect(refusals).toEqual([])
      doc.destroy()
    })

    it('is refused when a transient document unbind outlasts the catch-up deadline', async () => {
      const { host, doc } = seedPromotedHost()
      mayWrite = false

      host.widgets[1].value = 'for a closed chat'
      await afterFlush()
      bound = false
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_CATCH_UP_DEADLINE_MS)

      expect(minted).toEqual([])
      expect(refusals).toEqual([[host.id, 'text']])
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_crdt_promoted_widget_doc_not_synced',
        }),
      )
      expect(vi.getTimerCount()).toBe(0)
      doc.destroy()
    })

    it('keeps waiting while the graph is briefly unavailable', async () => {
      const { host, doc } = seedPromotedHost()
      mayWrite = false

      host.widgets[1].value = 'during a load'
      await afterFlush()
      graphAvailable = false
      mayWrite = true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
      expect(refusals).toEqual([])
      graphAvailable = true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)

      expect(
        minted.map((op) => (op.op === 'set_widget' ? op.value : op.op)),
      ).toEqual(['during a load'])
      expect(refusals).toEqual([])
      doc.destroy()
    })

    it('keeps waiting through a moment when the document is unbound', async () => {
      const { host, doc } = seedPromotedHost()
      mayWrite = false

      host.widgets[1].value = 'across a resend'
      await afterFlush()
      bound = false
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
      bound = true
      mayWrite = true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)

      expect(
        minted.map((op) => (op.op === 'set_widget' ? op.value : op.op)),
      ).toEqual(['across a resend'])
      expect(refusals).toEqual([])
      doc.destroy()
    })

    it('lands when the catch-up answers the last subscribe retry', async () => {
      const { host, doc } = seedPromotedHost()
      mayWrite = false

      host.widgets[1].value = 'third attempt'
      await afterFlush()
      await vi.advanceTimersByTimeAsync(40_000)
      mayWrite = true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)

      expect(
        minted.map((op) => (op.op === 'set_widget' ? op.value : op.op)),
      ).toEqual(['third attempt'])
      expect(refusals).toEqual([])
      doc.destroy()
    })

    it('keeps the first deadline when a newer write replaces a held one', async () => {
      const { host, doc } = seedPromotedHost()
      mayWrite = false

      host.widgets[1].value = 'first'
      await afterFlush()
      await vi.advanceTimersByTimeAsync(
        PROMOTED_WRITE_CATCH_UP_DEADLINE_MS - 1_000,
      )
      host.widgets[1].value = 'second'
      await afterFlush()
      await vi.advanceTimersByTimeAsync(1_000 + PROMOTED_WRITE_RETRY_MS)

      expect(minted).toEqual([])
      expect(refusals).toEqual([[host.id, 'text']])
      doc.destroy()
    })

    it('is refused when the graph stays unavailable past the deadline', async () => {
      const { host, doc } = seedPromotedHost()
      mayWrite = false

      host.widgets[1].value = 'graph gone'
      await afterFlush()
      graphAvailable = false
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_CATCH_UP_DEADLINE_MS)
      expect(refusals).toEqual([[host.id, 'text']])
      expect(vi.getTimerCount()).toBe(0)

      graphAvailable = true
      mayWrite = true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
      expect(minted).toEqual([])
      doc.destroy()
    })

    it('is dropped silently at once when the chat unbinds the workflow', async () => {
      const { host, doc } = seedPromotedHost()
      mayWrite = false

      host.widgets[1].value = 'for a closed chat'
      await afterFlush()
      bound = false
      unbound = true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)

      expect(vi.getTimerCount()).toBe(0)
      bound = true
      unbound = false
      mayWrite = true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_CATCH_UP_DEADLINE_MS)
      expect(minted).toEqual([])
      expect(refusals).toEqual([])
      doc.destroy()
    })

    it('is dropped silently on detach', async () => {
      const { host, doc } = seedPromotedHost()
      mayWrite = false

      host.widgets[1].value = 'held'
      await afterFlush()
      expect(vi.getTimerCount()).toBe(1)
      minter.detach()
      expect(vi.getTimerCount()).toBe(0)
      mayWrite = true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_CATCH_UP_DEADLINE_MS)

      expect(minted).toEqual([])
      expect(refusals).toEqual([])
      doc.destroy()
    })
  })

  it('still mints for a host the caught-up document does not hold yet', async () => {
    const { host, doc } = seedPromotedHost()
    docPromotedWidgets = () => null

    host.widgets[1].value = 'pasted'
    await afterFlush()

    expect(minted).toEqual([
      expect.objectContaining({ node_id: host.id, widget: 'text' }),
    ])
    expect(refusals).toEqual([])
    doc.destroy()
  })

  it('reports a drifted host once, not once per keystroke', async () => {
    const { host, doc } = seedPromotedHost()
    docPromotedWidgets = () => ({
      valueCount: 2,
      declaredNames: ['text', 'prefix'],
      promotedNames: ['text', 'prefix'],
    })

    host.widgets[1].value = 'p'
    await afterFlush()
    host.widgets[1].value = 'pa'
    await afterFlush()
    host.widgets[1].value = 'pas'
    await afterFlush()

    expect(minted).toHaveLength(0)
    expect(
      vi
        .mocked(reportError)
        .mock.calls.filter(
          ([, options]) =>
            options.errorType === 'agent_crdt_promoted_widget_order_drift',
        ),
    ).toHaveLength(1)
    doc.destroy()
  })

  it('reports a drifted host once across interleaved ordinary flushes', async () => {
    const source = new TestSource()
    withGraphIntentSource('load', () => graph.add(source))
    const { host, doc } = seedPromotedHost()
    docPromotedWidgets = () => ({
      valueCount: 2,
      declaredNames: ['text', 'prefix'],
      promotedNames: ['text', 'prefix'],
    })

    host.widgets[1].value = 'p'
    await afterFlush()
    source.widgets![0].value = 41
    await afterFlush()
    host.widgets[1].value = 'pa'
    await afterFlush()
    source.widgets![0].value = 42
    await afterFlush()

    expect(minted).toEqual([
      expect.objectContaining({ node_id: source.id, value: 41 }),
      expect.objectContaining({ node_id: source.id, value: 42 }),
    ])
    expect(
      vi
        .mocked(reportError)
        .mock.calls.filter(
          ([, options]) =>
            options.errorType === 'agent_crdt_promoted_widget_order_drift',
        ),
    ).toHaveLength(1)
    doc.destroy()
  })

  it('reports the same drifted node id again in another workflow', async () => {
    const first = seedPromotedHost()
    docPromotedWidgets = () => ({
      valueCount: 2,
      declaredNames: ['text', 'prefix'],
      promotedNames: ['text', 'prefix'],
    })
    first.host.widgets[1].value = 'first workflow'
    await afterFlush()

    graph = new LGraph()
    rootGraphId = toRootGraphId(graph.id)
    const second = seedPromotedHost()
    docPromotedWidgets = () => ({
      valueCount: 2,
      declaredNames: ['text', 'prefix'],
      promotedNames: ['text', 'prefix'],
    })
    second.host.widgets[1].value = 'second workflow'
    await afterFlush()

    expect(
      vi
        .mocked(reportError)
        .mock.calls.filter(
          ([, options]) =>
            options.errorType === 'agent_crdt_promoted_widget_order_drift',
        ),
    ).toHaveLength(2)
    first.doc.destroy()
    second.doc.destroy()
  })

  it('reads a shipped host whose inputs mirror under-reports its values', () => {
    const workflow = JSON.parse(
      readFileSync(
        'browser_tests/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json',
        'utf8',
      ),
    ) as WorkflowJSON
    const doc = mint(workflow, CATALOG)
    const host = workflow.nodes.find((node) => String(node.id) === '11')

    // `text` holds a value and is declared by the definition, but the
    // instance's own `inputs` mirror omits it — which is why the definition,
    // not the mirror, is what places a write.
    expect(host?.widgets_values).toEqual(['a photo of a pier', 0])
    expect(readDocPromotedWidgets(doc, '11')).toEqual({
      valueCount: 2,
      declaredNames: [
        'text',
        'clip',
        'model',
        'positive',
        'negative',
        'latent_image',
        'seed',
      ],
      promotedNames: ['text', 'seed'],
      unbackedNames: [],
    })
    doc.destroy()
  })

  it('marks stored values unreadable when their definition is unavailable', () => {
    const workflow = JSON.parse(
      readFileSync(
        'browser_tests/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json',
        'utf8',
      ),
    ) as WorkflowJSON
    const doc = mint(workflow, CATALOG)
    const host = workflow.nodes.find((node) => String(node.id) === '11')
    assert(typeof host?.type === 'string')
    doc.getMap('definitions').delete(host.type)

    expect(readDocPromotedWidgets(doc, '11')).toEqual({
      valueCount: 2,
      declaredNames: [],
      promotedNames: undefined,
      unbackedNames: [],
    })
    doc.destroy()
  })

  it('mints for a shipped host whose inputs mirror omits a promoted widget', async () => {
    const { host, doc } = seedPromotedHost()
    docPromotedWidgets = () => ({
      valueCount: 2,
      declaredNames: ['prefix', 'clip', 'text'],
      promotedNames: ['prefix', 'text'],
    })

    host.widgets[1].value = 'pasted'
    await afterFlush()

    expect(minted).toEqual([
      expect.objectContaining({
        widget: 'text',
        promoted: expect.objectContaining({ value_index: 1 }),
      }),
    ])
    expect(applyMinted(doc, minted)).toEqual(['applied'])
    doc.destroy()
  })

  it('mints against the live order when the document declares no definition', async () => {
    const { host, doc } = seedPromotedHost()
    docPromotedWidgets = () => ({
      valueCount: 0,
      declaredNames: [],
      promotedNames: undefined,
    })

    host.widgets[1].value = 'pasted'
    await afterFlush()

    expect(minted).toEqual([
      expect.objectContaining({
        promoted: expect.objectContaining({ value_index: 1 }),
      }),
    ])
    expect(applyMinted(doc, minted)).toEqual(['applied'])
    doc.destroy()
  })

  it.for([
    {
      name: 'declares another promoted order',
      promotedNames: ['text', 'prefix'],
    },
    { name: 'cannot read its declared inputs', promotedNames: null },
  ])(
    'refuses to seed an empty document array when the definition $name',
    async ({ promotedNames }) => {
      const { host, doc } = seedPromotedHost([])
      docPromotedWidgets = () => ({
        valueCount: 0,
        declaredNames: [],
        promotedNames,
      })

      host.widgets[1].value = 'pasted'
      await afterFlush()

      expect(minted).toEqual([])
      doc.destroy()
    },
  )

  it('leaves a promoted widget on a nested host on the interior route', async () => {
    const outer = createTestSubgraph({ rootGraph: graph })
    graph.subgraphs.set(outer.id, outer)
    const inner = createTestSubgraph({
      rootGraph: graph,
      inputs: [{ name: 'text', type: 'STRING' }],
    })
    graph.subgraphs.set(inner.id, inner)
    const outerHost = createTestSubgraphNode(outer)
    const nestedHost = createTestSubgraphNode(inner, { parentGraph: outer })
    withGraphIntentSource('load', () => {
      graph.add(outerHost)
      outer.add(nestedHost)
      const interior = LiteGraph.createNode('TestPrompt')
      assert.exists(interior)
      inner.add(interior)
      inner.inputNode.slots[0].connect(interior.inputs[0], interior)
    })

    nestedHost.widgets[0].value = 'pasted'
    await afterFlush()

    expect(minted).toEqual([
      expect.objectContaining({
        op: 'set_widget',
        path: [String(outerHost.id), String(nestedHost.id)],
        inner_widget: 'text',
      }),
    ])
    expect(minted[0]).not.toHaveProperty('promoted')
  })

  function handAddedPromotedHost() {
    const inner = createTestSubgraph({ rootGraph: graph })
    graph.subgraphs.set(inner.id, inner)
    const outer = createTestSubgraph({
      rootGraph: graph,
      inputs: [{ name: 'text', type: 'STRING' }],
    })
    graph.subgraphs.set(outer.id, outer)
    withGraphIntentSource('load', () => {
      outer.add(createTestSubgraphNode(inner, { parentGraph: outer }))
      outer.add(createTestSubgraphNode(inner, { parentGraph: outer }))
      const interior = LiteGraph.createNode('TestPrompt')
      assert.exists(interior)
      outer.add(interior)
      outer.inputNode.slots[0].connect(interior.inputs[0], interior)
    })
    const doc = mintDocFrom(graph)
    seededPromotedDocs.add(doc)
    docPromotedWidgets = (nodeId) => readDocPromotedWidgets(doc, String(nodeId))
    const host = createTestSubgraphNode(outer)
    graph.add(host)
    return { host, inner, outer, doc }
  }

  it('defines a hand-added host’s subgraphs the document lacks, so its promoted write places', async () => {
    const { host, inner, outer, doc } = handAddedPromotedHost()
    await afterFlush()

    expect(
      minted.map((op) =>
        op.op === 'define_subgraph' ? op.subgraph_id : op.op,
      ),
    ).toEqual(['add_node', inner.id, outer.id])
    expect(applyMinted(doc, minted)).toEqual(['applied', 'applied', 'applied'])
    expect(readDocPromotedWidgets(doc, String(host.id))).toMatchObject({
      promotedNames: ['text'],
    })

    minted = []
    host.widgets[0].value = 'pasted'
    await afterFlush()

    expect(minted).toEqual([
      expect.objectContaining({
        op: 'set_widget',
        widget: 'text',
        promoted: expect.objectContaining({ value_index: 0 }),
      }),
    ])
    expect(refusals).toEqual([])
    expect(applyMinted(doc, minted)).toEqual(['applied'])
  })

  it('keeps the add and skips a definition that cannot serialize, with its dependents', async () => {
    const { inner } = handAddedPromotedHost()
    vi.spyOn(inner, 'asSerialisable').mockImplementation(() => {
      throw new Error('extension serializer failed')
    })
    await afterFlush()

    expect(minted.map(({ op }) => op)).toEqual(['add_node'])
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'agent_crdt_subgraph_definition_unserializable',
        context: { definitionId: inner.id },
      }),
    )
  })

  it('defines a subgraph whose interior node the document created, so the host accepts the batch', async () => {
    const { inner, outer, doc } = handAddedPromotedHost()
    const interior = outer.nodes.find((node) => node.type === 'TestPrompt')
    assert.exists(interior)
    interior.configure(
      Object.assign(interior.serialize(), { [NODE_INCARNATION_KEY]: '0' }),
    )
    const serialize = interior.serialize.bind(interior)
    interior.serialize = () => ({
      ...serialize(),
      [OPAQUE_WIDGETS_KEY]: [37],
      [WIDGET_FORM_KEY]: { kind: 'positional' },
      extension_payload: { [NODE_INCARNATION_KEY]: 'user-data' },
    })
    expect(interior.serialize()).toHaveProperty(NODE_INCARNATION_KEY)
    await afterFlush()

    const definitions = minted.filter((op) => op.op === 'define_subgraph')
    expect(definitions.map((op) => op.subgraph_id)).toEqual([
      inner.id,
      outer.id,
    ])
    expect(definitions[1].subgraph_definition.nodes).toContainEqual(
      expect.objectContaining({
        type: 'TestPrompt',
        extension_payload: { [NODE_INCARNATION_KEY]: 'user-data' },
      }),
    )
    const nodeKeys = z
      .array(z.record(z.string(), z.unknown()))
      .parse(definitions.flatMap((op) => op.subgraph_definition.nodes))
      .flatMap(Object.keys)
    expect(nodeKeys).not.toContain(NODE_INCARNATION_KEY)
    expect(nodeKeys).not.toContain(OPAQUE_WIDGETS_KEY)
    expect(nodeKeys).not.toContain(WIDGET_FORM_KEY)
    expect(applyMinted(doc, minted)).toEqual(['applied', 'applied', 'applied'])
  })

  it('does not redefine a subgraph the document already holds', async () => {
    const { inner, outer } = handAddedPromotedHost()
    docDefinitionIds.add(inner.id)
    await afterFlush()

    expect(
      minted.map((op) =>
        op.op === 'define_subgraph' ? op.subgraph_id : op.op,
      ),
    ).toEqual(['add_node', outer.id])
  })

  it('does not let an ephemeral widget write roll a hand edit back with it', async () => {
    const { source } = seedGraph(graph)
    const preview = source.addWidget(
      'text',
      '$$node-text-preview',
      '',
      () => {},
      { serialize: false },
    )
    preview.serialize = false
    const doc = mintDocFrom(graph)

    // One tick: execution streams progress text into the preview while the
    // user edits a real widget. The minter enqueues a tick's intents together
    // and `opSender` sends them as one batch.
    preview.value = 'streaming…'
    source.widgets![0].value = 42
    await afterFlush()

    expect(minted).toEqual([
      {
        op: 'set_widget',
        node_id: source.id,
        widget: 'steps',
        value: 42,
      },
    ])
    expect(applyMinted(doc, minted)).toEqual(['applied'])
    doc.destroy()
  })

  it.for([
    {
      name: 'prompt serialize false (live setter)',
      setup: () => {
        const { source } = seedGraph(graph)
        source.widgets![0].options.serialize = false
        source.widgets![0].serialize = false
        source.widgets![0].value = 21
      },
    },
    {
      name: 'button (live setter)',
      setup: () => {
        const { source } = seedGraph(graph)
        source.widgets![1].value = 'clicked'
      },
    },
    {
      name: 'prompt serialize false (reachable subgraph)',
      setup: () => {
        const subgraph = createTestSubgraph({ rootGraph: graph })
        const host = createTestSubgraphNode(subgraph)
        const source = new TestSource()
        withGraphIntentSource('load', () => {
          graph.add(host)
          subgraph.add(source)
        })
        source.widgets![0].options.serialize = false
        source.widgets![0].serialize = false
        emitGraphIntent({
          type: 'set_widget',
          graphId: subgraph.id,
          nodeId: source.id,
          name: 'steps',
          value: 21,
          previous: 20,
        })
      },
    },
    {
      name: 'button (reachable subgraph)',
      setup: () => {
        const subgraph = createTestSubgraph({ rootGraph: graph })
        const host = createTestSubgraphNode(subgraph)
        const source = new TestSource()
        withGraphIntentSource('load', () => {
          graph.add(host)
          subgraph.add(source)
        })
        emitGraphIntent({
          type: 'set_widget',
          graphId: subgraph.id,
          nodeId: source.id,
          name: 'upload',
          value: 'clicked',
          previous: 'button-slot',
        })
      },
    },
    {
      name: 'button on a virtual node',
      setup: () => {
        const note = new TestNote()
        note.addWidget('button', 'action', 'idle', () => {})
        withGraphIntentSource('load', () => graph.add(note))
        emitGraphIntent({
          type: 'set_widget',
          graphId: graph.id,
          nodeId: note.id,
          name: 'action',
          value: 'clicked',
          previous: 'idle',
        })
      },
    },
  ])('does not mint a non-value widget write: $name', async ({ setup }) => {
    setup()
    await afterFlush()

    expect(minted).toEqual([])
  })

  it('mints a prompt value that workflow persistence omits', async () => {
    const { source } = seedGraph(graph)
    const widget = source.widgets![0]
    widget.options.serialize = true
    widget.serialize = false

    emitGraphIntent({
      type: 'set_widget',
      graphId: graph.id,
      nodeId: source.id,
      name: 'steps',
      value: 21,
      previous: 20,
    })
    await afterFlush()

    expect(minted).toEqual([
      {
        op: 'set_widget',
        node_id: source.id,
        widget: 'steps',
        value: 21,
      },
    ])
  })

  it('lets an explicit live prompt flag override stale store metadata', async () => {
    const { source } = seedGraph(graph)
    const widget = source.widgets![0]
    const stored = useWidgetValueStore().getWidget(
      widgetId(graph.id, source.id, widget.name),
    )
    assert.exists(stored)
    stored.serialize = false
    stored.options = { ...stored.options, serialize: false }
    widget.serialize = false
    widget.options.serialize = true

    emitGraphIntent({
      type: 'set_widget',
      graphId: graph.id,
      nodeId: source.id,
      name: 'steps',
      value: 21,
      previous: 20,
    })
    await afterFlush()

    expect(minted).toEqual([
      {
        op: 'set_widget',
        node_id: source.id,
        widget: 'steps',
        value: 21,
      },
    ])
  })

  it.for([
    {
      edit: 'edit',
      act: async (node: LGraphNode, value: string) => {
        node.widgets![0].value = value
      },
    },
    {
      edit: 'undo/redo restore',
      act: async (node: LGraphNode, value: string) => {
        const previous = await workflowJson(graph)
        withGraphIntentSource('load', () => {
          node.widgets![0].value = value
        })
        emitGraphRestored({
          workflow: boundWorkflow,
          graph,
          previous,
          next: await workflowJson(graph),
        })
      },
    },
  ])(
    'keeps a large widget $edit inside the cost budget by leaving the previous value off the wire',
    async ({ act }) => {
      const held = 'c'.repeat(140_000)
      const node = new TestPrompt()
      withGraphIntentSource('load', () => {
        graph.add(node)
        node.widgets![0].value = held
      })
      await afterFlush()
      const doc = mintDocFrom(graph)
      const counterfactualDoc = mintDocFrom(graph)

      await act(node, `${held}x`)
      await afterFlush()

      expect(minted).toHaveLength(1)
      const mintedKeys = Object.keys(minted[0])
      expect(mintedKeys).toHaveLength(4)
      expect(mintedKeys).toEqual(
        expect.arrayContaining(['node_id', 'op', 'value', 'widget']),
      )
      expect(minted[0]).not.toHaveProperty('old')
      expect(applyMinted(doc, minted)).toEqual(['applied'])
      expect(readDocWidgetValue(doc, String(node.id), 'text')).toBe(`${held}x`)
      expect(
        applyMinted(counterfactualDoc, [
          { ...minted[0], old: held } as GraphOperation,
        ]),
      ).toEqual(['rejected'])

      doc.destroy()
      counterfactualDoc.destroy()
    },
  )

  it('uses the store prompt flag when a projected widget omits it', async () => {
    const { source } = seedGraph(graph)
    const widget = source.widgets![0]
    const stored = useWidgetValueStore().getWidget(
      widgetId(graph.id, source.id, widget.name),
    )
    assert.exists(stored)
    stored.serialize = false
    stored.options = { ...stored.options, serialize: false }
    widget.serialize = false
    delete widget.options.serialize

    emitGraphIntent({
      type: 'set_widget',
      graphId: graph.id,
      nodeId: source.id,
      name: 'steps',
      value: 21,
      previous: 20,
    })
    await afterFlush()

    expect(minted).toEqual([])
  })

  it('uses the store prompt flag when a projected widget leaves it undefined', async () => {
    const { source } = seedGraph(graph)
    const widget = source.widgets![0]
    const stored = useWidgetValueStore().getWidget(
      widgetId(graph.id, source.id, widget.name),
    )
    assert.exists(stored)
    stored.serialize = false
    stored.options = { ...stored.options, serialize: false }
    widget.serialize = false
    widget.options.serialize = undefined

    emitGraphIntent({
      type: 'set_widget',
      graphId: graph.id,
      nodeId: source.id,
      name: 'steps',
      value: 21,
      previous: 20,
    })
    await afterFlush()

    expect(minted).toEqual([])
  })

  it('uses the store type when the live widget leaves it undefined', async () => {
    const { source } = seedGraph(graph)
    const button = source.widgets![1]
    const stored = useWidgetValueStore().getWidget(
      widgetId(graph.id, source.id, button.name),
    )
    assert.exists(stored)
    expect(stored.type).toBe('button')
    // `type` is required on `IBaseWidget`, so only a non-conforming runtime
    // object reaches this state — which is the point: the guard has to answer
    // for one anyway. Assigned through `Object.assign` rather than a
    // suppression, since the subject here is runtime fallback and not a
    // compiler diagnostic.
    Object.assign(button, { type: undefined })

    emitGraphIntent({
      type: 'set_widget',
      graphId: graph.id,
      nodeId: source.id,
      name: 'upload',
      value: 'clicked',
      previous: 'button-slot',
    })
    await afterFlush()

    expect(minted).toEqual([])
  })

  it('accepts a legacy live widget with no options object', async () => {
    const { source } = seedGraph(graph)
    const widget = source.widgets![0]
    Object.assign(widget, { options: undefined })

    emitGraphIntent({
      type: 'set_widget',
      graphId: graph.id,
      nodeId: source.id,
      name: 'steps',
      value: 21,
      previous: 20,
    })
    await afterFlush()

    expect(minted).toEqual([
      {
        op: 'set_widget',
        node_id: source.id,
        widget: 'steps',
        value: 21,
      },
    ])
  })

  it('uses the same store fallback when filtering an add-node snapshot', () => {
    const { source } = seedGraph(graph)
    const widget = source.widgets![0]
    const stored = useWidgetValueStore().getWidget(
      widgetId(graph.id, source.id, widget.name),
    )
    assert.exists(stored)
    stored.serialize = false
    stored.options = { ...stored.options, serialize: false }
    delete widget.serialize

    expect(wireNodeSnapshot(source)?.widgets_values).toEqual({})
  })

  it.for(['ImageScaleToTotalPixels', 'TestSource'])(
    'keeps document bookkeeping out of live and minted %s nodes',
    async (type) => {
      const properties = {
        [NODE_INCARNATION_KEY]: 'user-owned',
        label: 'kept',
      }
      const { doc, collector } = followedDoc(
        {
          nodes: [
            {
              id: 41,
              type,
              pos: [10, 20],
              size: [240, 120],
              flags: {},
              order: 0,
              mode: 0,
              properties,
              extension_payload: { owner: 'custom-node' },
            },
          ],
          links: [],
        },
        CATALOG,
      )
      const stored = nodesMap(doc).get('41')
      assert.exists(stored)
      stored.set(NODE_INCARNATION_KEY, '0')
      stored.set(OPAQUE_WIDGETS_KEY, [37])
      stored.set(WIDGET_FORM_KEY, { kind: 'positional' })
      const applier = new LiveGraphApplier({ getGraph: () => graph })
      expect(
        applier.applyChanges(doc, collector.take(), {
          actor: 'agent:test',
          opIds: [],
        }).failureCount,
      ).toBe(0)
      const node = graph.getNodeById(toNodeId(41))
      assert.exists(node)
      const serialized = node.serialize()
      expect(serialized).not.toHaveProperty(NODE_INCARNATION_KEY)
      expect(serialized).not.toHaveProperty(OPAQUE_WIDGETS_KEY)
      expect(serialized).not.toHaveProperty(WIDGET_FORM_KEY)
      expect(node).not.toHaveProperty(NODE_INCARNATION_KEY)
      expect(node).not.toHaveProperty(WIDGET_FORM_KEY)
      expect(node.properties).toEqual(properties)

      emitGraphIntent({ type: 'add_node', graph, node })
      await afterFlush()
      expect(minted).toHaveLength(1)
      const [operation] = minted
      assert(operation.op === 'add_node')
      expect(operation.node).toMatchObject({
        type,
        properties,
        extension_payload: { owner: 'custom-node' },
      })
      expect(operation.node).not.toHaveProperty(NODE_INCARNATION_KEY)
      expect(operation.node).not.toHaveProperty(OPAQUE_WIDGETS_KEY)
      expect(operation.node).not.toHaveProperty(WIDGET_FORM_KEY)
    },
  )

  it('omits bookkeeping supplied by a custom node serializer when minting', async () => {
    const node = new TestSource()
    const serialize = node.serialize.bind(node)
    node.serialize = () => ({
      ...serialize(),
      [NODE_INCARNATION_KEY]: '0',
      [OPAQUE_WIDGETS_KEY]: [37],
      [WIDGET_FORM_KEY]: { kind: 'positional' },
      extension_payload: { owner: 'custom-node' },
    })
    graph.add(node)
    await afterFlush()

    expect(minted).toHaveLength(1)
    const [operation] = minted
    assert(operation.op === 'add_node')
    expect(operation.node).toMatchObject({
      type: 'TestSource',
      extension_payload: { owner: 'custom-node' },
    })
    expect(operation.node).not.toHaveProperty(NODE_INCARNATION_KEY)
    expect(operation.node).not.toHaveProperty(OPAQUE_WIDGETS_KEY)
    expect(operation.node).not.toHaveProperty(WIDGET_FORM_KEY)
  })

  it('does not mint an active-graph widget write without a live widget', async () => {
    emitGraphIntent({
      type: 'set_widget',
      graphId: graph.id,
      nodeId: toNodeId(999),
      name: 'missing',
      value: 21,
      previous: 20,
    })
    await afterFlush()

    expect(minted).toEqual([])
  })

  it('mints a value-widget write on a node that omits the node-level serialize flag', async () => {
    const node = new LGraphNode('No widget serialization')
    node.addWidget('number', 'steps', 20, () => {})
    withGraphIntentSource('load', () => graph.add(node))

    emitGraphIntent({
      type: 'set_widget',
      graphId: graph.id,
      nodeId: node.id,
      name: 'steps',
      value: 21,
      previous: 20,
    })
    await afterFlush()

    expect(minted).toEqual([
      {
        op: 'set_widget',
        node_id: node.id,
        widget: 'steps',
        value: 21,
      },
    ])
  })

  it('judges a stale bound-graph write on its stored serialize flag', async () => {
    const previousGraph = new LGraph()
    const { source } = seedGraph(previousGraph)
    const stored = useWidgetValueStore().getWidget(
      widgetId(previousGraph.id, source.id, 'steps'),
    )
    assert.exists(stored)
    stored.serialize = false
    stored.options = { ...stored.options, serialize: false }
    rootGraphId = toRootGraphId(previousGraph.id)

    emitGraphIntent({
      type: 'set_widget',
      graphId: previousGraph.id,
      nodeId: source.id,
      name: 'steps',
      value: 21,
      previous: 20,
    })
    await afterFlush()

    expect(minted).toEqual([])
  })

  it('reports an unresolved widget owner once per graph and node across flushes', async () => {
    const staleGraph = new LGraph()
    const otherGraph = new LGraph()
    const { source: stale } = seedGraph(staleGraph)
    const { source: other } = seedGraph(otherGraph)
    const { source: active } = seedGraph(graph)
    const sibling = new TestSource()
    withGraphIntentSource('load', () => staleGraph.add(sibling))
    expect(other.id).toBe(stale.id)

    stale.widgets![0].value = 21
    active.widgets![0].value = 31
    await afterFlush()
    stale.widgets![0].value = 22
    other.widgets![0].value = 23
    sibling.widgets![0].value = 24
    await afterFlush()

    expect(minted).toEqual([
      expect.objectContaining({ node_id: active.id, value: 31 }),
    ])
    expect(
      vi.mocked(reportError).mock.calls.map(([, options]) => options),
    ).toEqual([
      expect.objectContaining({
        errorType: 'agent_crdt_widget_owner_unresolved',
        context: expect.objectContaining({
          graphId: staleGraph.id,
          nodeId: stale.id,
          widget: stale.widgets![0].name,
          intentSource: 'local',
          boundRootGraphId: rootGraphId,
          visibleRootGraphId: graph.id,
          ownerRootGraphId: null,
          ownerResolved: false,
          intentGraphRegistered: false,
        }),
      }),
      expect.objectContaining({
        errorType: 'agent_crdt_widget_owner_unresolved',
        context: expect.objectContaining({
          graphId: otherGraph.id,
          nodeId: other.id,
        }),
      }),
      expect.objectContaining({
        errorType: 'agent_crdt_widget_owner_unresolved',
        context: expect.objectContaining({
          graphId: staleGraph.id,
          nodeId: sibling.id,
        }),
      }),
    ])
  })

  it('skips a widget write in a background workflow tab without reporting it', async () => {
    const backgroundGraph = new LGraph()
    const { source } = seedGraph(backgroundGraph)
    backgroundWorkflowRootIds.add(backgroundGraph.id)

    source.widgets![0].value = 21
    await afterFlush()

    expect(minted).toEqual([])
    expect(reportError).not.toHaveBeenCalled()
    expect(unboundVisibleIntentRootGraphIds).toEqual([])
  })

  describe('an interior widget write while the bound tab is not on the canvas', () => {
    function boundTabWithInterior() {
      const boundGraph = new LGraph()
      rootGraphId = toRootGraphId(boundGraph.id)
      liveBoundGraph = boundGraph
      const subgraph = createTestSubgraph({ rootGraph: boundGraph })
      boundGraph.subgraphs.set(subgraph.id, subgraph)
      const host = createTestSubgraphNode(subgraph)
      const { source } = seedGraph(subgraph)
      withGraphIntentSource('load', () => boundGraph.add(host))
      return { boundGraph, subgraph, host, source }
    }

    it('mints the root-keyed write with the interior path from the bound tab graph', async () => {
      const { boundGraph, host, source } = boundTabWithInterior()

      emitGraphIntent({
        type: 'set_widget',
        graphId: boundGraph.id,
        nodeId: source.id,
        name: 'steps',
        value: 42,
        previous: 20,
      })
      await afterFlush()

      expect(minted).toEqual([
        {
          op: 'set_widget',
          node_id: source.id,
          widget: 'steps',
          value: 42,
          path: [String(host.id), String(source.id)],
          inner_widget: 'steps',
        },
      ])
      expect(reportError).not.toHaveBeenCalled()
    })

    it('mints a subgraph-keyed write with the interior path from the bound tab graph', async () => {
      const { subgraph, host, source } = boundTabWithInterior()

      emitGraphIntent({
        type: 'set_widget',
        graphId: subgraph.id,
        nodeId: source.id,
        name: 'steps',
        value: 42,
        previous: 20,
      })
      await afterFlush()

      expect(minted).toEqual([
        {
          op: 'set_widget',
          node_id: source.id,
          widget: 'steps',
          value: 42,
          path: [String(host.id), String(source.id)],
          inner_widget: 'steps',
        },
      ])
    })

    function writeInteriorSteps(graphId: string, nodeId: NodeId) {
      emitGraphIntent({
        type: 'set_widget',
        graphId,
        nodeId,
        name: 'steps',
        value: 42,
        previous: 20,
      })
    }

    it('refuses the bound tab graph when it is not the bound document root', async () => {
      const { boundGraph, source } = boundTabWithInterior()
      rootGraphId = toRootGraphId(new LGraph().id)

      writeInteriorSteps(boundGraph.id, source.id)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportError).toHaveBeenCalledOnce()
    })

    it('does not mint into the bound document when an unbound open tab also holds the node', async () => {
      const { subgraph, source } = boundTabWithInterior()
      heldByUnboundTab = true

      writeInteriorSteps(subgraph.id, source.id)
      await afterFlush()

      expect(minted).toEqual([])
    })

    it('lets the canvas graph answer before the bound tab graph', async () => {
      const { subgraph, source } = boundTabWithInterior()
      const visibleCopy = createTestSubgraph({ rootGraph: graph })
      graph.subgraphs.set(subgraph.id, visibleCopy)
      const visibleHost = createTestSubgraphNode(visibleCopy)
      const visibleSource = new TestSource()
      visibleSource.id = source.id
      withGraphIntentSource('load', () => {
        visibleCopy.add(visibleSource)
        graph.add(visibleHost)
      })
      expect(visibleSource.id).toBe(source.id)

      writeInteriorSteps(subgraph.id, source.id)
      await afterFlush()

      expect(minted).toEqual([])
      expect(unboundVisibleIntentRootGraphIds).toEqual([graph.id])
    })
  })

  it('reports distinct bound and visible roots for a late widget write', async () => {
    const boundGraph = new LGraph()
    rootGraphId = toRootGraphId(boundGraph.id)
    const staleGraph = new LGraph()
    const { source } = seedGraph(staleGraph)

    source.widgets![0].value = 21
    await afterFlush()

    expect(minted).toEqual([])
    expect(reportError).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        errorType: 'agent_crdt_widget_owner_unresolved',
        context: expect.objectContaining({
          graphId: staleGraph.id,
          boundRootGraphId: boundGraph.id,
          visibleRootGraphId: graph.id,
        }),
      }),
    )
  })

  it('reports a registered widget owner without a subgraph instance', async () => {
    const subgraph = createTestSubgraph({ rootGraph: graph })
    graph.subgraphs.set(subgraph.id, subgraph)
    const source = new TestSource()
    withGraphIntentSource('load', () => subgraph.add(source))

    emitGraphIntent({
      type: 'set_widget',
      graphId: subgraph.id,
      nodeId: source.id,
      name: 'steps',
      value: 21,
      previous: 20,
    })
    await afterFlush()

    expect(minted).toEqual([])
    expect(reportError).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        errorType: 'agent_crdt_widget_owner_unresolved',
        context: expect.objectContaining({
          graphId: subgraph.id,
          ownerRootGraphId: graph.id,
          ownerResolved: true,
          intentGraphRegistered: true,
        }),
      }),
    )
  })

  it('mints a set_widget that names a subgraph owner with the subgraph-node path', async () => {
    const subgraph = createTestSubgraph({ rootGraph: graph })
    const host = createTestSubgraphNode(subgraph)
    const source = new TestSource()
    withGraphIntentSource('load', () => {
      graph.add(host)
      subgraph.add(source)
    })

    emitGraphIntent({
      type: 'set_widget',
      graphId: subgraph.id,
      nodeId: source.id,
      name: 'steps',
      value: 3,
      previous: 20,
    })
    await afterFlush()

    expect(minted).toEqual([
      {
        op: 'set_widget',
        node_id: source.id,
        widget: 'steps',
        value: 3,
        path: [String(host.id), String(source.id)],
        inner_widget: 'steps',
      },
    ])
  })

  it('surfaces subgraph-interior node and link commands instead of minting them', async () => {
    const subgraph = createTestSubgraph({ rootGraph: graph })
    const source = new TestSource()
    const sink = new TestSink()

    subgraph.add(source)
    subgraph.add(sink)
    source.connect(0, sink, 0)
    subgraph.remove(sink)
    await afterFlush()

    expect(minted).toEqual([])
    expect(reportedErrorTypes()).toEqual([
      'agent_crdt_unrepresentable_subgraph_node_create',
      'agent_crdt_unrepresentable_subgraph_connect',
      'agent_crdt_unrepresentable_subgraph_node_delete',
    ])
  })

  describe('subgraph-interior node removal', () => {
    function seedRoutedInterior() {
      const subgraph = createTestSubgraph({ rootGraph: graph })
      graph.subgraphs.set(subgraph.id, subgraph)
      const host = createTestSubgraphNode(subgraph)
      const source = new TestSource()
      const sink = new TestSink()
      withGraphIntentSource('load', () => {
        graph.add(host)
        subgraph.add(source)
        subgraph.add(sink)
        source.connect(0, sink, 0)
      })
      return { subgraph, host, source, sink }
    }

    it('mints a delete_node routed through the sole host the document accepts', async () => {
      const { subgraph, host, sink } = seedRoutedInterior()
      const linkId = sink.inputs[0].link
      docRoutesInterior = (hostId, definitionId) =>
        hostId === host.id && definitionId === subgraph.id

      subgraph.remove(sink)
      await afterFlush()

      expect(minted).toEqual([
        {
          op: 'delete_node',
          path: [String(host.id)],
          node_id: sink.id,
          removed_links: [linkId],
        },
      ])
      expect(reportError).not.toHaveBeenCalled()
    })

    it('asks the document about the link ids the interior delete names', async () => {
      const { subgraph, sink } = seedRoutedInterior()
      const linkId = sink.inputs[0].link
      const asked: unknown[] = []
      docRoutesInterior = (_hostId, _definitionId, _interiorNodeId, links) => {
        asked.push(links)
        return false
      }

      subgraph.remove(sink)
      await afterFlush()

      expect(asked).toEqual([[linkId]])
      expect(minted).toEqual([])
    })

    it('mints the interior delete before the host delete in the same tick', async () => {
      const { subgraph, host, sink } = seedRoutedInterior()
      docRoutesInterior = (hostId, definitionId, interiorNodeId) =>
        hostId === host.id &&
        definitionId === subgraph.id &&
        interiorNodeId === sink.id

      subgraph.remove(sink)
      graph.remove(host)
      await afterFlush()

      expect(minted).toEqual([
        expect.objectContaining({
          op: 'delete_node',
          path: [String(host.id)],
          node_id: sink.id,
        }),
        expect.objectContaining({ op: 'delete_node', node_id: host.id }),
      ])
      expect(minted[1]).not.toHaveProperty('path')
    })

    it('surfaces the removal inside a nested host', async () => {
      const outer = createTestSubgraph({ rootGraph: graph })
      const inner = createTestSubgraph({ rootGraph: graph })
      graph.subgraphs.set(outer.id, outer)
      graph.subgraphs.set(inner.id, inner)
      const sink = new TestSink()
      withGraphIntentSource('load', () => {
        graph.add(createTestSubgraphNode(outer))
        outer.add(createTestSubgraphNode(inner))
        inner.add(sink)
      })
      docRoutesInterior = () => true

      inner.remove(sink)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedErrorTypes()).toEqual([
        'agent_crdt_unrepresentable_subgraph_node_delete',
      ])
      expect(reportedReasons()).toEqual(['no_sole_host'])
    })

    it('surfaces the removal when the document would reject the route', async () => {
      const { subgraph, sink } = seedRoutedInterior()
      boundDoc = { identity: {}, caughtUp: true, integrated: true }

      subgraph.remove(sink)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedErrorTypes()).toEqual([
        'agent_crdt_unrepresentable_subgraph_node_delete',
      ])
      expect(reportedReasons()).toEqual(['doc_refused'])
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26003#discussion_r5046036769
    it('does not call the removal refused when no document is subscribed', async () => {
      const { subgraph, sink } = seedRoutedInterior()

      subgraph.remove(sink)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedReasons()).toEqual(['doc_unbound'])
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26003#discussion_r5046036769
    it('does not call the removal refused when the document was never read', async () => {
      const { subgraph, sink } = seedRoutedInterior()
      boundDoc = { identity: {}, caughtUp: true, integrated: false }

      subgraph.remove(sink)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedReasons()).toEqual(['doc_unread'])
    })

    it('surfaces the removal from a definition with two live instances', async () => {
      const { subgraph, sink } = seedRoutedInterior()
      withGraphIntentSource('load', () =>
        graph.add(createTestSubgraphNode(subgraph)),
      )
      docRoutesInterior = () => true

      subgraph.remove(sink)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedErrorTypes()).toEqual([
        'agent_crdt_unrepresentable_subgraph_node_delete',
      ])
      expect(reportedReasons()).toEqual(['no_sole_host'])
    })
  })

  function seedRoutableDefinition() {
    const subgraph = createTestSubgraph({ rootGraph: graph })
    graph.subgraphs.set(subgraph.id, subgraph)
    const host = createTestSubgraphNode(subgraph)
    withGraphIntentSource('load', () => graph.add(host))
    return { subgraph, host }
  }

  describe('subgraph-interior node creation', () => {
    it('mints an add_node routed through the sole host the document accepts', async () => {
      const { subgraph, host } = seedRoutableDefinition()
      const asked: unknown[][] = []
      docAddsInterior = ({ hostId, definitionId, interiorNodeId }) => {
        asked.push([hostId, definitionId, interiorNodeId])
        return true
      }
      const source = new TestSource()

      subgraph.add(source)
      await afterFlush()

      expect(asked).toEqual([[host.id, subgraph.id, source.id]])
      expect(minted).toEqual([
        expect.objectContaining({
          op: 'add_node',
          path: [String(host.id)],
          node_id: source.id,
          class_type: 'TestSource',
        }),
      ])
      expect(reportError).not.toHaveBeenCalled()
    })

    it('keeps a root add_node free of a path', async () => {
      docAddsInterior = () => true
      const source = new TestSource()

      graph.add(source)
      await afterFlush()

      expect(minted).toEqual([
        expect.objectContaining({ op: 'add_node', node_id: source.id }),
      ])
      expect(minted[0]).not.toHaveProperty('path')
    })

    it('surfaces the add when the document would reject the route', async () => {
      const { subgraph } = seedRoutableDefinition()

      subgraph.add(new TestSource())
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedErrorTypes()).toEqual([
        'agent_crdt_unrepresentable_subgraph_node_create',
      ])
      expect(reportedReasons()).toEqual(['doc_refused'])
    })

    it('surfaces the add into a definition with two live instances', async () => {
      const { subgraph } = seedRoutableDefinition()
      withGraphIntentSource('load', () =>
        graph.add(createTestSubgraphNode(subgraph)),
      )
      docAddsInterior = () => true

      subgraph.add(new TestSource())
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedErrorTypes()).toEqual([
        'agent_crdt_unrepresentable_subgraph_node_create',
      ])
      expect(reportedReasons()).toEqual(['no_sole_host'])
    })

    it('surfaces a subgraph node created inside a definition', async () => {
      const { subgraph } = seedRoutableDefinition()
      const inner = createTestSubgraph({ rootGraph: graph })
      graph.subgraphs.set(inner.id, inner)
      docAddsInterior = () => true

      subgraph.add(createTestSubgraphNode(inner))
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedErrorTypes()).toEqual([
        'agent_crdt_unrepresentable_subgraph_node_create',
      ])
      expect(reportedReasons()).toEqual(['nested_subgraph'])
    })

    it('deletes an interior add removed after it was sent but before the doc echoed it', async () => {
      const { subgraph, host } = seedRoutableDefinition()
      docAddsInterior = () => true
      const taken: unknown[] = []
      unechoedInterior = (address, take) => {
        taken.push([address, take])
        return true
      }
      const source = new TestSource()

      subgraph.add(source)
      await afterFlush()
      subgraph.remove(source)
      await afterFlush()

      expect(minted).toEqual([
        expect.objectContaining({ op: 'add_node', node_id: source.id }),
        expect.objectContaining({
          op: 'delete_node',
          path: [String(host.id)],
          node_id: source.id,
        }),
      ])
      expect(taken).toEqual([
        [
          {
            hostId: host.id,
            definitionId: subgraph.id,
            interiorNodeId: source.id,
          },
          true,
        ],
      ])
      expect(reportError).not.toHaveBeenCalled()
    })

    it('returns to document admission once the sent add has settled', async () => {
      const { subgraph } = seedRoutableDefinition()
      docAddsInterior = () => true
      const source = new TestSource()

      subgraph.add(source)
      await afterFlush()
      subgraph.remove(source)
      await afterFlush()

      expect(minted).toEqual([
        expect.objectContaining({ op: 'add_node', node_id: source.id }),
      ])
      expect(reportedErrorTypes()).toEqual([
        'agent_crdt_unrepresentable_subgraph_node_delete',
      ])
    })

    it('surfaces the delete of a sent interior add once its host changed', async () => {
      const { subgraph } = seedRoutableDefinition()
      docAddsInterior = () => true
      unechoedInterior = () => true
      const source = new TestSource()

      subgraph.add(source)
      await afterFlush()
      withGraphIntentSource('load', () =>
        graph.add(createTestSubgraphNode(subgraph)),
      )
      subgraph.remove(source)
      await afterFlush()

      expect(minted).toEqual([
        expect.objectContaining({ op: 'add_node', node_id: source.id }),
      ])
      expect(reportedErrorTypes()).toEqual([
        'agent_crdt_unrepresentable_subgraph_node_delete',
      ])
      expect(reportedReasons()).toEqual(['no_sole_host'])
    })

    it('cancels an interior add removed before it is sent', async () => {
      const { subgraph } = seedRoutableDefinition()
      docAddsInterior = () => true
      const source = new TestSource()

      subgraph.add(source)
      subgraph.remove(source)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportError).not.toHaveBeenCalled()
    })
  })

  describe('subgraph-interior links', () => {
    it('mints the adds and the link of a pasted pair in one batch', async () => {
      const { subgraph, host } = seedRoutableDefinition()
      docAddsInterior = () => true
      const source = new TestSource()
      const sink = new TestSink()

      subgraph.add(source)
      subgraph.add(sink)
      source.connect(0, sink, 0)
      await afterFlush()

      expect(minted).toEqual([
        expect.objectContaining({
          op: 'add_node',
          path: [String(host.id)],
          node_id: source.id,
        }),
        expect.objectContaining({
          op: 'add_node',
          path: [String(host.id)],
          node_id: sink.id,
        }),
        {
          op: 'connect',
          path: [String(host.id)],
          link_id: sink.inputs[0].link,
          from_node: source.id,
          from_slot: 0,
          to_node: sink.id,
          to_slot: 0,
          link_type: 'IMAGE',
        },
      ])
      expect(reportError).not.toHaveBeenCalled()
    })

    it("addresses a settled interior input by the document's own slot order", async () => {
      const { subgraph, host } = seedRoutableDefinition()
      const source = new TestSource()
      const sink = new TestSink()
      withGraphIntentSource('load', () => {
        subgraph.add(source)
        subgraph.add(sink)
      })
      docRoutesInterior = (_hostId, definitionId) =>
        definitionId === subgraph.id
      docInteriorInputNames = ({ interiorNodeId }) =>
        interiorNodeId === sink.id ? ['other', 'image'] : null

      source.connect(0, sink, 0)
      await afterFlush()

      expect(minted).toEqual([
        expect.objectContaining({
          op: 'connect',
          path: [String(host.id)],
          to_node: sink.id,
          to_slot: 1,
        }),
      ])
    })

    it('links to a node whose add was sent but not yet echoed', async () => {
      const { subgraph, host } = seedRoutableDefinition()
      docAddsInterior = () => true
      const source = new TestSource()
      const sink = new TestSink()
      subgraph.add(source)
      subgraph.add(sink)
      await afterFlush()
      minted.length = 0
      unechoedInterior = ({ interiorNodeId }, take) =>
        !take && (interiorNodeId === source.id || interiorNodeId === sink.id)

      source.connect(0, sink, 0)
      await afterFlush()

      expect(minted).toEqual([
        expect.objectContaining({
          op: 'connect',
          path: [String(host.id)],
          to_slot: 0,
        }),
      ])
    })

    it('keeps local a link onto an input the document feeds from the subgraph input', async () => {
      const { subgraph } = seedRoutableDefinition()
      const source = new TestSource()
      const sink = new TestSink()
      withGraphIntentSource('load', () => {
        subgraph.add(source)
        subgraph.add(sink)
      })
      docRoutesInterior = () => true
      docInteriorInputNames = () => ['image']
      docFeedsInteriorInputFromIo = ({ interiorNodeId }, targetSlot) =>
        interiorNodeId === sink.id && targetSlot === 0

      source.connect(0, sink, 0)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedErrorTypes()).toEqual([
        'agent_crdt_unrepresentable_subgraph_connect',
      ])
      expect(reportedReasons()).toEqual(['input_fed_from_io'])
    })

    it('keeps local a link onto an in-flight re-add of a node the document still feeds from the subgraph input', async () => {
      const { subgraph } = seedRoutableDefinition()
      const source = new TestSource()
      const sink = new TestSink()
      docAddsInterior = () => true
      docRoutesInterior = () => true
      docInteriorInputNames = () => ['image']
      docFeedsInteriorInputFromIo = ({ interiorNodeId }, targetSlot) =>
        interiorNodeId === sink.id && targetSlot === 0
      subgraph.add(source)
      subgraph.add(sink)

      source.connect(0, sink, 0)
      await afterFlush()

      expect(minted.filter((op) => op.op === 'connect')).toEqual([])
    })

    it('surfaces a link the document does not hold an input for', async () => {
      const { subgraph } = seedRoutableDefinition()
      const source = new TestSource()
      const sink = new TestSink()
      withGraphIntentSource('load', () => {
        subgraph.add(source)
        subgraph.add(sink)
      })
      docRoutesInterior = () => true
      docInteriorInputNames = () => ['other']

      source.connect(0, sink, 0)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedErrorTypes()).toEqual([
        'agent_crdt_unrepresentable_subgraph_connect',
      ])
      expect(reportedReasons()).toEqual(['input_not_in_doc'])
    })

    it('surfaces a link to an endpoint the document does not hold', async () => {
      const { subgraph } = seedRoutableDefinition()
      const source = new TestSource()
      const sink = new TestSink()
      withGraphIntentSource('load', () => {
        subgraph.add(source)
        subgraph.add(sink)
      })
      docRoutesInterior = (_route, _definitionId, interiorNodeId) =>
        interiorNodeId === sink.id
      docInteriorInputNames = () => ['image']

      source.connect(0, sink, 0)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedErrorTypes()).toEqual([
        'agent_crdt_unrepresentable_subgraph_connect',
      ])
      expect(reportedReasons()).toEqual(['endpoint_not_in_doc'])
    })

    it("surfaces a link from the definition's input node", async () => {
      const { subgraph } = seedRoutableDefinition()
      const sink = new TestSink()
      withGraphIntentSource('load', () => subgraph.add(sink))
      subgraph.addInput('image', 'IMAGE')
      docRoutesInterior = () => true
      docInteriorInputNames = () => ['image']

      subgraph.inputNode.slots[0].connect(sink.inputs[0], sink)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedErrorTypes()).toContain(
        'agent_crdt_unrepresentable_subgraph_connect',
      )
      expect(reportedReasons()).toContain('subgraph_io_endpoint')
    })

    it('surfaces a link inside a definition with two live instances', async () => {
      const { subgraph } = seedRoutableDefinition()
      const source = new TestSource()
      const sink = new TestSink()
      withGraphIntentSource('load', () => {
        subgraph.add(source)
        subgraph.add(sink)
        graph.add(createTestSubgraphNode(subgraph))
      })
      docRoutesInterior = () => true
      docInteriorInputNames = () => ['image']

      source.connect(0, sink, 0)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedErrorTypes()).toEqual([
        'agent_crdt_unrepresentable_subgraph_connect',
      ])
      expect(reportedReasons()).toEqual(['no_sole_host'])
    })

    it('drops the queued link of an interior add removed before it is sent', async () => {
      const { subgraph, host } = seedRoutableDefinition()
      docAddsInterior = () => true
      const source = new TestSource()
      const sink = new TestSink()

      subgraph.add(source)
      subgraph.add(sink)
      source.connect(0, sink, 0)
      subgraph.remove(sink)
      await afterFlush()

      expect(minted).toEqual([
        expect.objectContaining({
          op: 'add_node',
          path: [String(host.id)],
          node_id: source.id,
        }),
      ])
    })
  })

  it('surfaces a subgraph-interior node field write instead of minting it', async () => {
    const subgraph = createTestSubgraph({ rootGraph: graph })
    const interior = new TestSource()
    withGraphIntentSource('load', () => subgraph.add(interior))
    await afterFlush()
    minted.length = 0
    vi.mocked(reportError).mockClear()

    interior.title = 'renamed inside the subgraph'
    await afterFlush()

    expect(minted).toEqual([])
    expect(reportedErrorTypes()).toEqual([
      'agent_crdt_unrepresentable_subgraph_set_node_field',
    ])
  })

  it('drops a subgraph-interior clear with neither a wire op nor telemetry', async () => {
    const subgraph = createTestSubgraph({ rootGraph: graph })
    const interior = new TestSource()
    withGraphIntentSource('load', () => subgraph.add(interior))
    await afterFlush()
    minted.length = 0
    vi.mocked(reportError).mockClear()
    expect(subgraph.nodes).toContain(interior)

    subgraph.clear()
    await afterFlush()

    expect(subgraph.nodes).toEqual([])
    expect(minted).toEqual([])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('refuses to mint a command on a graph other than the bound root, reporting once per tick', async () => {
    const foreign = new LGraph()

    foreign.add(new TestSource())
    foreign.add(new TestSink())
    foreign.clear()
    await afterFlush()

    expect(minted).toEqual([])
    expect(reportedErrorTypes()).toEqual([
      'agent_crdt_op_for_unbound_graph',
      'agent_crdt_op_for_unbound_graph',
    ])
  })

  describe('a queued interior link that changes before the batch flushes', () => {
    it('is dropped when the link is removed before the flush', async () => {
      const { subgraph } = seedRoutableDefinition()
      docAddsInterior = () => true
      const source = new TestSource()
      const sink = new TestSink()
      subgraph.add(source)
      subgraph.add(sink)

      source.connect(0, sink, 0)
      sink.disconnectInput(0)
      await afterFlush()

      expect(minted.map((operation) => operation.op)).toEqual([
        'add_node',
        'add_node',
      ])
      expect(reportError).not.toHaveBeenCalled()
    })

    it('is omitted when its endpoint add cannot be minted', async () => {
      const { subgraph, host } = seedRoutableDefinition()
      docAddsInterior = () => true
      const source = new TestSource()
      const sink = new TestSink()
      subgraph.add(source)
      subgraph.add(sink)
      source.connect(0, sink, 0)
      vi.spyOn(source, 'serialize').mockImplementation(() => {
        throw new Error('private widget content')
      })

      await afterFlush()

      expect(minted).toEqual([
        expect.objectContaining({
          op: 'add_node',
          path: [String(host.id)],
          node_id: sink.id,
        }),
      ])
    })

    it('addresses the source slot the link holds when the add snapshot is taken', async () => {
      const { subgraph } = seedRoutableDefinition()
      docAddsInterior = () => true
      const source = new TestSource()
      source.addOutput('second', 'IMAGE')
      const sink = new TestSink()
      subgraph.add(source)
      subgraph.add(sink)

      source.connect(1, sink, 0)
      source.removeOutput(0)
      await afterFlush()

      const [, , connect] = minted
      expect(connect).toEqual(
        expect.objectContaining({ op: 'connect', from_slot: 0, to_slot: 0 }),
      )
      expect(minted[0]).toEqual(
        expect.objectContaining({
          node: expect.objectContaining({
            outputs: [expect.objectContaining({ name: 'second' })],
          }),
        }),
      )
    })

    it('addresses the target slot the link holds when the add snapshot is taken', async () => {
      const { subgraph } = seedRoutableDefinition()
      docAddsInterior = () => true
      const source = new TestSource()
      const sink = new TestSink()
      sink.addInput('second', 'IMAGE')
      subgraph.add(source)
      subgraph.add(sink)

      source.connect(0, sink, 1)
      sink.removeInput(0)
      await afterFlush()

      expect(minted[2]).toEqual(
        expect.objectContaining({ op: 'connect', from_slot: 0, to_slot: 0 }),
      )
    })
  })

  describe('an interior delete while the same document catches up', () => {
    let doc: object
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
      doc = {}
      boundDoc = { identity: doc, caughtUp: false, integrated: false }
    })

    function removeUnechoedInterior() {
      const { subgraph, host } = seedRoutableDefinition()
      const sink = new TestSink()
      withGraphIntentSource('load', () => subgraph.add(sink))
      subgraph.remove(sink)
      return { subgraph, host, sink }
    }

    it('is held, then routed once the document has caught up', async () => {
      const { host, sink } = removeUnechoedInterior()
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportError).not.toHaveBeenCalled()

      boundDoc = { identity: doc, caughtUp: true, integrated: true }
      unechoedInterior = ({ interiorNodeId }, take) =>
        take === true && interiorNodeId === sink.id
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
      await afterFlush()

      expect(minted).toEqual([
        expect.objectContaining({
          op: 'delete_node',
          path: [String(host.id)],
          node_id: sink.id,
        }),
      ])
      expect(reportError).not.toHaveBeenCalled()
    })

    it('is cancelled when the node is restored before the document catches up', async () => {
      const { subgraph, sink } = removeUnechoedInterior()
      const previous = await workflowJson(graph)
      withGraphIntentSource('load', () => subgraph.add(sink))
      emitGraphRestored({
        workflow: boundWorkflow,
        graph,
        previous,
        next: await workflowJson(graph),
      })
      await afterFlush()

      boundDoc = { identity: doc, caughtUp: true, integrated: true }
      unechoedInterior = () => true
      docRoutesInterior = () => true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
      await afterFlush()

      expect(minted).not.toContainEqual(
        expect.objectContaining({ op: 'delete_node' }),
      )
    })

    it('is cancelled when the restore rebuilds the definition', async () => {
      const { subgraph } = seedRoutableDefinition()
      const sink = new TestSink()
      withGraphIntentSource('load', () => subgraph.add(sink))
      const withSink = graph.serialize()
      subgraph.remove(sink)
      const withoutSink = await workflowJson(graph)
      withGraphIntentSource('load', () => graph.configure(withSink))
      expect(graph.subgraphs.get(subgraph.id)).not.toBe(subgraph)
      emitGraphRestored({
        workflow: boundWorkflow,
        graph,
        previous: withoutSink,
        next: await workflowJson(graph),
      })
      await afterFlush()

      boundDoc = { identity: doc, caughtUp: true, integrated: true }
      unechoedInterior = () => true
      docRoutesInterior = () => true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedErrorTypes()).toEqual([])
    })

    it.for([true, false])(
      'reports an unchecked route as unread (initially caught up: %s)',
      async (caughtUp) => {
        delete deps.docRoutesInteriorThroughHost
        boundDoc = { identity: doc, caughtUp, integrated: true }
        removeUnechoedInterior()
        await afterFlush()
        boundDoc = { identity: doc, caughtUp: true, integrated: true }
        await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
        await afterFlush()
        expect(minted).toEqual([])
        expect(reportedReasons()).toEqual(['doc_unread'])
      },
    )

    it('reports a root switch under the same document without routing the delete', async () => {
      removeUnechoedInterior()
      await afterFlush()
      rootGraphId = toRootGraphId('other-root-graph')
      boundDoc = { identity: doc, caughtUp: true, integrated: true }
      docRoutesInterior = () => true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedReasons()).toEqual(['root_switched'])
    })

    it('is dropped and surfaced when the document is replaced', async () => {
      removeUnechoedInterior()
      await afterFlush()

      boundDoc = { identity: {}, caughtUp: true, integrated: true }
      unechoedInterior = () => true
      docRoutesInterior = () => true
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedErrorTypes()).toEqual([
        'agent_crdt_unrepresentable_subgraph_node_delete',
      ])
      expect(reportedReasons()).toEqual(['doc_replaced'])
    })

    it('is surfaced at once when the document has already caught up', async () => {
      boundDoc = { identity: doc, caughtUp: true, integrated: true }
      removeUnechoedInterior()
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedErrorTypes()).toEqual([
        'agent_crdt_unrepresentable_subgraph_node_delete',
      ])
      expect(reportedReasons()).toEqual(['doc_refused'])
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26003#discussion_r5046036769
    it('is not called refused when the document caught up without being read', async () => {
      removeUnechoedInterior()
      await afterFlush()

      boundDoc = { identity: doc, caughtUp: true, integrated: false }
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedReasons()).toEqual(['doc_unread'])
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26003#discussion_r5046036773
    it('is not called replaced when the workflow is unbound', async () => {
      removeUnechoedInterior()
      await afterFlush()

      boundDoc = null
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedReasons()).toEqual(['doc_unbound'])
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26003#discussion_r5046036782
    it('reports each distinct reason in one definition before the next flush', async () => {
      const { subgraph } = seedRoutableDefinition()
      const first = new TestSink()
      const second = new TestSink()
      withGraphIntentSource('load', () => {
        subgraph.add(first)
        subgraph.add(second)
      })
      subgraph.remove(first)
      await afterFlush()
      boundDoc = { identity: {}, caughtUp: false, integrated: false }
      subgraph.remove(second)
      await afterFlush()

      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_RETRY_MS)
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_CATCH_UP_DEADLINE_MS)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedReasons()).toEqual(['doc_replaced', 'catch_up_timeout'])
    })

    it('is surfaced once the catch-up deadline passes', async () => {
      removeUnechoedInterior()
      await vi.advanceTimersByTimeAsync(PROMOTED_WRITE_CATCH_UP_DEADLINE_MS)
      await afterFlush()

      expect(minted).toEqual([])
      expect(reportedErrorTypes()).toEqual([
        'agent_crdt_unrepresentable_subgraph_node_delete',
      ])
      expect(reportedReasons()).toEqual(['catch_up_timeout'])
    })
  })

  describe('closing a workflow tab disposes its graph', () => {
    it.for([
      {
        name: 'release on close',
        dispose: (workflow: ReturnType<typeof temporaryWorkflowFor>) =>
          workflow.releaseGraph(),
      },
      {
        name: 'replacement by a new graph',
        dispose: (workflow: ReturnType<typeof temporaryWorkflowFor>) =>
          workflow.adoptGraph(new LGraph()),
      },
    ])('mints no clear of the bound document on $name', async ({ dispose }) => {
      seedGraph(graph)
      const workflow = temporaryWorkflowFor(graph)
      await afterFlush()

      dispose(workflow)
      await afterFlush()

      expect(graph.nodes).toEqual([])
      expect(minted).toEqual([])
      expect(reportError).not.toHaveBeenCalled()
    })

    it('mints no clear once the closed bound tab no longer resolves a root graph id', async () => {
      seedGraph(graph)
      const workflow = temporaryWorkflowFor(graph)
      await afterFlush()
      unbound = true

      workflow.releaseGraph()
      await afterFlush()

      expect(minted).toEqual([])
    })

    it('reports nothing when a background tab releases a graph that is not bound', async () => {
      const background = new LGraph()
      seedGraph(background)
      const workflow = temporaryWorkflowFor(background)
      await afterFlush()

      workflow.releaseGraph()
      await afterFlush()

      expect(background.nodes).toEqual([])
      expect(minted).toEqual([])
      expect(reportError).not.toHaveBeenCalled()
    })

    it('mints an edit a removal callback makes to the bound graph while a background tab is disposed', async () => {
      const { source: bound } = seedGraph(graph)
      const background = new LGraph()
      const { source: disposed } = seedGraph(background)
      disposed.onRemoved = () => {
        bound.title = 'Renamed by an extension'
      }
      const workflow = temporaryWorkflowFor(background)
      await afterFlush()

      workflow.releaseGraph()
      await afterFlush()

      expect(bound.title).toBe('Renamed by an extension')
      expect(minted).toEqual([
        {
          op: 'set_node_field',
          node_id: bound.id,
          field: 'title',
          value: 'Renamed by an extension',
        },
      ])
      expect(reportError).not.toHaveBeenCalled()
    })

    it('mints that edit when a subgraph of the disposed tab shares the bound graph’s id', async () => {
      const { source: bound } = seedGraph(graph)
      const background = new LGraph()
      const { source: disposed } = seedGraph(background)
      const colliding = createTestSubgraph({
        rootGraph: background,
        id: graph.id,
      })
      background.subgraphs.set(colliding.id, colliding)
      expect(colliding.id).toBe(graph.id)
      disposed.onRemoved = () => {
        bound.title = 'Renamed across a shared id'
      }
      const workflow = temporaryWorkflowFor(background)
      await afterFlush()

      workflow.releaseGraph()
      await afterFlush()

      expect(minted).toEqual([
        {
          op: 'set_node_field',
          node_id: bound.id,
          field: 'title',
          value: 'Renamed across a shared id',
        },
      ])
      expect(reportError).not.toHaveBeenCalled()
    })
  })

  describe('DynamicGroup rows', () => {
    function seedGroup() {
      const node = new TestDynamicGroup()
      function widget(name: string) {
        const found = node.widgets?.find((w) => w.name === name)
        if (!found) throw new Error(`Missing widget ${name}`)
        return found
      }
      withGraphIntentSource('load', () => {
        graph.add(node)
        widget('loras').value = 2
        widget('loras.1.lora_name').value = 'B'
        widget('loras.1.seed').value = 5
        widget('loras.1.seed.0').value = 'fixed'
      })
      return { node, widget }
    }

    it('mints the default of every field of a row added after a removal', async () => {
      const { node, widget } = seedGroup()

      widget('loras.1').callback?.(undefined)
      widget('loras.$add').callback?.(undefined)
      await afterFlush()

      const setWidget = (name: string, value: unknown) => ({
        op: 'set_widget',
        node_id: node.id,
        widget: name,
        value,
      })
      expect(minted).toEqual([
        setWidget('loras', 1),
        setWidget('loras', 2),
        setWidget('loras.1.lora_name', 'A'),
        setWidget('loras.1.seed', 1),
        setWidget('loras.1.seed.0', 'randomize'),
      ])
    })

    it('mints an added row default over a peer value the document holds at that index', async () => {
      const { node, widget } = seedGroup()
      docWidgetValue = (nodeId, name) =>
        nodeId === node.id && name === 'loras.1.lora_name' ? 'B' : undefined

      widget('loras.1').callback?.(undefined)
      widget('loras.$add').callback?.(undefined)
      await afterFlush()

      expect(minted).toContainEqual({
        op: 'set_widget',
        node_id: node.id,
        widget: 'loras.1.lora_name',
        value: 'A',
      })
    })

    function seedThreeRows() {
      const seeded = seedGroup()
      const { widget } = seeded
      withGraphIntentSource('load', () => {
        widget('loras').value = 3
        widget('loras.0.seed').value = 10
        widget('loras.1.seed').value = 11
        widget('loras.1.seed.0').value = 'increment'
        widget('loras.2.seed').value = 12
        widget('loras.2.seed.0').value = 'decrement'
      })
      return seeded
    }

    it('mints the shifted field values after a middle row is removed', async () => {
      const { node, widget } = seedThreeRows()

      widget('loras.1').callback?.(undefined)
      await afterFlush()

      const setWidget = (name: string, value: unknown) => ({
        op: 'set_widget',
        node_id: node.id,
        widget: name,
        value,
      })
      expect(minted).toEqual([
        setWidget('loras.1.lora_name', 'A'),
        setWidget('loras.1.seed', 12),
        setWidget('loras.1.seed.0', 'decrement'),
        setWidget('loras', 2),
      ])
    })

    it('does not mint a shifted field whose rename was refused', async () => {
      const { node, widget } = seedThreeRows()
      vi.spyOn(useWidgetValueStore(), 'renameWidget').mockReturnValue(undefined)

      widget('loras.1').callback?.(undefined)
      await afterFlush()

      expect(minted).toEqual([
        {
          op: 'set_widget',
          node_id: node.id,
          widget: 'loras',
          value: 2,
        },
      ])
    })

    it.for(['agent-remote', 'load'] as const)(
      'mints nothing for a row removed by a %s write',
      async (source) => {
        const { widget } = seedThreeRows()

        withGraphIntentSource(source, () => {
          widget('loras.1').callback?.(undefined)
        })
        await afterFlush()

        expect(widget('loras.1.seed').value).toBe(12)
        expect(minted).toEqual([])
      },
    )

    it.for(['agent-remote', 'load'] as const)(
      'mints nothing for a row added by a %s write',
      async (source) => {
        const { widget } = seedGroup()

        withGraphIntentSource(source, () => {
          widget('loras').value = 3
        })
        await afterFlush()

        expect(widget('loras.2.lora_name').value).toBe('A')
        expect(minted).toEqual([])
      },
    )

    it('mints null for an added field that has no value', async () => {
      const node = new TestEmptyComboGroup()
      withGraphIntentSource('load', () => graph.add(node))

      node.widgets?.find((w) => w.name === 'loras.$add')?.callback?.(undefined)
      await afterFlush()

      expect(minted).toEqual([
        expect.objectContaining({ widget: 'loras', value: 1 }),
        expect.objectContaining({ widget: 'loras.0.lora_name', value: null }),
      ])
    })

    it('mints nothing for a row added while the workflow is not doc-bound', async () => {
      const { widget } = seedGroup()
      bound = false

      widget('loras.$add').callback?.(undefined)
      await afterFlush()

      expect(widget('loras.2.lora_name').value).toBe('A')
      expect(minted).toEqual([])
    })
  })

  it('stops minting after detach', async () => {
    const { source } = seedGraph(graph)
    minter.detach()

    graph.add(new TestSource())
    source.widgets![0].value = 1
    await afterFlush()

    expect(minted).toEqual([])
  })

  describe('doc-bound root graph probe', () => {
    it('registers the probe on attach and answers only while enabled and doc-bound', () => {
      expect(isRootGraphDocBound(graph.id)).toBe(true)

      enabled = false
      expect(isRootGraphDocBound(graph.id)).toBe(false)
      enabled = true

      bound = false
      expect(isRootGraphDocBound(graph.id)).toBe(false)
      bound = true

      expect(isRootGraphDocBound(graph.id)).toBe(true)
    })

    it('leaves a canvas graph other than the bound workflow graph on local ids', () => {
      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26096#discussion_r5060225075
      expect(isRootGraphDocBound(graph.id)).toBe(true)

      rootGraphId = toRootGraphId('bound-root-graph')
      expect(isRootGraphDocBound(graph.id)).toBe(false)
      expect(isRootGraphDocBound('bound-root-graph')).toBe(false)

      unbound = true
      expect(isRootGraphDocBound(graph.id)).toBe(true)
    })

    it('unregisters the probe on detach', () => {
      expect(isRootGraphDocBound(graph.id)).toBe(true)

      minter.detach()

      expect(isRootGraphDocBound(graph.id)).toBe(false)
    })
  })
})

describe('wireNodeSnapshot widget form (schema A24)', () => {
  function nodeDef(
    name: string,
    required: NonNullable<ComfyNodeDefV1['input']>['required'],
  ): ComfyNodeDefV1 {
    return {
      name,
      display_name: name,
      category: 'test',
      python_module: 'custom_nodes.test',
      description: '',
      input: { required },
      output: [],
      output_name: [],
      output_is_list: [],
      output_node: false,
    }
  }

  function nodeWith(
    type: string,
    build: (node: LGraphNode) => void,
  ): LGraphNode {
    const node = new LGraphNode(type, type)
    node.serialize_widgets = true
    build(node)
    return node
  }

  it.for([
    {
      case: 'an extension widget the definition does not describe',
      definitions: [
        nodeDef('Display Int', {
          input: ['INT', { forceInput: true }],
        }),
      ],
      type: 'Display Int',
      build: (n: LGraphNode) => {
        n.addInput('input', 'INT')
        n.addWidget('text', 'output', '', () => {})
        n.addWidget('button', 'copy', 'copy', () => {})
      },
      values: { output: '' },
      order: ['output'],
    },
    {
      case: 'widgets the definition fully describes',
      definitions: [nodeDef('Described', { steps: ['INT', {}] })],
      type: 'Described',
      build: (n: LGraphNode) => {
        n.addWidget('number', 'steps', 20, () => {})
      },
      values: { steps: 20 },
      order: ['steps'],
    },
    {
      case: 'a companion linked to a described widget',
      definitions: [nodeDef('Seeded', { seed: ['INT', {}] })],
      type: 'Seeded',
      build: (n: LGraphNode) => {
        const seed = n.addWidget('number', 'seed', 1, () => {})
        const control = n.addWidget(
          'combo',
          'control_after_generate',
          'fixed',
          () => {},
          { values: ['fixed', 'randomize'] },
        )
        seed.linkedWidgets = [control]
      },
      values: { seed: 1, control_after_generate: 'fixed' },
      order: ['seed', 'control_after_generate'],
    },
    {
      case: 'a class with no definition',
      definitions: [],
      type: 'Undefined Class',
      build: (n: LGraphNode) => {
        n.addWidget('text', 'output', '', () => {})
      },
      values: { output: '' },
      order: ['output'],
    },
    {
      case: 'integer-like widget names',
      definitions: [],
      type: 'Integer Names',
      build: (n: LGraphNode) => {
        n.addWidget('text', '2', 'two', () => {})
        n.addWidget('text', '1', 'one', () => {})
      },
      values: { '2': 'two', '1': 'one' },
      order: ['2', '1'],
    },
  ])(
    'declares the live widget order for $case',
    ({ definitions, type, build, values, order }) => {
      useNodeDefStore().updateNodeDefs(definitions)
      const node = nodeWith(type, build)

      expect(wireNodeSnapshot(node)).toMatchObject({
        widgets_values: values,
        widgets_values_form: { order },
      })
    },
  )

  it.for([
    {
      case: 'a dynamic group input',
      definition: nodeDef('Dynamic', { mode: ['COMFY_DYNAMICGROUP_V3', {}] }),
      build: (n: LGraphNode) => {
        n.addWidget('number', 'mode.0.steps', 4, () => {})
      },
    },
    {
      case: 'an autogrow input',
      definition: nodeDef('Dynamic', { mode: ['COMFY_AUTOGROW_V3', {}] }),
      build: (n: LGraphNode) => {
        n.addWidget('number', 'mode.steps', 4, () => {})
      },
    },
    {
      case: 'no value widgets',
      definition: nodeDef('Dynamic', {}),
      build: (n: LGraphNode) => {
        n.addWidget('button', 'refresh', 'refresh', () => {})
      },
    },
    {
      case: 'an unnamed value widget',
      definition: nodeDef('Dynamic', {}),
      build: (n: LGraphNode) => {
        n.addWidget('text', 'prompt', 'a', () => {})
        n.addWidget('text', '', 'b', () => {})
      },
    },
    {
      case: 'two value widgets sharing a name',
      definition: nodeDef('Dynamic', {}),
      build: (n: LGraphNode) => {
        n.addWidget('text', 'prompt', 'a', () => {})
        n.addWidget('text', 'prompt', 'b', () => {})
      },
    },
  ])('declares no form for a node with $case', ({ definition, build }) => {
    useNodeDefStore().addNodeDef(definition)
    const node = nodeWith('Dynamic', build)

    expect(wireNodeSnapshot(node)).not.toHaveProperty('widgets_values_form')
  })

  it('declares the filtered form when serialization removes a widget', () => {
    useNodeDefStore().addNodeDef(nodeDef('Dynamic', {}))
    const node = nodeWith('Dynamic', (n) => {
      n.addWidget('text', 'prompt', 'a', () => {})
      n.addWidget('text', 'extra', 'b', () => {})
      new LGraph().add(n)
      n.onSerialize = () => {
        n.widgets?.pop()
      }
    })

    expect(wireNodeSnapshot(node)).toMatchObject({
      widgets_values: { prompt: 'a' },
      widgets_values_form: { order: ['prompt'] },
    })
  })

  it('declares the form for a node built by the real widget constructors', () => {
    const required = {
      seed: ['INT', { default: 1, control_after_generate: true }],
      sampler_name: [['euler', 'dpmpp_2m'], {}],
      model: ['MODEL', {}],
    } satisfies NonNullable<ComfyNodeDefV1['input']>['required']
    useNodeDefStore().addNodeDef(nodeDef('Real Sampler', required))
    const node = nodeWith('Real Sampler', (n) => {
      for (const [name, spec] of Object.entries(required))
        useLitegraphService().addNodeInput(
          n,
          transformInputSpecV1ToV2(spec, { name }),
        )
    })

    expect(wireNodeSnapshot(node)?.widgets_values_form).toEqual({
      order: ['seed', 'control_after_generate', 'sampler_name'],
    })
  })

  it('declares and applies a prompt-only value present before node creation', () => {
    const node = nodeWith('Prompt Only', (n) => {
      const prompt = n.addWidget('number', 'prompt', 7, () => {})
      prompt.serialize = false
      prompt.options.serialize = true
      n.addWidget('number', 'saved', 11, () => {})
    })
    const snapshot = wireNodeSnapshot(node)!
    const catalog: WidgetCatalog = { types: {} }
    const doc = mint({ nodes: [], links: [] }, catalog)

    expect(snapshot).toMatchObject({
      widgets_values: { prompt: 7, saved: 11 },
      widgets_values_form: { order: ['prompt', 'saved'] },
    })
    expect(
      applyOps(
        doc,
        mintWireOps(
          [
            {
              op: 'add_node',
              node_id: snapshot.id,
              class_type: snapshot.type,
              pos: [0, 0],
              node: snapshot,
            },
            {
              op: 'set_widget',
              node_id: snapshot.id,
              widget: 'prompt',
              value: 8,
            },
          ],
          { actor: 'human:user:tab', baseVersion: 1 },
        ),
        catalog,
      ).outcomes,
    ).toEqual([
      expect.objectContaining({ outcome: 'applied' }),
      expect.objectContaining({ outcome: 'applied' }),
    ])
    expect(project(doc, catalog).nodes).toEqual([
      expect.objectContaining({
        widgets_values: { prompt: 8, saved: 11 },
        widgets_values_form: { order: ['prompt', 'saved'] },
      }),
    ])
    doc.destroy()
  })

  it('replaces a form the node carried in from a loaded projection with its live order', () => {
    useNodeDefStore().addNodeDef(nodeDef('Described', { steps: ['INT', {}] }))
    const node = nodeWith('Described', (n) => {
      n.addWidget('number', 'steps', 20, () => {})
    })
    node.configure(
      Object.assign(node.serialize(), {
        widgets_values_form: { order: ['steps', 'gone'] },
      }),
    )

    expect(wireNodeSnapshot(node)?.widgets_values_form).toEqual({
      order: ['steps'],
    })
  })

  it.for<{ catalogCase: string; catalog: WidgetCatalog }>([
    {
      catalogCase: 'lists no widgets for the class',
      catalog: { types: { Described: { widget_order: [] } } },
    },
    {
      catalogCase: 'does not list the class',
      catalog: { types: {} },
    },
  ])(
    'mints a described node the applier accepts when the catalog $catalogCase',
    ({ catalog }) => {
      useNodeDefStore().addNodeDef(nodeDef('Described', { steps: ['INT', {}] }))
      const node = nodeWith('Described', (n) => {
        n.addWidget('number', 'steps', 20, () => {})
      })
      const snapshot = wireNodeSnapshot(node)!
      const doc = mint({ nodes: [], links: [] }, catalog)

      const result = applyOps(
        doc,
        mintWireOps(
          [
            {
              op: 'add_node',
              node_id: snapshot.id,
              class_type: snapshot.type,
              pos: [0, 0],
              node: snapshot,
            },
          ],
          {
            actor: 'human:user:tab',
            baseVersion: 1,
          },
        ),
        catalog,
      )

      expect(result.outcomes).toEqual([
        expect.objectContaining({ outcome: 'applied' }),
      ])
      expect(project(doc, catalog).nodes).toEqual([
        expect.objectContaining({
          type: 'Described',
          widgets_values: { steps: 20 },
          widgets_values_form: { order: ['steps'] },
        }),
      ])
      doc.destroy()
    },
  )

  it('keeps a catalogued dynamic combo writable after its selection changes', () => {
    useNodeDefStore().addNodeDef(
      nodeDef('Dynamic', { mode: ['COMFY_DYNAMICCOMBO_V3', {}] }),
    )
    const node = nodeWith('Dynamic', (n) => {
      n.addWidget('combo', 'mode', 'a', () => {}, { values: ['a', 'b'] })
      n.addWidget('number', 'mode.steps', 4, () => {})
    })
    const catalog: WidgetCatalog = {
      types: {
        Dynamic: {
          widget_order: ['mode', 'mode.steps'],
          dynamic_combos: {
            mode: {
              default: 'a',
              options: {
                a: { widgets: ['mode.steps'], defaults: { 'mode.steps': 4 } },
                b: { widgets: ['mode.other'], defaults: { 'mode.other': 0 } },
              },
            },
          },
        },
      },
    }
    const snapshot = wireNodeSnapshot(node)!
    expect(snapshot).toMatchObject({
      widgets_values: ['a', 4],
      widgets_values_form: { order: ['mode', 'mode.steps'] },
    })
    const doc = mint({ nodes: [], links: [] }, catalog)
    const operations: GraphOperation[] = [
      {
        op: 'add_node',
        node_id: node.id,
        class_type: 'Dynamic',
        pos: [0, 0],
        node: snapshot,
      },
      { op: 'set_widget', node_id: node.id, widget: 'mode', value: 'b' },
      { op: 'set_widget', node_id: node.id, widget: 'mode.other', value: 7 },
    ]

    const { outcomes } = applyOps(
      doc,
      mintWireOps(operations, { actor: 'human:user:tab', baseVersion: 1 }),
      catalog,
    )

    expect(outcomes.map((outcome) => outcome.outcome)).toEqual([
      'applied',
      'applied',
      'applied',
    ])
    expect(project(doc, catalog).nodes[0]?.widgets_values).toEqual(['b', 7])
    doc.destroy()
  })

  it('keeps a nested dynamic group row count writable through the catalog', () => {
    useNodeDefStore().addNodeDef(
      nodeDef('Nested Group', {
        mode: [
          'COMFY_DYNAMICCOMBO_V3',
          {
            options: [
              {
                key: 'grouped',
                inputs: {
                  required: {
                    rows: [
                      'COMFY_DYNAMICGROUP_V3',
                      {
                        template: {
                          required: { field: ['STRING', { default: '' }] },
                        },
                      },
                    ],
                  },
                },
              },
            ],
          },
        ],
      }),
    )
    const node = nodeWith('Nested Group', (n) => {
      n.addWidget('combo', 'mode', 'grouped', () => {}, {
        values: ['grouped'],
      })
      n.addWidget('number', 'mode.rows', 1, () => {})
      n.addWidget('text', 'mode.rows.0.field', 'first', () => {})
    })
    const catalog: WidgetCatalog = {
      types: {
        'Nested Group': {
          widget_order: ['mode', 'mode.rows'],
          dynamic_groups: {
            'mode.rows': {
              min: 0,
              max: 3,
              widgets: ['field'],
              defaults: { field: '' },
            },
          },
        },
      },
    }
    const snapshot = wireNodeSnapshot(node)!
    expect(snapshot).not.toHaveProperty('widgets_values_form')
    const doc = mint({ nodes: [], links: [] }, catalog)

    const { outcomes } = applyOps(
      doc,
      mintWireOps(
        [
          {
            op: 'add_node',
            node_id: node.id,
            class_type: 'Nested Group',
            pos: [0, 0],
            node: snapshot,
          },
          {
            op: 'set_widget',
            node_id: node.id,
            widget: 'mode.rows',
            value: 2,
          },
        ],
        { actor: 'human:user:tab', baseVersion: 1 },
      ),
      catalog,
    )

    expect(outcomes.map((outcome) => outcome.outcome)).toEqual([
      'applied',
      'applied',
    ])
    expect(project(doc, catalog).nodes[0]?.widgets_values).toEqual([
      'grouped',
      2,
      'first',
      '',
    ])
    doc.destroy()
  })

  it('applies an uncatalogued dynamic combo from its producer form', () => {
    useNodeDefStore().addNodeDef(
      nodeDef('Dynamic', { mode: ['COMFY_DYNAMICCOMBO_V3', {}] }),
    )
    const node = nodeWith('Dynamic', (n) => {
      n.addWidget('combo', 'mode', 'a', () => {}, { values: ['a', 'b'] })
      n.addWidget('number', 'mode.steps', 4, () => {})
    })
    const snapshot = wireNodeSnapshot(node)!
    const catalog: WidgetCatalog = { types: {} }
    const doc = mint({ nodes: [], links: [] }, catalog)

    const { outcomes } = applyOps(
      doc,
      mintWireOps(
        [
          {
            op: 'add_node',
            node_id: node.id,
            class_type: 'Dynamic',
            pos: [0, 0],
            node: snapshot,
          },
        ],
        { actor: 'human:user:tab', baseVersion: 1 },
      ),
      catalog,
    )

    expect(outcomes).toEqual([expect.objectContaining({ outcome: 'applied' })])
    expect(project(doc, catalog).nodes).toEqual([
      expect.objectContaining({
        widgets_values: ['a', 4],
        widgets_values_form: { order: ['mode', 'mode.steps'] },
      }),
    ])
    doc.destroy()
  })

  it('applies an uncatalogued node whose hook replaced the positional array', () => {
    useNodeDefStore().addNodeDef(nodeDef('PackPrivate', {}))
    const graph = new LGraph()
    const node = nodeWith('PackPrivate', (n) => {
      n.addWidget('text', 'prompt', 'kept', () => {})
      n.onSerialize = (data: ISerialisedNode) => {
        data.widgets_values = ['kept', 'pack private state']
      }
    })
    graph.add(node)
    const catalog: WidgetCatalog = { types: {} }
    const snapshot = wireNodeSnapshot(node)
    assert.exists(snapshot)
    expect(snapshot).toMatchObject({
      widgets_values: { prompt: 'kept' },
      widgets_values_form: { order: ['prompt'] },
    })
    const { widgets_values_form: _form, ...undeclared } = snapshot
    const addNode = (payload: typeof snapshot): GraphOperation => ({
      op: 'add_node',
      node_id: node.id,
      class_type: 'PackPrivate',
      pos: [0, 0],
      node: payload,
    })
    const declaredDoc = mint({ nodes: [], links: [] }, catalog)
    const undeclaredDoc = mint({ nodes: [], links: [] }, catalog)

    expect(applyMinted(declaredDoc, [addNode(snapshot)], catalog)).toEqual([
      'applied',
    ])
    expect(project(declaredDoc, catalog).nodes).toEqual([
      expect.objectContaining({ widgets_values: { prompt: 'kept' } }),
    ])
    expect(
      applyOutcomes(undeclaredDoc, [addNode(undeclared)], catalog),
    ).toEqual([
      expect.objectContaining({
        reason: expect.objectContaining({ code: 'uncatalogued_widget_write' }),
      }),
    ])
    declaredDoc.destroy()
    undeclaredDoc.destroy()
  })

  it('sends a subgraph host positionally, without reaching the form proof', () => {
    const graph = new LGraph()
    const subgraph = createTestSubgraph({
      rootGraph: graph,
      inputs: [{ name: 'text', type: 'STRING' }],
    })
    graph.subgraphs.set(subgraph.id, subgraph)
    const host = createTestSubgraphNode(subgraph)
    host.serialize_widgets = true
    graph.add(host)
    const interior = LiteGraph.createNode('TestPrompt')
    assert.exists(interior)
    subgraph.add(interior)
    subgraph.inputNode.slots[0].connect(interior.inputs[0], interior)

    const snapshot = wireNodeSnapshot(host)

    expect(host.serialize().widgets_values_named).toEqual({
      text: 'an interior default',
    })
    expect(snapshot?.widgets_values).toEqual(['an interior default'])
    expect(snapshot).not.toHaveProperty('widgets_values_form')
  })

  it('omits the form when a class rewrites the named keys after core', () => {
    class RewritesAfterCore extends LGraphNode {
      override serializeFromStoreState(
        ...args: Parameters<LGraphNode['serializeFromStoreState']>
      ): ISerialisedNode {
        const serialized = super.serializeFromStoreState(...args)
        serialized.widgets_values_named = { prompt: 'a' }
        return serialized
      }
    }
    const node = new RewritesAfterCore('LastWriter', 'LastWriter')
    node.serialize_widgets = true
    node.addWidget('text', 'prompt', 'a', () => {})
    node.addWidget('text', 'extra', 'b', () => {})
    new LGraph().add(node)

    expect(wireNodeSnapshot(node)).not.toHaveProperty('widgets_values_form')
  })

  describe('missing-node placeholders keep their saved values', () => {
    function placeholder(
      saved: Partial<ISerialisedNode>,
      configure?: (node: LGraphNode) => void,
    ) {
      const node = new LGraphNode('GoneType', 'GoneType')
      node.serialize_widgets = true
      node.last_serialization = {
        id: 1,
        type: 'GoneType',
        pos: [0, 0],
        size: [100, 50],
        flags: {},
        order: 0,
        mode: 0,
        ...saved,
      }
      new LGraph().add(node)
      configure?.(node)
      return node
    }

    it('keeps positional and named values for a fresh placeholder', () => {
      const node = placeholder({
        widgets_values: [17, 42],
        widgets_values_named: { a: 17, b: 42 },
      })
      expect(wireNodeSnapshot(node)).toMatchObject({
        widgets_values: [17, 42],
        widgets_values_named: { a: 17, b: 42 },
      })
    })

    it('keeps values for a muted placeholder whose error flag was cleared', () => {
      const node = placeholder(
        {
          widgets_values: [17, 42],
          widgets_values_named: { a: 17, b: 42 },
        },
        (n) => {
          n.has_errors = false
          n.mode = 2
        },
      )
      expect(wireNodeSnapshot(node)).toMatchObject({
        widgets_values: [17, 42],
        widgets_values_named: { a: 17, b: 42 },
      })
    })

    it('keeps the named map when the placeholder has no positional array', () => {
      const node = placeholder({ widgets_values_named: { a: 17, b: 42 } })
      const snapshot = wireNodeSnapshot(node)
      expect(snapshot?.widgets_values_named).toEqual({ a: 17, b: 42 })
    })

    it('drops a name-keyed widgets_values so the host sees only the named map', () => {
      const node = placeholder({
        widgets_values: {
          a: 17,
          b: 42,
        } as unknown as ISerialisedNode['widgets_values'],
        widgets_values_named: { a: 17, b: 42 },
      })
      const snapshot = wireNodeSnapshot(node)
      expect(snapshot).not.toHaveProperty('widgets_values')
      expect(snapshot?.widgets_values_named).toEqual({ a: 17, b: 42 })
    })
  })

  describe('FRONT-3710: widgets the pinned catalog does not list', () => {
    function addThenEdit(
      node: LGraphNode,
      edits: { widget: string; value: unknown }[],
      catalog: WidgetCatalog,
    ) {
      const snapshot = wireNodeSnapshot(node)
      assert.exists(snapshot)
      const doc = mint({ nodes: [], links: [] }, catalog)
      const outcomes = applyMinted(
        doc,
        [
          {
            op: 'add_node',
            node_id: node.id,
            class_type: node.type,
            pos: [0, 0],
            node: snapshot,
          },
          ...edits.map(({ widget, value }): GraphOperation => ({
            op: 'set_widget',
            node_id: node.id,
            widget,
            value,
          })),
        ],
        catalog,
      )
      const projected = project(doc, catalog).nodes
      doc.destroy()
      return { outcomes, projected }
    }

    it.for<{ catalogCase: string; catalog: WidgetCatalog }>([
      {
        catalogCase: 'lists no widgets for the class',
        catalog: { types: { PackSeed: { widget_order: [] } } },
      },
      {
        catalogCase: 'does not list the class',
        catalog: { types: {} },
      },
    ])(
      'applies a human edit of a companion linked from an extension-only widget when the catalog $catalogCase',
      ({ catalog }) => {
        useNodeDefStore().addNodeDef(
          nodeDef('PackSeed', { image: ['IMAGE', {}] }),
        )
        const node = nodeWith('PackSeed', (n) => {
          n.addInput('image', 'IMAGE')
          const seed = n.addWidget('number', 'seed', 1, () => {})
          const control = n.addWidget(
            'combo',
            'control_after_generate',
            'fixed',
            () => {},
            { values: ['fixed', 'randomize'] },
          )
          seed.linkedWidgets = [control]
        })

        const { outcomes, projected } = addThenEdit(
          node,
          [{ widget: 'control_after_generate', value: 'randomize' }],
          catalog,
        )

        expect(outcomes).toEqual(['applied', 'applied'])
        expect(projected).toEqual([
          expect.objectContaining({
            widgets_values: { seed: 1, control_after_generate: 'randomize' },
          }),
        ])
      },
    )

    it('applies a human edit of a dotted dynamic child the pinned catalog does not list', () => {
      useNodeDefStore().addNodeDef(
        nodeDef('Dynamic', { mode: ['COMFY_DYNAMICCOMBO_V3', {}] }),
      )
      const node = nodeWith('Dynamic', (n) => {
        n.addWidget('combo', 'mode', 'a', () => {}, { values: ['a', 'b'] })
        n.addWidget('number', 'mode.steps', 4, () => {})
        n.addWidget('number', 'mode.x', 1, () => {})
      })
      const catalog: WidgetCatalog = {
        types: {
          Dynamic: {
            widget_order: ['mode', 'mode.steps'],
            dynamic_combos: {
              mode: {
                default: 'a',
                options: {
                  a: {
                    widgets: ['mode.steps'],
                    defaults: { 'mode.steps': 4 },
                  },
                  b: {
                    widgets: ['mode.other'],
                    defaults: { 'mode.other': 0 },
                  },
                },
              },
            },
          },
        },
      }

      const { outcomes } = addThenEdit(
        node,
        [{ widget: 'mode.x', value: 7 }],
        catalog,
      )

      expect(outcomes).toEqual(['applied', 'applied'])
    })
  })
})
