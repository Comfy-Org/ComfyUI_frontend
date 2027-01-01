import {
  applyOps,
  linksMap,
  nodesMap,
  OPAQUE_WIDGETS_KEY,
} from '@comfyorg/comfy-multi-player'
import type {
  Op,
  WidgetCatalog,
  WorkflowJSON,
} from '@comfyorg/comfy-multi-player'
import type { GraphOrSubgraph } from '@comfyorg/graph-model/entityRegistry'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'
import { transformInputSpecV1ToV2 } from '@comfyorg/object-info-parser/migration'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { NodeAddSource } from '@comfyorg/telemetry/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { isPlainObject, omit } from 'es-toolkit'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import * as Y from 'yjs'

import { markDynamicGroupController } from '@/core/graph/widgets/dynamicGroupDiagnostics'
import { addValueControlWidget } from '@/core/graph/widgets/valueControlWidgets'
import { onGraphIntent } from '@/lib/litegraph/src/graphIntents'
import type { GraphIntentEvent } from '@/lib/litegraph/src/graphIntents'
import {
  LGraph,
  LGraphNode,
  LiteGraph,
  SubgraphNode,
} from '@/lib/litegraph/src/litegraph'
import type {
  ISerialisedNode,
  LGraphCanvas,
} from '@/lib/litegraph/src/litegraph'
import { NODE_CREATION_GRAPH_FACTORY } from '@/lib/litegraph/src/nodeConstruction'
import type { NodeConstructionCapability } from '@/lib/litegraph/src/nodeConstruction'
import {
  createTestSubgraph,
  createTestSubgraphData,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import {
  hideInput,
  isInputHidden,
  showInput,
} from '@/lib/litegraph/src/subgraph/hiddenInputsProperty'
import { getCurrentNodeAddSource } from '@/platform/telemetry/nodeAdded/nodeAddSource'
import { useLitegraphService } from '@/services/litegraphService'

import { followedDoc } from './__fixtures__/followedDoc'
import { MAX_SEPARATED_BATCH } from './batchPlacement'
import { attachDocOpMinter } from './docOpMinter'
import type { GraphOperation } from './graphOperations'
import {
  LiveGraphApplier,
  readDocGroups,
  readDocWidgetValue,
} from './liveGraphApplier'
import type {
  HeldLinkInput,
  LiveGraphApplierDeps,
  RemoteApplyContext,
} from './liveGraphApplier'
import { mintWireOps } from './opEnvelope'
import { changesForRejectedOps } from './rejectedOpChanges'

class TestSource extends LGraphNode {
  constructor() {
    super('Test Source')
    this.addWidget('number', 'steps', 20, () => {})
    this.addOutput('image', 'IMAGE')
    this.serialize_widgets = true
  }
}

class TestRangedWidgets extends LGraphNode {
  constructor() {
    super('Test Ranged Widgets')
    this.addWidget('number', 'cfg', 5, () => {}, {
      min: 0,
      max: 10,
      precision: 1,
    })
    this.addWidget('combo', 'sampler', 'euler', () => {}, {
      values: ['euler', 'dpm'],
    })
    this.serialize_widgets = true
  }
}

class TestTwinOutputs extends LGraphNode {
  constructor() {
    super('Test Twin Outputs')
    this.addOutput('IMAGE', 'IMAGE')
    this.addOutput('IMAGE', 'IMAGE')
  }
}

class TestSink extends LGraphNode {
  constructor() {
    super('Test Sink')
    this.addInput('image', 'IMAGE')
  }
}

class TestThrowingConfigure extends LGraphNode {
  override onConfigure(): void {
    throw new Error('configure exploded')
  }
}

class TestOverflowWidgets extends LGraphNode {
  constructor() {
    super('Test Overflow Widgets')
    this.addWidget('number', 'known', 10, () => {})
    const transient = this.addWidget('number', 'transient', 20, () => {})
    transient.serialize = false
    transient.options.serialize = false
    this.addWidget('number', 'overflow', 30, () => {})
    this.serialize_widgets = true
  }
}

class TestSeededOverflow extends LGraphNode {
  constructor() {
    super('Test Seeded Overflow')
    this.addWidget('number', 'known', 10, () => {})
    const seed = this.addWidget('number', 'seed', 0, () => {})
    addValueControlWidget(this, seed, 'fixed')
    this.serialize_widgets = true
  }
}

class TestPlainWidgets extends LGraphNode {
  constructor() {
    super('Test Plain Widgets')
    this.addWidget('number', 'known', 10, () => {})
    this.addWidget('number', 'addedAfterCatalog', 20, () => {})
    this.serialize_widgets = true
  }
}

class TestPromptOnlyWidgets extends LGraphNode {
  constructor() {
    super('Test Prompt Only Widgets')
    const prompt = this.addWidget('number', 'prompt', 7, () => {})
    prompt.serialize = false
    prompt.options.serialize = true
    this.addWidget('number', 'saved', 11, () => {})
    this.serialize_widgets = true
  }
}

function addReferenceImageWidgets(node: LGraphNode) {
  for (let index = 0; index < 20; index++) {
    node.addWidget(
      'number',
      `model.reference_images.image_${index}.control_after_generate`,
      index,
      () => {},
    )
  }
}

function addTwoPromotedWidgets(graph: LGraph) {
  const subgraph = createTestSubgraph({
    rootGraph: graph,
    inputs: [
      { name: 'first', type: 'number' },
      { name: 'second', type: 'number' },
    ],
  })
  const interior = new LGraphNode('Interior')
  for (const name of ['first', 'second']) {
    const input = interior.addInput(name, 'number')
    input.widget = { name }
    interior.addWidget('number', name, 1, () => {})
  }
  subgraph.add(interior)
  for (const input of interior.inputs) {
    subgraph.inputNode.slots
      .find((slot) => slot.name === input.name)
      ?.connect(input, interior)
  }
  const host = createTestSubgraphNode(subgraph, { id: 100 })
  graph.add(host)
  return host
}

function addWideDiagnosticWidgets(node: LGraphNode): void {
  for (let index = 0; index < 20; index++)
    node.addWidget('number', `wide_${index}`, index, () => {})
}

/** Restores its name-keyed widget record in `onConfigure`, as VHS `useKVState` does. */
class TestRecordRestore extends LGraphNode {
  videopreview: unknown

  constructor() {
    super('Test Record Restore')
    this.addWidget('number', 'known', 10, () => {})
    this.addWidget('number', 'addedAfterCatalog', 20, () => {})
    this.serialize_widgets = true
  }

  override onConfigure(info: ISerialisedNode): void {
    const record: unknown = info.widgets_values
    if (!isPlainObject(record)) return
    for (const widget of this.widgets ?? []) {
      if (Object.hasOwn(record, widget.name))
        widget.value = record[widget.name] as WidgetValue
    }
    this.videopreview = record.videopreview
  }
}

/** Mounts a sub-widget from its own setter, the way `dynamicComboWidget` does. */
class TestGrowingWidgets extends LGraphNode {
  constructor() {
    super('Test Growing Widgets')
    const mode = this.addWidget('combo', 'mode', 'creative', () => {}, {
      values: ['creative', 'faithful'],
    })
    let selected: unknown = 'creative'
    Object.defineProperty(mode, 'value', {
      configurable: true,
      get: () => selected,
      set: (next: unknown) => {
        selected = next
        const mounted = this.widgets?.some(({ name }) => name === 'mode.detail')
        if (next === 'faithful' && mounted !== true) {
          this.addWidget('number', 'mode.detail', 80, () => {})
        }
      },
    })
    this.serialize_widgets = true
  }
}

class TestPromptOnlyGrowingWidgets extends LGraphNode {
  constructor() {
    super('Test Prompt-only Growing Widgets')
    const mode = this.addWidget('combo', 'mode', 'first', () => {}, {
      values: ['first', 'second'],
      serialize: true,
    })
    mode.serialize = false
    let selected: unknown = 'first'
    Object.defineProperty(mode, 'value', {
      configurable: true,
      get: () => selected,
      set: (next: unknown) => {
        selected = next
        this.widgets = this.widgets?.filter(
          ({ name }) => name !== 'mode.detail',
        )
        this.addWidget('number', 'mode.detail', 80, () => {})
      },
    })
    this.addWidget('number', 'mode.detail', 80, () => {})
    this.serialize_widgets = true
  }
}

/** Mounts TWO sub-widgets from its own setter, as an option group expands. */
class TestTwoGrowing extends LGraphNode {
  constructor() {
    super('Test Two Growing')
    const mode = this.addWidget('combo', 'mode', 'creative', () => {}, {
      values: ['creative', 'faithful', 'second'],
    })
    let selected: unknown = 'creative'
    Object.defineProperty(mode, 'value', {
      configurable: true,
      get: () => selected,
      set: (next: unknown) => {
        selected = next
        this.widgets = this.widgets?.filter(
          ({ name }) => name !== 'mode.a' && name !== 'mode.b',
        )
        if (next === 'faithful') {
          this.addWidget('number', 'mode.a', 80, () => {})
          this.addWidget('number', 'mode.b', 70, () => {})
        } else if (next === 'second') {
          this.addWidget('number', 'mode.a', 40, () => {})
          this.addWidget('number', 'mode.b', 30, () => {})
        }
      },
    })
    this.serialize_widgets = true
  }
}

class TestNestedGrowing extends LGraphNode {
  constructor() {
    super('Test Nested Growing')
    const mode = this.addWidget('combo', 'mode', 'creative', () => {}, {
      values: ['creative', 'faithful'],
    })
    let selected: unknown = 'creative'
    Object.defineProperty(mode, 'value', {
      configurable: true,
      get: () => selected,
      set: (next: unknown) => {
        selected = next
        const mounted = this.widgets?.some(({ name }) => name === 'mode.inner')
        if (next === 'faithful' && mounted !== true) {
          const inner = this.addWidget('combo', 'mode.inner', 'off', () => {}, {
            values: ['off', 'on'],
          })
          let innerSelected: unknown = 'off'
          Object.defineProperty(inner, 'value', {
            configurable: true,
            get: () => innerSelected,
            set: (innerNext: unknown) => {
              innerSelected = innerNext
              const nested = this.widgets?.some(
                ({ name }) => name === 'mode.inner.x',
              )
              if (innerNext === 'on' && nested !== true)
                this.addWidget('number', 'mode.inner.x', 1, () => {})
            },
          })
        }
      },
    })
    this.serialize_widgets = true
  }
}

class TestSelectionCombo extends LGraphNode {
  constructor() {
    super('Test Selection Combo')
    const model = this.addWidget('combo', 'model', 'seedream', () => {}, {
      values: ['seedream', 'reference'],
    })
    let selected: unknown = 'seedream'
    const mount = (next: unknown) => {
      this.widgets = this.widgets?.filter(
        ({ name }) => !name.startsWith('model.'),
      )
      if (next === 'seedream')
        this.addWidget('number', 'model.size_preset', 1, () => {})
      else if (next === 'reference') {
        this.addWidget('string', 'model.task_type', 'edit', () => {})
        this.addWidget('number', 'model.strength', 5, () => {})
      }
    }
    Object.defineProperty(model, 'value', {
      configurable: true,
      get: () => selected,
      set: (next: unknown) => {
        selected = next
        mount(next)
      },
    })
    mount(selected)
    this.serialize_widgets = true
  }
}

class TestSelectionComboNestedGroup extends LGraphNode {
  constructor() {
    super('Test Selection Combo Nested Group')
    this.addWidget('combo', 'model', 'plain', () => {}, {
      values: ['plain', 'grouped'],
    })
    this.addWidget('string', 'model.label', 'a', () => {})
    this.serialize_widgets = true
  }
}

/** Grows and shrinks its rows from the row-count controller's own setter. */
class TestPlainDynamicGroup extends LGraphNode {
  constructor() {
    super('Test Plain Dynamic Group')
    this.addWidget('number', 'before', 1, () => {})
    const rows = this.addWidget('number', 'rows', 1, () => {})
    markDynamicGroupController(rows, 1)
    this.addWidget('number', 'after', 9, () => {})
    let count = 1
    Object.defineProperty(rows, 'value', {
      configurable: true,
      get: () => count,
      set: (next: unknown) => {
        if (typeof next !== 'number') return
        count = next
        const kept = this.widgets?.filter(({ name }) =>
          name.startsWith('rows.'),
        )
        this.widgets = this.widgets?.filter(
          ({ name }) => !name.startsWith('rows.'),
        )
        const tail = this.widgets?.pop()
        for (let index = 0; index < count; index++) {
          const row = kept?.[index]
          if (row) this.widgets?.push(row)
          else
            this.addWidget(
              'number',
              `rows.${index}.value`,
              50 + index,
              () => {},
            )
        }
        if (tail) this.widgets?.push(tail)
      },
    })
    this.serialize_widgets = true
  }
}

/** A live widget whose own name is alias-shaped, at a position that is not its index. */
class TestAliasNamedWidget extends LGraphNode {
  constructor() {
    super('Test Alias Named Widget')
    this.addWidget('number', 'first', 1, () => {})
    this.addWidget('number', 'second', 2, () => {})
    this.addWidget('number', '_extra_1', 3, () => {})
    this.serialize_widgets = true
  }
}

/** A live widget named after an `Object.prototype` member. */
class TestPrototypeNamedWidget extends LGraphNode {
  constructor() {
    super('Test Prototype Named Widget')
    this.addWidget('number', 'known', 1, () => {})
    this.addWidget('number', 'constructor', 2, () => {})
    this.serialize_widgets = true
  }
}

/**
 * Two serializable widgets under ONE name, the second pinned so it cannot be
 * renamed apart. A plain frozen object handed to `addWidget` does not
 * reproduce it — the widget class's own writable accessor wins — so `name` is
 * redefined on the already-concrete widget.
 */
class TestRepeatedWidgetName extends LGraphNode {
  constructor() {
    super('Test Repeated Widget Name')
    this.addWidget('string', 'dup', 'first default', () => {})
    const second = this.addWidget(
      'string',
      'second',
      'second default',
      () => {},
    )
    Object.defineProperty(second, 'name', {
      value: 'dup',
      writable: false,
      configurable: false,
    })
    this.serialize_widgets = true
  }
}

/** Keeps the definition's output names through `configure`, as `ComfyNode` does. */
class TestDefinedSource extends LGraphNode {
  constructor() {
    super('Test Defined Source')
    this.addOutput('image', 'IMAGE')
  }

  override configure(info: ISerialisedNode): void {
    super.configure({
      ...info,
      outputs: info.outputs?.map((output, index) => ({
        ...output,
        name: this.outputs[index]?.name ?? output.name,
      })),
    })
  }
}

class TestConstructorThrows extends LGraphNode {
  constructor() {
    super('Test Constructor Throws')
    throw new Error('constructor boom')
  }
}

const TEST_OVERFLOW_LONG_TYPE =
  'TestOverflowWidgetsWithAVeryLongButValidClassNameForDynamicInputsUsedInDiagnostics'

const CATALOG: WidgetCatalog = {
  types: {
    TestSource: { widget_order: ['steps'] },
    TestDefinedSource: { widget_order: [] },
    TestConstructorThrows: { widget_order: ['control_after_generate'] },
    TestOverflowWidgets: { widget_order: ['known'] },
    TestSeededOverflow: {
      widget_order: ['known', 'seed', 'control_after_generate'],
    },
    [TEST_OVERFLOW_LONG_TYPE]: { widget_order: ['known'] },
    TestPlainWidgets: { widget_order: ['known'] },
    TestPromptOnlyWidgets: { widget_order: ['prompt', 'saved'] },
    TestRecordRestore: { widget_order: ['known'] },
    TestGrowingWidgets: { widget_order: ['mode'] },
    TestPromptOnlyGrowingWidgets: {
      widget_order: ['mode', 'mode.detail'],
    },
    // The catalog names `mode.a` but not `mode.b`, so the host stores the last
    // value under the positional alias `_extra_2`.
    TestTwoGrowing: { widget_order: ['mode', 'mode.a'] },
    TestNestedGrowing: { widget_order: ['mode', 'mode.inner', 'mode.inner.x'] },
    TestSelectionCombo: { widget_order: ['model', 'model.size_preset'] },
    TestSelectionComboNestedGroup: { widget_order: ['model', 'model.label'] },
    TestPlainDynamicGroup: { widget_order: ['before', 'rows'] },
    TestAliasNamedWidget: { widget_order: ['first', 'second', '_extra_1'] },
    TestPrototypeNamedWidget: { widget_order: ['known'] },
    // The catalog names one widget TWICE, which schema v5 stores as one
    // register per OCCURRENCE. The frontend cannot hold two widgets under one
    // name, so the second register has no widget to address (FE-3036).
    TestRepeatedWidgetName: { widget_order: ['dup', 'dup'] },
    TestRangedWidgets: { widget_order: ['cfg', 'sampler'] },
    TestSink: { widget_order: [] },
    TestTwinOutputs: { widget_order: [] },
    TestNotInstalledNamed: { widget_order: ['steps', 'cfg'] },
  },
}
const CONTEXT = { actor: 'agent:test', opIds: ['op-1'] }

function sourceNode(id: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    type: 'TestSource',
    pos: [0, 0],
    size: [210, 100],
    outputs: [{ name: 'image', type: 'IMAGE', links: [] }],
    widgets_values: [20],
    ...extra,
  }
}

function sinkNode(id: number, pos: [number, number] = [400, 0]) {
  return {
    id,
    type: 'TestSink',
    pos,
    size: [200, 100],
    inputs: [{ name: 'image', type: 'IMAGE', link: null }],
  }
}

function framedSinkNode(_: unknown, index: number) {
  return sinkNode(index + 1, [40, 40])
}

function storeRecord(target: Y.Doc, record: Record<string, unknown>) {
  const node = nodesMap(target).get('1')
  assert(node instanceof Y.Map)
  node.delete('widgets')
  node.set(OPAQUE_WIDGETS_KEY, record)
}

function setup(
  workflow: WorkflowJSON,
  deps: Omit<LiveGraphApplierDeps, 'getGraph'> = {},
) {
  const graph = new LGraph()
  const { doc, collector } = followedDoc(workflow, CATALOG)
  const applier = new LiveGraphApplier({ ...deps, getGraph: () => graph })
  /** Applies the catch-up frame the follower received, or anything since. */
  const applyCollected = (context = CONTEXT) =>
    applier.applyChanges(doc, collector.take(), context)
  const applyEdit = (edit: () => void) => {
    doc.transact(edit)
    return applyCollected()
  }
  return { graph, doc, collector, applier, applyCollected, applyEdit }
}

beforeEach(() => {
  LiteGraph.registerNodeType('TestSource', TestSource)
  LiteGraph.registerNodeType('TestConstructorThrows', TestConstructorThrows)
  LiteGraph.registerNodeType('TestDefinedSource', TestDefinedSource)
  LiteGraph.registerNodeType('TestOverflowWidgets', TestOverflowWidgets)
  LiteGraph.registerNodeType('TestSeededOverflow', TestSeededOverflow)
  LiteGraph.registerNodeType(TEST_OVERFLOW_LONG_TYPE, TestOverflowWidgets)
  LiteGraph.registerNodeType('TestPlainWidgets', TestPlainWidgets)
  LiteGraph.registerNodeType('TestPromptOnlyWidgets', TestPromptOnlyWidgets)
  LiteGraph.registerNodeType('TestRecordRestore', TestRecordRestore)
  LiteGraph.registerNodeType('TestGrowingWidgets', TestGrowingWidgets)
  LiteGraph.registerNodeType(
    'TestPromptOnlyGrowingWidgets',
    TestPromptOnlyGrowingWidgets,
  )
  LiteGraph.registerNodeType('TestTwoGrowing', TestTwoGrowing)
  LiteGraph.registerNodeType('TestNestedGrowing', TestNestedGrowing)
  LiteGraph.registerNodeType('TestSelectionCombo', TestSelectionCombo)
  LiteGraph.registerNodeType(
    'TestSelectionComboNestedGroup',
    TestSelectionComboNestedGroup,
  )
  LiteGraph.registerNodeType('TestPlainDynamicGroup', TestPlainDynamicGroup)
  LiteGraph.registerNodeType('TestAliasNamedWidget', TestAliasNamedWidget)
  LiteGraph.registerNodeType(
    'TestPrototypeNamedWidget',
    TestPrototypeNamedWidget,
  )
  LiteGraph.registerNodeType('TestRepeatedWidgetName', TestRepeatedWidgetName)
  LiteGraph.registerNodeType('TestRangedWidgets', TestRangedWidgets)
  LiteGraph.registerNodeType('TestSink', TestSink)
  LiteGraph.registerNodeType('TestTwinOutputs', TestTwinOutputs)
  LiteGraph.registerNodeType('TestThrowingConfigure', TestThrowingConfigure)

  const dynamicCombo = transformInputSpecV1ToV2(
    ['COMFY_DYNAMICCOMBO_V3', { options: [] }],
    { name: 'mode' },
  )
  const dynamicNodeData = fromPartial<
    NonNullable<LGraphNode['constructor']['nodeData']>
  >({ inputs: { mode: dynamicCombo } })
  for (const nodeType of [
    TestOverflowWidgets,
    TestSeededOverflow,
    TestGrowingWidgets,
    TestPromptOnlyGrowingWidgets,
    TestTwoGrowing,
    TestNestedGrowing,
    TestPrototypeNamedWidget,
  ]) {
    nodeType.nodeData = dynamicNodeData
  }

  TestSelectionCombo.nodeData = fromPartial<
    NonNullable<LGraphNode['constructor']['nodeData']>
  >({
    inputs: {
      model: transformInputSpecV1ToV2(
        [
          'COMFY_DYNAMICCOMBO_V3',
          {
            options: [
              {
                key: 'seedream',
                inputs: {
                  required: {
                    size_preset: ['INT', {}],
                    unmounted_field: ['STRING', {}],
                  },
                },
              },
              {
                key: 'reference',
                inputs: {
                  required: {
                    task_type: ['STRING', {}],
                    strength: ['INT', {}],
                  },
                },
              },
            ],
          },
        ],
        { name: 'model' },
      ),
    },
  })

  TestSelectionComboNestedGroup.nodeData = fromPartial<
    NonNullable<LGraphNode['constructor']['nodeData']>
  >({
    inputs: {
      model: transformInputSpecV1ToV2(
        [
          'COMFY_DYNAMICCOMBO_V3',
          {
            options: [
              {
                key: 'plain',
                inputs: { required: { label: ['STRING', {}] } },
              },
              {
                key: 'grouped',
                inputs: {
                  required: {
                    rows: [
                      'COMFY_DYNAMICGROUP_V3',
                      { template: { required: { field: ['STRING', {}] } } },
                    ],
                  },
                },
              },
            ],
          },
        ],
        { name: 'model' },
      ),
    },
  })
})

describe('LiveGraphApplier', () => {
  it.for([
    { live: true, expected: 'agent_live_turn' },
    { live: false, expected: 'unknown' },
  ] as const)(
    'tags an applied node add as $expected when live turn is $live',
    ({ live, expected }) => {
      const { graph, doc, collector, applier } = setup({
        nodes: [
          {
            id: 1,
            type: 'TestPlainWidgets',
            pos: [0, 0],
            size: [210, 100],
            widgets_values: [11],
          },
        ],
        links: [],
      })
      const sources: NodeAddSource[] = []
      graph.events.addEventListener('node:added', () => {
        sources.push(getCurrentNodeAddSource())
      })

      applier.applyChanges(doc, collector.take(), {
        ...CONTEXT,
        liveAgentTurn: live,
      })

      expect(sources).toEqual([expected])
    },
  )

  it('applies a positional alias on a node without a dynamic combo', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestPlainWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11],
        },
      ],
      links: [],
    })

    applyCollected()
    applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      if (!(widgets instanceof Y.Map)) throw new Error('named storage')
      widgets.set('_extra_1', 99)
    })

    expect(
      graph.getNodeById(toNodeId(1))?.widgets?.map((widget) => widget.value),
    ).toEqual([11, 99])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('applies an initial positional alias on a node without a dynamic combo', () => {
    const { graph, applyCollected } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestPlainWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11, 99],
        },
      ],
      links: [],
    })

    applyCollected()

    expect(
      graph.getNodeById(toNodeId(1))?.widgets?.map((widget) => widget.value),
    ).toEqual([11, 99])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('still reports a positional alias past the end of a plain node', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestPlainWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11],
        },
      ],
      links: [],
    })

    applyCollected()
    applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      assert(widgets instanceof Y.Map)
      widgets.set('_extra_7', 99)
    })

    expect(
      graph.getNodeById(toNodeId(1))?.widgets?.map((widget) => widget.value),
    ).toEqual([11, 20])
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Node 1 (TestPlainWidgets) has no widget '_extra_7'",
      }),
      expect.objectContaining({
        errorType: 'agent_graph_widget_missing',
        context: expect.objectContaining({
          availableWidgetNames: ['known', 'addedAfterCatalog'],
          overflowIndex: 7,
          supportsDynamicWidgetOverflow: false,
          serializableWidgetNames: ['known', 'addedAfterCatalog'],
        }),
      }),
    )
  })

  it('places every aliased row of a grown DynamicGroup on a plain node', () => {
    const { graph, applyCollected } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestPlainDynamicGroup',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [7, 2, 55, 65, 8],
        },
      ],
      links: [],
    })

    applyCollected()

    expect(
      graph
        .getNodeById(toNodeId(1))
        ?.widgets?.map(({ name, value }) => ({ name, value })),
    ).toEqual([
      { name: 'before', value: 7 },
      { name: 'rows', value: 2 },
      { name: 'rows.0.value', value: 55 },
      { name: 'rows.1.value', value: 65 },
      { name: 'after', value: 8 },
    ])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('applies widgets on a node whose definition has no inputs', () => {
    TestPlainWidgets.nodeData = fromPartial<
      NonNullable<LGraphNode['constructor']['nodeData']>
    >({ name: 'TestPlainWidgets' })
    onTestFinished(() => {
      TestPlainWidgets.nodeData = undefined
    })
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestPlainWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11, 20],
        },
      ],
      links: [],
    })

    applyCollected()
    applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      assert(widgets instanceof Y.Map)
      widgets.set('known', 12)
      widgets.set('not_on_node', 'auto')
    })

    expect(
      graph.getNodeById(toNodeId(1))?.widgets?.map((widget) => widget.value),
    ).toEqual([12, 20])
    expect(reportError).not.toHaveBeenCalledWith(
      expect.any(TypeError),
      expect.anything(),
    )
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Node 1 (TestPlainWidgets) has no widget 'not_on_node'",
      }),
      expect.objectContaining({ errorType: 'agent_graph_widget_missing' }),
    )
  })

  it('does not report a widget the node definition does not declare (catalog skew)', () => {
    TestPlainWidgets.nodeData = fromPartial<
      NonNullable<LGraphNode['constructor']['nodeData']>
    >({
      inputs: {
        known: transformInputSpecV1ToV2(['INT', {}], { name: 'known' }),
        addedAfterCatalog: transformInputSpecV1ToV2(['INT', {}], {
          name: 'addedAfterCatalog',
        }),
      },
    })
    onTestFinished(() => {
      TestPlainWidgets.nodeData = undefined
    })
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestPlainWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11, 20],
        },
      ],
      links: [],
    })

    applyCollected()
    const result = applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      assert(widgets instanceof Y.Map)
      widgets.set('known', 12)
      widgets.set('chroma_subsampling', 'auto')
    })

    expect(
      graph.getNodeById(toNodeId(1))?.widgets?.map((widget) => widget.value),
    ).toEqual([12, 20])
    expect(reportError).not.toHaveBeenCalled()
    expect(result.failureCount).toBe(1)
    expect(result.failureKinds).toEqual({
      widget_undeclared_by_node_definition: 1,
    })
  })

  it('still reports a missing value control on a node whose definition has no inputs', () => {
    TestPlainWidgets.nodeData = fromPartial<
      NonNullable<LGraphNode['constructor']['nodeData']>
    >({ name: 'TestPlainWidgets' })
    onTestFinished(() => {
      TestPlainWidgets.nodeData = undefined
    })
    const { doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestPlainWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11, 20],
        },
      ],
      links: [],
    })

    applyCollected()
    const result = applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      assert(widgets instanceof Y.Map)
      widgets.set('control_after_generate', 'increment')
    })

    expect(result.failureCount).toBe(1)
    expect(reportError).not.toHaveBeenCalledWith(
      expect.any(TypeError),
      expect.anything(),
    )
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message:
          "Node 1 (TestPlainWidgets) has no widget 'control_after_generate'",
      }),
      expect.objectContaining({ errorType: 'agent_graph_widget_missing' }),
    )
  })

  it('still reports a missing widget the node definition declares', () => {
    TestPlainWidgets.nodeData = fromPartial<
      NonNullable<LGraphNode['constructor']['nodeData']>
    >({
      inputs: {
        known: transformInputSpecV1ToV2(['INT', {}], { name: 'known' }),
        declared_unbuilt: transformInputSpecV1ToV2(['INT', {}], {
          name: 'declared_unbuilt',
        }),
      },
    })
    onTestFinished(() => {
      TestPlainWidgets.nodeData = undefined
    })
    const { doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestPlainWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11, 20],
        },
      ],
      links: [],
    })

    applyCollected()
    applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      assert(widgets instanceof Y.Map)
      widgets.set('declared_unbuilt', 5)
    })

    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Node 1 (TestPlainWidgets) has no widget 'declared_unbuilt'",
      }),
      expect.objectContaining({ errorType: 'agent_graph_widget_missing' }),
    )
  })

  it.for([
    'control_after_generate',
    'Sampler control_after_generate',
    'control_filter_list',
    'Sampler control_filter_list',
  ])('still reports the missing value control %s', (missing) => {
    TestPlainWidgets.nodeData = fromPartial<
      NonNullable<LGraphNode['constructor']['nodeData']>
    >({
      inputs: {
        known: transformInputSpecV1ToV2(['INT', {}], { name: 'known' }),
      },
    })
    onTestFinished(() => {
      TestPlainWidgets.nodeData = undefined
    })
    const { doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestPlainWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11, 20],
        },
      ],
      links: [],
    })

    applyCollected()
    const result = applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      assert(widgets instanceof Y.Map)
      widgets.set(missing, 'increment')
    })

    expect(result.failureCount).toBe(1)
    expect(result.failureKinds).toEqual({ agent_graph_widget_missing: 1 })
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: `Node 1 (TestPlainWidgets) has no widget '${missing}'`,
      }),
      expect.objectContaining({ errorType: 'agent_graph_widget_missing' }),
    )
  })

  it.for([
    { option: 'control_filter_list', missing: 'selection_pattern', spec: {} },
    {
      option: 'control_after_generate',
      missing: 'seed_mode',
      spec: { forceInput: true },
    },
  ])(
    'still reports a value control named by $option: $missing',
    ({ option, missing, spec }) => {
      TestPlainWidgets.nodeData = fromPartial<
        NonNullable<LGraphNode['constructor']['nodeData']>
      >({
        inputs: {
          known: transformInputSpecV1ToV2(
            ['INT', { ...spec, [option]: missing }],
            { name: 'known' },
          ),
        },
      })
      onTestFinished(() => {
        TestPlainWidgets.nodeData = undefined
      })
      const { doc, applyCollected, applyEdit } = setup({
        nodes: [
          {
            id: 1,
            type: 'TestPlainWidgets',
            pos: [0, 0],
            size: [210, 100],
            widgets_values: [11, 20],
          },
        ],
        links: [],
      })

      applyCollected()
      const result = applyEdit(() => {
        const widgets = nodesMap(doc).get('1')?.get('widgets')
        assert(widgets instanceof Y.Map)
        widgets.set(missing, 'increment')
      })

      expect(result.failureCount).toBe(1)
      expect(reportError).toHaveBeenCalledWith(
        expect.objectContaining({
          message: `Node 1 (TestPlainWidgets) has no widget '${missing}'`,
        }),
        expect.objectContaining({ errorType: 'agent_graph_widget_missing' }),
      )
    },
  )

  it("reports the node's actual widget names for a non-positional missing widget", () => {
    const { doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestPlainWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11],
        },
      ],
      links: [],
    })

    applyCollected()
    applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      if (!(widgets instanceof Y.Map)) throw new Error('named storage')
      widgets.set('totally_unknown_widget', 99)
    })

    const [, options] =
      vi
        .mocked(reportError)
        .mock.calls.find(
          ([error]) =>
            error instanceof Error &&
            error.message ===
              "Node 1 (TestPlainWidgets) has no widget 'totally_unknown_widget'",
        ) ?? []
    expect(options).toMatchObject({
      errorType: 'agent_graph_widget_missing',
      context: { availableWidgetNames: ['known', 'addedAfterCatalog'] },
    })
    expect(options?.context).not.toHaveProperty('overflowIndex')
    expect(options?.context).not.toHaveProperty('serializableWidgetNames')
  })

  it('does not report named widgets as missing on an unregistered placeholder', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestNotInstalledNamed',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [20, 7],
        },
      ],
      links: [],
    })

    applyCollected()
    expect(graph.getNodeById(toNodeId(1))?.has_errors).toBe(true)
    const result = applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      assert(widgets instanceof Y.Map)
      widgets.set('cfg', 8)
    })

    expect(result.failureCount).toBe(1)
    expect(reportError).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ errorType: 'agent_graph_widget_missing' }),
    )
  })

  it('still counts a control_after_generate edit to a placeholder as failed', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestNotInstalledNamed',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [20, 7],
        },
      ],
      links: [],
    })

    applyCollected()
    expect(graph.getNodeById(toNodeId(1))?.has_errors).toBe(true)
    const result = applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      assert(widgets instanceof Y.Map)
      widgets.set('control_after_generate', 'randomize')
    })

    expect(result.failureCount).toBe(1)
    expect(reportError).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ errorType: 'agent_graph_widget_missing' }),
    )
  })

  it('still counts a control_after_generate edit to a constructor-failure shell as failed', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestConstructorThrows',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [],
        },
      ],
      links: [],
    })

    applyCollected()
    expect(graph.getNodeById(toNodeId(1))?.has_errors).toBe(true)
    const result = applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      assert(widgets instanceof Y.Map)
      widgets.set('control_after_generate', 'randomize')
    })

    expect(result.failureCount).toBe(1)
    expect(reportError).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ errorType: 'agent_graph_widget_missing' }),
    )
  })

  it('rebuilds a missing-node placeholder once its type becomes registered', () => {
    const type = 'TestLateRegistration'
    let positionWhenAdded: [number, number] | undefined
    let sizeWhenAdded: number[] | undefined
    const lifecycleVisibility: {
      phase: 'added' | 'configured'
      attached: boolean
    }[] = []
    class TestLateRegistration extends LGraphNode {
      constructor() {
        super('Late registration')
        this.addInput('value', '*')
      }

      override onAdded(): void {
        positionWhenAdded = [this.pos[0], this.pos[1]]
        sizeWhenAdded = Array.from(this.size)
        lifecycleVisibility.push({
          phase: 'added',
          attached: this.graph?.nodes.includes(this) ?? false,
        })
      }

      override onConfigure(): void {
        lifecycleVisibility.push({
          phase: 'configured',
          attached: this.graph?.nodes.includes(this) ?? false,
        })
      }
    }
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type,
          pos: [0, 0],
          size: [210, 100],
          inputs: [{ name: 'value', type: '*', link: null }],
        },
      ],
      links: [],
    })

    applyCollected()
    const placeholder = graph.getNodeById(toNodeId(1))
    expect(placeholder?.has_errors).toBe(true)

    applyEdit(() => nodesMap(doc).get('1')?.set('pos', [10, 20]))
    expect(graph.getNodeById(toNodeId(1))).toBe(placeholder)
    assert.exists(placeholder)
    placeholder.pos = [777, 888]
    placeholder.size = [650, 450]

    LiteGraph.registerNodeType(type, TestLateRegistration)
    applyEdit(() => {
      nodesMap(doc).set(
        '1',
        new Y.Map<unknown>(
          Object.entries({
            id: 1,
            type,
            pos: [20, 30],
            size: [210, 100],
            inputs: [{ name: 'value', type: '*', link: null }],
          }),
        ),
      )
    })
    const resolved = graph.getNodeById(toNodeId(1))

    expect(resolved).toBeInstanceOf(TestLateRegistration)
    expect(resolved?.has_errors).toBeFalsy()
    expect(positionWhenAdded).toEqual([777, 888])
    expect(sizeWhenAdded).toEqual([650, 450])
    expect(lifecycleVisibility).toEqual([
      { phase: 'added', attached: true },
      { phase: 'configured', attached: true },
    ])
    expect(Array.from(resolved!.pos)).toEqual([777, 888])
    expect(Array.from(resolved!.size)).toEqual([650, 450])

    applyEdit(() => {
      nodesMap(doc).set(
        '1',
        new Y.Map<unknown>(
          Object.entries({
            id: 1,
            type,
            pos: [30, 40],
            size: [210, 100],
            inputs: [{ name: 'value', type: '*', link: null }],
          }),
        ),
      )
    })
    expect(graph.getNodeById(toNodeId(1))).toBe(resolved)
  })

  it('keeps a placeholder when the replacement cannot be built', () => {
    const type = '00000000-0000-4000-8000-00000000f00d'
    const refusals: (GraphOrSubgraph | undefined)[] = []
    class ForeignSubgraphNode extends LGraphNode {
      static override [NODE_CREATION_GRAPH_FACTORY]: NodeConstructionCapability =
        {
          prepare: ({ graph, type }) => {
            refusals.push(graph)
            return {
              kind: 'refused',
              reason: 'missing-owned-definition',
              type,
              report: () => {},
            }
          },
          definitionFor: (node) => node.constructor.nodeData,
        }
    }
    const docNode = (pos: [number, number]) => ({
      id: 1,
      type,
      pos,
      size: [210, 100],
    })
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [docNode([0, 0])],
      links: [],
    })

    applyCollected()
    const placeholder = graph.getNodeById(toNodeId(1))
    expect(placeholder?.has_errors).toBe(true)
    LiteGraph.registerNodeType(type, ForeignSubgraphNode)

    applyEdit(() => {
      nodesMap(doc).set(
        '1',
        new Y.Map<unknown>(Object.entries(docNode([20, 30]))),
      )
    })

    expect(graph.getNodeById(toNodeId(1))).toBe(placeholder)
    expect(refusals).toEqual([graph])
  })

  it('uses document layout when a placeholder changes to another type', () => {
    const missingType = 'TestMissingBeforeTypeChange'
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: missingType,
          pos: [10, 20],
          size: [210, 100],
        },
      ],
      links: [],
    })

    applyCollected()
    const placeholder = graph.getNodeById(toNodeId(1))
    assert.exists(placeholder)
    placeholder.pos = [700, 800]
    LiteGraph.registerNodeType(missingType, LGraphNode)

    applyEdit(() => {
      nodesMap(doc).set(
        '1',
        new Y.Map<unknown>(
          Object.entries({
            id: 1,
            type: 'TestPlainWidgets',
            pos: [30, 40],
            size: [210, 100],
            widgets_values: [7],
          }),
        ),
      )
    })

    const replacement = graph.getNodeById(toNodeId(1))
    expect(replacement).toBeInstanceOf(TestPlainWidgets)
    expect(Array.from(replacement!.pos)).toEqual([30, 40])
  })

  it('recovers an aliased subgraph placeholder when its target arrives', () => {
    const type = 'TestAliasedSubgraph'
    const targetId = '00000000-0000-4000-8000-00000000a11a'
    const fallbackRoot = new LGraph()
    const fallbackTarget = createTestSubgraph({
      rootGraph: fallbackRoot,
      id: targetId,
    })
    class AliasedSubgraphNode extends SubgraphNode {
      constructor(_title?: string) {
        super(fallbackRoot, fallbackTarget, {
          id: -1,
          type: targetId,
          pos: [0, 0],
          size: [210, 100],
          inputs: [],
          outputs: [],
          flags: {},
          mode: 0,
          order: 0,
        })
      }

      static override [NODE_CREATION_GRAPH_FACTORY]: NodeConstructionCapability =
        {
          prepare: ({ registered, graph, type }) => {
            const target = graph?.rootGraph.subgraphs.get(targetId)
            if (!graph || !target) {
              return {
                kind: 'refused',
                reason: 'missing-owned-definition',
                type,
                report: () => {},
              }
            }
            return {
              kind: 'ready',
              construct: () =>
                createTestSubgraphNode(target, { parentGraph: graph }),
              isCurrent: () =>
                LiteGraph.registered_node_types[type] === registered &&
                graph.rootGraph.subgraphs.get(targetId) === target,
              cancel: () => {},
            }
          },
          definitionFor: (node) => node.constructor.nodeData,
        }
    }
    LiteGraph.registerNodeType(type, AliasedSubgraphNode)
    const docNode = (pos: [number, number]) => ({
      id: 1,
      type,
      pos,
      size: [210, 100],
    })
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [docNode([0, 0])],
      links: [],
    })

    applyCollected()
    const placeholder = graph.getNodeById(toNodeId(1))
    expect(placeholder?.has_errors).toBe(true)

    const target = createTestSubgraph({ rootGraph: graph, id: targetId })
    graph.subgraphs.set(target.id, target)
    applyEdit(() => {
      nodesMap(doc).set(
        '1',
        new Y.Map<unknown>(Object.entries(docNode([20, 30]))),
      )
    })

    const resolved = graph.getNodeById(toNodeId(1))
    assert(resolved?.isSubgraphNode())
    expect(resolved.type).toBe(type)
    expect(resolved.subgraph).toBe(target)
  })

  it.for(['release', 'throw'] as const)(
    'cancels an unattached replacement when placeholder removal %s exits',
    (exit) => {
      const type = crypto.randomUUID()
      const docNode = (pos: [number, number]) => ({
        id: 1,
        type,
        pos,
        size: [210, 100],
      })
      const { graph, doc, applyCollected, applyEdit } = setup({
        nodes: [docNode([0, 0])],
        links: [],
      })
      applyCollected()
      const placeholder = graph.getNodeById(toNodeId(1))
      assert.exists(placeholder)

      const definitionData = createTestSubgraphData({ id: type })
      const definition = graph.createSubgraph(definitionData)
      useLitegraphService().registerSubgraphNodeDef(
        {
          input: { required: {} },
          output: [],
          output_is_list: [],
          output_name: [],
          name: type,
          display_name: 'Recovery target',
          description: 'Recovery target',
          category: 'test',
          output_node: false,
          python_module: 'test',
        },
        definition,
        {
          id: -1,
          type,
          pos: [0, 0],
          size: [210, 100],
          inputs: [],
          outputs: [],
          flags: {},
          order: 0,
          mode: 0,
        },
      )
      const Generated = LiteGraph.registered_node_types[type]
      assert.exists(Generated)
      const candidates: SubgraphNode[] = []
      class CapturingReplacement extends Generated {
        constructor(title: string) {
          super(title)
          assert.instanceOf(this, SubgraphNode)
          candidates.push(this)
        }
      }
      LiteGraph.registerNodeType(type, CapturingReplacement)
      const removalError = new Error('placeholder removal failed')
      placeholder.onRemoved = () => {
        if (exit === 'release') graph.releaseSubgraphs([definition])
        else throw removalError
      }

      applyEdit(() => {
        nodesMap(doc).set(
          '1',
          new Y.Map<unknown>(Object.entries(docNode([20, 30]))),
        )
      })

      const candidate = candidates[0]
      assert.exists(candidate)
      definition.addOutput('afterFailure', 'MASK')
      expect(candidate.outputs).toEqual([])
      expect(graph.getNodeById(candidate.id)).not.toBe(candidate)
    },
  )

  it('keeps a placeholder when the replacement constructor throws', () => {
    const type = 'TestThrowingConstruction'
    let constructionAttempts = 0
    class TestThrowingConstruction extends LGraphNode {
      constructor() {
        super('Throwing construction')
        constructionAttempts++
        throw new Error('constructor failed')
      }
    }
    const docNode = (pos: [number, number]) => ({
      id: 1,
      type,
      pos,
      size: [210, 100],
    })
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [docNode([0, 0])],
      links: [],
    })

    applyCollected()
    const placeholder = graph.getNodeById(toNodeId(1))
    expect(placeholder?.has_errors).toBe(true)

    LiteGraph.registerNodeType(type, TestThrowingConstruction)
    LiteGraph.catch_exceptions = false
    onTestFinished(() => {
      LiteGraph.catch_exceptions = true
    })
    applyEdit(() => {
      nodesMap(doc).set(
        '1',
        new Y.Map<unknown>(Object.entries(docNode([20, 30]))),
      )
    })

    applyEdit(() => nodesMap(doc).get('1')?.set('pos', [40, 50]))

    expect(graph.getNodeById(toNodeId(1))).toBe(placeholder)
    expect(constructionAttempts).toBe(1)
  })

  it('still reports a missing widget on a registered node flagged with errors', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestPlainWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11],
        },
      ],
      links: [],
    })

    applyCollected()
    const node = graph.getNodeById(toNodeId(1))
    assert(node)
    node.has_errors = true
    applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      assert(widgets instanceof Y.Map)
      widgets.set('totally_unknown_widget', 99)
    })

    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message:
          "Node 1 (TestPlainWidgets) has no widget 'totally_unknown_widget'",
      }),
      expect.objectContaining({ errorType: 'agent_graph_widget_missing' }),
    )
  })

  it("caps the node's widget names in missing-widget diagnostics", () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestPlainWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11],
        },
      ],
      links: [],
    })

    applyCollected()
    const node = graph.getNodeById(toNodeId(1))
    assert.exists(node, 'missing live node')
    addWideDiagnosticWidgets(node)
    applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      if (!(widgets instanceof Y.Map)) throw new Error('named storage')
      widgets.set('totally_unknown_widget', 99)
    })

    const [, options] = vi
      .mocked(reportError)
      .mock.calls.find(
        ([error]) =>
          error instanceof Error &&
          error.message ===
            "Node 1 (TestPlainWidgets) has no widget 'totally_unknown_widget'",
      ) ?? [undefined, undefined]
    expect(options?.context?.availableWidgetNames).toEqual([
      'known',
      'addedAfterCatalog',
      ...Array.from({ length: 14 }, (_, index) => `wide_${index}`),
      '+6',
    ])
  })

  it('keeps type and name intact when long widget names fill both diagnostic lists', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: TEST_OVERFLOW_LONG_TYPE,
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11, 42],
        },
      ],
      links: [],
    })

    applyCollected()
    const node = graph.getNodeById(toNodeId(1))
    assert.exists(node, 'missing live node')
    addReferenceImageWidgets(node)
    applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      if (!(widgets instanceof Y.Map)) throw new Error('named storage')
      widgets.set('_extra_50', 99)
    })

    const [, options] = vi
      .mocked(reportError)
      .mock.calls.find(
        ([error]) =>
          error instanceof Error &&
          error.message ===
            `Node 1 (${TEST_OVERFLOW_LONG_TYPE}) has no widget '_extra_50'`,
      ) ?? [undefined, undefined]
    expect(options?.context?.type).toBe(TEST_OVERFLOW_LONG_TYPE)
    expect(options?.context?.name).toBe('_extra_50')
    expect(options?.context?.availableWidgetNames).not.toContain('')
    expect(options?.context?.serializableWidgetNames).not.toContain('')
  })

  /**
   * The pin bump's own regression, at the level that can see it cheaply. The
   * browser case (`agentDuplicateWidgetOccurrenceFollower.spec.ts`) proves the
   * same repair through the rendered canvas; this one runs the real applier,
   * the real `LGraph` and the pinned package, so a pin rollback or an applier
   * change that decodes an occurrence key back to the bare name goes red here
   * instead of only on the cloud browser shard.
   */
  it('keeps the occurrence it can address on a repeated-name class and reports the one it cannot', () => {
    const { graph, doc, collector, applier, applyCollected } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestRepeatedWidgetName',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: ['first occurrence', 'second occurrence'],
        },
      ],
      links: [],
    })

    applyCollected()

    // One widget survives registration, holding occurrence 0's value — not
    // occurrence 1's, which is what schema v4's single register carried.
    const node = graph.getNodeById(toNodeId(1))
    expect(node?.widgets?.map((widget) => [widget.name, widget.value])).toEqual(
      [['dup', 'first occurrence']],
    )
    // And it is one because the duplicate was REFUSED at registration, not
    // because the class only ever had one widget.
    expect(reportError).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        errorType: 'failure_renaming_widget_duplicate_name',
      }),
    )

    // A write aimed at the register the frontend cannot address is applied by
    // the document and then skipped on the canvas, with a report — never
    // misaddressed onto the widget the frontend kept.
    const write: Op = {
      op_id: 'occurrence-write'.padEnd(32, '0'),
      actor: 'agent:test',
      base_version: 1,
      stamp: [1, 'agent:test'],
      op: 'set_widget',
      node_id: 1,
      widget: 'dup',
      widget_occurrence: 1,
      value: 'rewritten second occurrence',
    }
    expect(applyOps(doc, [write], CATALOG).outcomes).toEqual([
      { op_id: write.op_id, outcome: 'applied' },
    ])
    applier.applyChanges(doc, collector.take(), {
      actor: 'agent:test',
      opIds: [write.op_id],
    })

    expect(node?.widgets?.map((widget) => widget.value)).toEqual([
      'first occurrence',
    ])
    expect(reportError).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ errorType: 'agent_graph_widget_missing' }),
    )
  })

  it('restores an overflow entry to its serializable widget position', () => {
    const { graph, applyCollected } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestOverflowWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11, 42],
        },
      ],
      links: [],
    })

    applyCollected()

    expect(
      graph
        .getNodeById(toNodeId(1))
        ?.widgets?.map(({ name, value }) => ({ name, value })),
    ).toEqual([
      { name: 'known', value: 11 },
      { name: 'transient', value: 20 },
      { name: 'overflow', value: 42 },
    ])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('restores a prompt-only value by name after positional configure', () => {
    const { graph, applyCollected } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestPromptOnlyWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [17, 19],
        },
      ],
      links: [],
    })

    applyCollected()

    expect(
      graph
        .getNodeById(toNodeId(1))
        ?.widgets?.map(({ name, value }) => ({ name, value })),
    ).toEqual([
      { name: 'prompt', value: 17 },
      { name: 'saved', value: 19 },
    ])
    expect(reportError).not.toHaveBeenCalled()
  })

  it.for([
    { name: '_extra_2', label: 'out-of-range' },
    { name: '_extra_01', label: 'malformed' },
  ])('reports a $label overflow key instead of applying it', ({ name }) => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestOverflowWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11, 42],
        },
      ],
      links: [],
    })
    applyCollected()
    const before = graph
      .getNodeById(toNodeId(1))
      ?.widgets?.map((widget) => widget.value)

    applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      if (!(widgets instanceof Y.Map)) throw new Error('named storage')
      widgets.set(name, 99)
    })

    expect(
      graph.getNodeById(toNodeId(1))?.widgets?.map((widget) => widget.value),
    ).toEqual(before)
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: `Node 1 (TestOverflowWidgets) has no widget '${name}'`,
      }),
      expect.objectContaining({ errorType: 'agent_graph_widget_missing' }),
    )
  })

  describe('a selection-dependent layout (PM-2356, PM-1932)', () => {
    const selectionComboNode = (widgets_values: unknown[]) => ({
      nodes: [
        {
          id: 1,
          type: 'TestSelectionCombo',
          pos: [0, 0] as [number, number],
          size: [210, 100] as [number, number],
          widgets_values,
        },
      ],
      links: [],
    })

    const setDocWidget = (doc: Y.Doc, name: string, value: unknown) => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      assert(widgets instanceof Y.Map)
      widgets.set(name, value)
    }

    it('does not report a sub-value only a non-selected option owns', () => {
      const { graph, doc, applyCollected, applyEdit } = setup(
        selectionComboNode(['seedream', 3]),
      )
      applyCollected()

      applyEdit(() => setDocWidget(doc, 'model.task_type', 'inpaint'))

      const node = graph.getNodeById(toNodeId(1))
      expect(node?.widgets?.map(({ name }) => name)).toEqual([
        'model',
        'model.size_preset',
      ])
      expect(reportError).not.toHaveBeenCalled()
    })

    it('does not report an overflow slot the current selection shortened', () => {
      const { graph, doc, applyCollected, applyEdit } = setup(
        selectionComboNode(['seedream', 3]),
      )
      applyCollected()

      applyEdit(() => setDocWidget(doc, '_extra_2', 99))

      expect(
        graph.getNodeById(toNodeId(1))?.widgets?.map(({ value }) => value),
      ).toEqual(['seedream', 3])
      expect(reportError).not.toHaveBeenCalled()
    })

    it('still reports an overflow slot no selection of this node can reach', () => {
      const { doc, applyCollected, applyEdit } = setup(
        selectionComboNode(['seedream', 3]),
      )
      applyCollected()

      applyEdit(() => setDocWidget(doc, '_extra_10', 99))

      expect(reportError).toHaveBeenCalledWith(
        expect.objectContaining({
          message: "Node 1 (TestSelectionCombo) has no widget '_extra_10'",
        }),
        expect.objectContaining({ errorType: 'agent_graph_widget_missing' }),
      )
    })

    it('still reports a sub-value the SELECTED option owns but the node did not mount', () => {
      const { doc, applyCollected, applyEdit } = setup(
        selectionComboNode(['seedream', 3]),
      )
      applyCollected()

      applyEdit(() => setDocWidget(doc, 'model.unmounted_field', 'x'))

      expect(reportError).toHaveBeenCalledWith(
        expect.objectContaining({
          message:
            "Node 1 (TestSelectionCombo) has no widget 'model.unmounted_field'",
        }),
        expect.objectContaining({ errorType: 'agent_graph_widget_missing' }),
      )
    })

    it('does not report a sub-value while a link feeds the selector and hides its options', () => {
      const { graph, doc, applyCollected, applyEdit } = setup(
        selectionComboNode(['seedream', 3]),
      )
      applyCollected()
      const node = graph.getNodeById(toNodeId(1))
      assert(node?.widgets)
      const selector = node.widgets.find(({ name }) => name === 'model')
      assert(selector)
      selector.connectionSuppressed = true
      node.widgets = node.widgets.filter(
        ({ name }) => !name.startsWith('model.'),
      )

      applyEdit(() => setDocWidget(doc, 'model.size_preset', 5))

      expect(node.widgets.map(({ name }) => name)).toEqual(['model'])
      expect(reportError).not.toHaveBeenCalled()
    })

    it('still reports a sub-value NO option owns, which is catalog drift', () => {
      const { doc, applyCollected, applyEdit } = setup(
        selectionComboNode(['seedream', 3]),
      )
      applyCollected()

      applyEdit(() => setDocWidget(doc, 'model.retired_field', 7))

      expect(reportError).toHaveBeenCalledWith(
        expect.objectContaining({
          message:
            "Node 1 (TestSelectionCombo) has no widget 'model.retired_field'",
        }),
        expect.objectContaining({ errorType: 'agent_graph_widget_missing' }),
      )
    })

    it('resolves a sub-value once its own option is selected', () => {
      const { graph, doc, applyCollected, applyEdit } = setup(
        selectionComboNode(['seedream', 3]),
      )
      applyCollected()

      applyEdit(() => {
        setDocWidget(doc, 'model', 'reference')
        setDocWidget(doc, 'model.task_type', 'outpaint')
      })

      const node = graph.getNodeById(toNodeId(1))
      expect(
        node?.widgets?.map(({ name, value }) => ({ name, value })),
      ).toEqual([
        { name: 'model', value: 'reference' },
        { name: 'model.task_type', value: 'outpaint' },
        { name: 'model.strength', value: 5 },
      ])
      expect(reportError).not.toHaveBeenCalled()
    })

    it('leaves a retained value unapplied when the selector arrives in a later edit', () => {
      const { graph, doc, applyCollected, applyEdit } = setup(
        selectionComboNode(['seedream', 3]),
      )
      applyCollected()

      applyEdit(() => setDocWidget(doc, 'model.task_type', 'outpaint'))
      applyEdit(() => setDocWidget(doc, 'model', 'reference'))

      const node = graph.getNodeById(toNodeId(1))
      expect(
        node?.widgets?.map(({ name, value }) => ({ name, value })),
      ).toEqual([
        { name: 'model', value: 'reference' },
        { name: 'model.task_type', value: 'edit' },
        { name: 'model.strength', value: 5 },
      ])
      expect(readDocWidgetValue(doc, '1', 'model.task_type')).toBe('outpaint')
      expect(reportError).not.toHaveBeenCalled()
    })

    describe('a container nested inside one option', () => {
      const nestedGroupNode = (widgets_values: unknown[]) => ({
        nodes: [
          {
            id: 1,
            type: 'TestSelectionComboNestedGroup',
            pos: [0, 0] as [number, number],
            size: [210, 100] as [number, number],
            widgets_values,
          },
        ],
        links: [],
      })

      it('does not report a group row the non-selected option owns', () => {
        const { doc, applyCollected, applyEdit } = setup(
          nestedGroupNode(['plain', 'a']),
        )
        applyCollected()

        applyEdit(() => setDocWidget(doc, 'model.rows.0.field', 'z'))

        expect(reportError).not.toHaveBeenCalled()
      })

      it('still reports a sub-value no option owns', () => {
        const { doc, applyCollected, applyEdit } = setup(
          nestedGroupNode(['plain', 'a']),
        )
        applyCollected()

        applyEdit(() => setDocWidget(doc, 'model.retired_field', 'z'))

        expect(reportError).toHaveBeenCalledWith(
          expect.objectContaining({
            message:
              "Node 1 (TestSelectionComboNestedGroup) has no widget 'model.retired_field'",
          }),
          expect.objectContaining({ errorType: 'agent_graph_widget_missing' }),
        )
      })
    })
  })

  it('keeps a named entry authoritative over its own overflow alias', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestOverflowWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11, 42],
        },
      ],
      links: [],
    })
    const setDocWidget = (name: string, value: number) => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      if (!(widgets instanceof Y.Map)) throw new Error('named storage')
      widgets.set(name, value)
    }
    doc.transact(() => {
      setDocWidget('overflow', 7)
    })

    applyCollected()
    const overflowWidget = () =>
      graph
        .getNodeById(toNodeId(1))
        ?.widgets?.find((widget) => widget.name === 'overflow')?.value

    // Initial configure resolves the collision in favor of the named entry.
    expect(overflowWidget()).toBe(7)

    // A later frame carrying only the alias must not overturn that.
    applyEdit(() => {
      setDocWidget('_extra_1', 99)
    })
    expect(overflowWidget()).toBe(7)

    // The named entry still applies normally.
    applyEdit(() => {
      setDocWidget('overflow', 8)
    })
    expect(overflowWidget()).toBe(8)
    expect(reportError).not.toHaveBeenCalled()
  })

  it('carries an overflow value to a widget the node mounts during configure', () => {
    const { graph, applyCollected } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestGrowingWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: ['faithful', 90],
        },
      ],
      links: [],
    })

    applyCollected()

    // A freshly constructed node has only `mode`, so sizing the restoration
    // array by the live widget list would drop `_extra_1` and leave the
    // sub-widget `mode`'s setter mounts on its default.
    expect(
      graph
        .getNodeById(toNodeId(1))
        ?.widgets?.map(({ name, value }) => ({ name, value })),
    ).toEqual([
      { name: 'mode', value: 'faithful' },
      { name: 'mode.detail', value: 90 },
    ])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('restores dependents after a prompt-only controller rebuilds them', () => {
    const { graph, applyCollected } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestPromptOnlyGrowingWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: ['second', 19],
        },
      ],
      links: [],
    })

    applyCollected()

    expect(
      graph
        .getNodeById(toNodeId(1))
        ?.widgets?.map(({ name, value }) => ({ name, value })),
    ).toEqual([
      { name: 'mode', value: 'second' },
      { name: 'mode.detail', value: 19 },
    ])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('carries a named value to a widget the node mounts during configure', () => {
    const { graph, applyCollected } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestTwoGrowing',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: ['faithful', 91, 71],
        },
      ],
      links: [],
    })

    applyCollected()

    expect(
      graph
        .getNodeById(toNodeId(1))
        ?.widgets?.map(({ name, value }) => ({ name, value })),
    ).toEqual([
      { name: 'mode', value: 'faithful' },
      { name: 'mode.a', value: 91 },
      { name: 'mode.b', value: 71 },
    ])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('keeps a named entry authoritative over its alias past that list', () => {
    const { graph, doc, applyCollected } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestTwoGrowing',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: ['faithful', 91, 71],
        },
      ],
      links: [],
    })
    doc.transact(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      if (!(widgets instanceof Y.Map)) throw new Error('named storage')
      widgets.set('mode.b', 55)
    })

    applyCollected()

    // Both `mode.b` and its `_extra_2` alias are deferred past `configure`, so
    // precedence now has to hold inside that deferred set too.
    expect(
      graph
        .getNodeById(toNodeId(1))
        ?.widgets?.map(({ name, value }) => ({ name, value })),
    ).toEqual([
      { name: 'mode', value: 'faithful' },
      { name: 'mode.a', value: 91 },
      { name: 'mode.b', value: 55 },
    ])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('ignores a creation-path name that matches no widget, without reporting', () => {
    const { graph, doc, applyCollected } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestOverflowWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11, 42],
        },
      ],
      links: [],
    })
    doc.transact(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      if (!(widgets instanceof Y.Map)) throw new Error('named storage')
      widgets.set('nonesuch', 7)
    })

    applyCollected()

    // The silence matches base; making every unmatched creation-path key
    // report is FE-3036 territory, not this seam.
    expect(
      graph
        .getNodeById(toNodeId(1))
        ?.widgets?.map(({ name, value }) => ({ name, value })),
    ).toEqual([
      { name: 'known', value: 11 },
      { name: 'transient', value: 20 },
      { name: 'overflow', value: 42 },
    ])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('does not count a creation-path name the node definition does not declare as a failure', () => {
    TestPlainWidgets.nodeData = fromPartial<
      NonNullable<LGraphNode['constructor']['nodeData']>
    >({
      inputs: {
        known: transformInputSpecV1ToV2(['INT', {}], { name: 'known' }),
        addedAfterCatalog: transformInputSpecV1ToV2(['INT', {}], {
          name: 'addedAfterCatalog',
        }),
      },
    })
    onTestFinished(() => {
      TestPlainWidgets.nodeData = undefined
    })
    const { graph, doc, applyCollected } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestPlainWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11, 20],
        },
      ],
      links: [],
    })
    doc.transact(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      assert(widgets instanceof Y.Map)
      widgets.set('chroma_subsampling', 'auto')
    })

    const result = applyCollected()

    expect(
      graph.getNodeById(toNodeId(1))?.widgets?.map((widget) => widget.value),
    ).toEqual([11, 20])
    expect(reportError).not.toHaveBeenCalled()
    expect(result.failureCount).toBe(0)
  })

  it('does not restore a constructed non-serializable widget by name', () => {
    const { graph, doc, applyCollected } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestOverflowWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11, 42],
        },
      ],
      links: [],
    })
    doc.transact(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      if (!(widgets instanceof Y.Map)) throw new Error('named storage')
      widgets.set('transient', 99)
    })

    applyCollected()

    expect(
      graph
        .getNodeById(toNodeId(1))
        ?.widgets?.find(({ name }) => name === 'transient')?.value,
    ).toBe(20)
    expect(reportError).not.toHaveBeenCalled()
  })

  it('drops a leaked value-control tail without reporting it', () => {
    const { graph, applyCollected } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestSeededOverflow',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11, 42, 'fixed', 'randomize'],
        },
      ],
      links: [],
    })

    const result = applyCollected()

    expect(
      graph
        .getNodeById(toNodeId(1))
        ?.widgets?.map(({ name, value }) => ({ name, value })),
    ).toEqual([
      { name: 'known', value: 11 },
      { name: 'seed', value: 42 },
      { name: 'control_after_generate', value: 'fixed' },
    ])
    expect(reportError).not.toHaveBeenCalled()
    expect(result.failureCount).toBe(0)
  })

  it('reports a control-mode overflow value behind a gap', () => {
    const { applyCollected, applyEdit, doc } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestSeededOverflow',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11, 42, 'fixed'],
        },
      ],
      links: [],
    })
    applyCollected()

    const result = applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      assert(widgets instanceof Y.Map)
      widgets.set('_extra_50', 'randomize')
    })

    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: `Node 1 (TestSeededOverflow) has no widget '_extra_50'`,
      }),
      expect.objectContaining({ errorType: 'agent_graph_widget_missing' }),
    )
    expect(result.failureCount).toBe(1)
  })

  it('reports a control-mode overflow value that is not the terminal suffix', () => {
    const { applyCollected } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestSeededOverflow',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11, 42, 'fixed', 'randomize', null],
        },
      ],
      links: [],
    })

    const result = applyCollected()

    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: `Node 1 (TestSeededOverflow) has no widget '_extra_3'`,
      }),
      expect.objectContaining({ errorType: 'agent_graph_widget_missing' }),
    )
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: `Node 1 (TestSeededOverflow) has no widget '_extra_4'`,
      }),
      expect.objectContaining({ errorType: 'agent_graph_widget_missing' }),
    )
    expect(result.failureCount).toBe(2)
  })

  it('still reports a non-control tail on a seeded dynamic combo node', () => {
    const { applyCollected } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestSeededOverflow',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11, 42, 'fixed', 7],
        },
      ],
      links: [],
    })

    applyCollected()

    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: `Node 1 (TestSeededOverflow) has no widget '_extra_3'`,
      }),
      expect.objectContaining({ errorType: 'agent_graph_widget_missing' }),
    )
  })

  it('still reports a control-mode tail on a node with no value control', () => {
    const { applyCollected } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestOverflowWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11, 42, 'randomize'],
        },
      ],
      links: [],
    })

    applyCollected()

    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: `Node 1 (TestOverflowWidgets) has no widget '_extra_2'`,
      }),
      expect.objectContaining({ errorType: 'agent_graph_widget_missing' }),
    )
  })

  it('reports an out-of-range overflow key on the creation path too', () => {
    const { graph, applyCollected } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestOverflowWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11, 42, 1],
        },
      ],
      links: [],
    })

    applyCollected()

    expect(
      graph
        .getNodeById(toNodeId(1))
        ?.widgets?.map(({ name, value }) => ({ name, value })),
    ).toEqual([
      { name: 'known', value: 11 },
      { name: 'transient', value: 20 },
      { name: 'overflow', value: 42 },
    ])
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: `Node 1 (TestOverflowWidgets) has no widget '_extra_2'`,
      }),
      expect.objectContaining({
        errorType: 'agent_graph_widget_missing',
        context: expect.objectContaining({
          availableWidgetNames: ['known', 'transient', 'overflow'],
          overflowIndex: 2,
          supportsDynamicWidgetOverflow: true,
          serializableWidgetNames: ['known', 'overflow'],
        }),
      }),
    )
  })

  it('applies an alias to a widget the same frame mounts', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestGrowingWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: ['creative'],
        },
      ],
      links: [],
    })
    applyCollected()

    // `mode` already holds its key's position in the document map, so the
    // alias is replayed after the setter that mounts the widget it addresses.
    applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      if (!(widgets instanceof Y.Map)) throw new Error('named storage')
      widgets.set('_extra_1', 90)
      widgets.set('mode', 'faithful')
    })

    expect(
      graph
        .getNodeById(toNodeId(1))
        ?.widgets?.map(({ name, value }) => ({ name, value })),
    ).toEqual([
      { name: 'mode', value: 'faithful' },
      { name: 'mode.detail', value: 90 },
    ])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('applies aliases after selectors in a replacement widget map', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestGrowingWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: ['creative'],
        },
      ],
      links: [],
    })
    applyCollected()

    applyEdit(() => {
      const node = nodesMap(doc).get('1')
      if (!(node instanceof Y.Map)) throw new Error('node storage')
      node.set(
        'widgets',
        new Y.Map([
          ['_extra_1', 90],
          ['mode', 'faithful'],
        ]),
      )
    })

    expect(
      graph
        .getNodeById(toNodeId(1))
        ?.widgets?.map(({ name, value }) => ({ name, value })),
    ).toEqual([
      { name: 'mode', value: 'faithful' },
      { name: 'mode.detail', value: 90 },
    ])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('applies a named sub-widget after the selector that mounts it', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestTwoGrowing',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: ['creative'],
        },
      ],
      links: [],
    })
    applyCollected()

    // `mode.a` is catalogued, so the host stores 91 under that name — but the
    // widget does not exist until `mode`'s setter mounts it. Its key precedes
    // the selector's here, which is the only thing this pins.
    applyEdit(() => {
      const node = nodesMap(doc).get('1')
      if (!(node instanceof Y.Map)) throw new Error('node storage')
      node.set(
        'widgets',
        new Y.Map<unknown>([
          ['mode.a', 91],
          ['mode', 'faithful'],
        ]),
      )
    })

    expect(
      graph
        .getNodeById(toNodeId(1))
        ?.widgets?.map(({ name, value }) => ({ name, value })),
    ).toEqual([
      { name: 'mode', value: 'faithful' },
      { name: 'mode.a', value: 91 },
      { name: 'mode.b', value: 70 },
    ])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('applies a mounted child after the selector rebuilds its widgets', () => {
    const { graph, doc, applyCollected } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestTwoGrowing',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: ['faithful', 91, 71],
        },
      ],
      links: [],
    })
    applyCollected()

    const remote = new Y.Doc()
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(doc))
    const before = Y.encodeStateVector(doc)
    remote.transact(() => {
      const node = nodesMap(remote).get('1')
      if (!(node instanceof Y.Map)) throw new Error('node storage')
      node.set(
        'widgets',
        new Y.Map<unknown>([
          ['mode.a', 92],
          ['_extra_2', 72],
          ['mode', 'second'],
        ]),
      )
    })
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(remote, before))
    remote.destroy()
    applyCollected()

    expect(
      graph
        .getNodeById(toNodeId(1))
        ?.widgets?.map(({ name, value }) => ({ name, value })),
    ).toEqual([
      { name: 'mode', value: 'second' },
      { name: 'mode.a', value: 92 },
      { name: 'mode.b', value: 72 },
    ])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('restores a nested widget after its selectors mount during configure', () => {
    const { graph, applyCollected } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestNestedGrowing',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: ['faithful', 'on', 5],
        },
      ],
      links: [],
    })

    applyCollected()

    expect(
      graph
        .getNodeById(toNodeId(1))
        ?.widgets?.map(({ name, value }) => ({ name, value })),
    ).toEqual([
      { name: 'mode', value: 'faithful' },
      { name: 'mode.inner', value: 'on' },
      { name: 'mode.inner.x', value: 5 },
    ])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('applies nested widget values regardless of document map order', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestNestedGrowing',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: ['creative'],
        },
      ],
      links: [],
    })
    applyCollected()

    applyEdit(() => {
      const node = nodesMap(doc).get('1')
      if (!(node instanceof Y.Map)) throw new Error('node storage')
      node.set(
        'widgets',
        new Y.Map<unknown>([
          ['mode.inner.x', 5],
          ['mode.inner', 'on'],
          ['mode', 'faithful'],
        ]),
      )
    })

    expect(
      graph
        .getNodeById(toNodeId(1))
        ?.widgets?.map(({ name, value }) => ({ name, value })),
    ).toEqual([
      { name: 'mode', value: 'faithful' },
      { name: 'mode.inner', value: 'on' },
      { name: 'mode.inner.x', value: 5 },
    ])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('holds an alias frame against a pending local write to its widget', () => {
    const { graph, doc, applyCollected, applyEdit } = setup(
      {
        nodes: [
          {
            id: 1,
            type: 'TestOverflowWidgets',
            pos: [0, 0],
            size: [210, 100],
            widgets_values: [11, 42],
          },
        ],
        links: [],
      },
      {
        // `LocalWidgetWrites` keys the hold by the name the local op carried.
        holdsLocalWrite: (_, widget) => widget === 'overflow',
      },
    )
    applyCollected()

    applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      if (!(widgets instanceof Y.Map)) throw new Error('named storage')
      widgets.set('_extra_1', 99)
    })

    expect(
      graph
        .getNodeById(toNodeId(1))
        ?.widgets?.find(({ name }) => name === 'overflow')?.value,
    ).toBe(42)
  })

  it('reverts a rejected write that the document stores under an alias', () => {
    const { graph, doc, applier, applyCollected } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestOverflowWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11, 42],
        },
      ],
      links: [],
    })
    applyCollected()
    const widget = graph
      .getNodeById(toNodeId(1))
      ?.widgets?.find(({ name }) => name === 'overflow')
    assert.exists(widget, 'overflow widget')
    widget.value = 99

    // The op names the live widget; the document stores it as `_extra_1`.
    applier.applyChanges(
      doc,
      changesForRejectedOps(doc, [
        fromPartial<Op>({ op: 'set_widget', node_id: 1, widget: 'overflow' }),
      ]),
      CONTEXT,
    )

    expect(widget.value).toBe(42)
  })

  it('restores the document link into an input a rejected connect replaced', () => {
    const { graph, doc, applier, applyCollected } = setup({
      nodes: [sourceNode(1), sinkNode(2), sourceNode(3)],
      links: [[7, 1, 0, 2, 0, 'IMAGE']],
    })
    applyCollected()
    const target = graph.getNodeById(toNodeId(2))
    const local = graph.getNodeById(toNodeId(3))?.connect(0, target, 0)
    assert.exists(local, 'local link was not created')
    expect(graph.links.has(toLinkId(7))).toBe(false)

    applier.applyChanges(
      doc,
      changesForRejectedOps(doc, [
        fromPartial<Op>({
          op: 'connect',
          link_id: Number(local.id),
          from_node: 3,
          from_slot: 0,
          to_node: 2,
          to_slot: 0,
        }),
      ]),
      CONTEXT,
    )

    expect(target?.inputs[0]?.link).toBe(toLinkId(7))
    expect(graph.links.has(local.id)).toBe(false)
  })

  it('reverts only the rejected flag register', () => {
    const { graph, doc, applier, applyCollected } = setup({
      nodes: [sourceNode(1, { flags: { pinned: true } })],
      links: [],
    })
    applyCollected()
    const node = graph.getNodeById(toNodeId(1))
    assert.exists(node)
    node.pin(false)
    node.collapse()

    applier.applyChanges(
      doc,
      changesForRejectedOps(doc, [
        envelope({
          op: 'set_node_field',
          node_id: 1,
          field: 'flags.collapsed',
          value: true,
        }),
      ]),
      CONTEXT,
    )

    expect(node).toMatchObject({ collapsed: false, pinned: false })
  })

  it('leaves an alias-shaped live widget addressing its own document entry', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestAliasNamedWidget',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [1, 2, 3],
        },
      ],
      links: [],
    })
    applyCollected()

    // `_extra_1` is this node's widget at index 2, not an alias for index 1.
    applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      if (!(widgets instanceof Y.Map)) throw new Error('named storage')
      widgets.set('_extra_1', 7)
    })

    expect(
      graph.getNodeById(toNodeId(1))?.widgets?.map(({ value }) => value),
    ).toEqual([1, 2, 7])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('does not treat a prototype-named widget as present in the document', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestPrototypeNamedWidget',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [1, 2],
        },
      ],
      links: [],
    })
    applyCollected()

    // `'constructor' in document` is true for every plain object; only an own
    // key means the document really addresses the widget by name.
    applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      if (!(widgets instanceof Y.Map)) throw new Error('named storage')
      widgets.set('_extra_1', 7)
    })

    expect(
      graph.getNodeById(toNodeId(1))?.widgets?.map(({ value }) => value),
    ).toEqual([1, 7])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('creates document nodes and links with the document ids, without the placement ghost flag', () => {
    const { graph, applyCollected } = setup({
      nodes: [
        sourceNode(1, { flags: { ghost: true, collapsed: true } }),
        sinkNode(2),
      ],
      links: [[7, 1, 0, 2, 0, 'IMAGE']],
    })

    const result = applyCollected()

    expect(result.createdNodeIds).toEqual([toNodeId(1), toNodeId(2)])
    const source = graph.getNodeById(toNodeId(1))
    expect(source?.flags).toEqual({ collapsed: true })
    expect(source?.widgets?.[0]?.value).toBe(20)
    const link = graph.links.get(toLinkId(7))
    expect(link).toMatchObject({
      origin_id: toNodeId(1),
      target_id: toNodeId(2),
    })
    expect(graph.state.lastLinkId).toBeGreaterThanOrEqual(7)
  })

  it("restores an edited or reopened widget record through the node's own configure", () => {
    const workflow: WorkflowJSON = {
      nodes: [
        {
          id: 1,
          type: 'TestRecordRestore',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [10],
        },
      ],
      links: [],
    }
    const { graph, applier, doc, applyCollected, applyEdit } = setup(workflow)
    applyCollected()
    const node = graph.getNodeById(toNodeId(1))
    assert(node instanceof TestRecordRestore)

    applyEdit(() =>
      storeRecord(doc, {
        addedAfterCatalog: 21,
        known: 11,
        videopreview: 'a.mp4',
      }),
    )
    expect(node.widgets?.map((widget) => widget.value)).toEqual([11, 21])
    expect(node.videopreview).toBe('a.mp4')

    const reopened = followedDoc(workflow, CATALOG)
    reopened.doc.transact(() =>
      storeRecord(reopened.doc, {
        addedAfterCatalog: 22,
        known: 12,
        videopreview: 'b.mp4',
      }),
    )
    applier.applyChanges(
      reopened.doc,
      reopened.collector.take(),
      CONTEXT,
      'replace',
    )
    expect(graph.getNodeById(toNodeId(1))).toBe(node)
    expect(node.widgets?.map((widget) => widget.value)).toEqual([12, 22])
    expect(node.videopreview).toBe('b.mp4')
    expect(reportError).not.toHaveBeenCalled()
  })

  it('restores the named widget map, not an opaque record beside it', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        {
          id: 1,
          type: 'TestPlainWidgets',
          pos: [0, 0],
          size: [210, 100],
          widgets_values: [11],
        },
      ],
      links: [],
    })
    const docNode = nodesMap(doc).get('1')
    assert(docNode instanceof Y.Map)
    docNode.set(OPAQUE_WIDGETS_KEY, { known: 91 })

    applyCollected()
    const node = graph.getNodeById(toNodeId(1))
    expect(node?.widgets?.[0]?.value).toBe(11)

    applyEdit(() => {
      const widgets = docNode.get('widgets')
      assert(widgets instanceof Y.Map)
      widgets.set('known', 12)
    })
    expect(node?.widgets?.[0]?.value).toBe(12)
  })

  it("saves an unregistered node's current record-form widget values", () => {
    const workflow: WorkflowJSON = {
      nodes: [{ id: 1, type: 'NotInstalled', pos: [0, 0], size: [210, 100] }],
      links: [],
    }
    const { graph, applier, doc, applyCollected, applyEdit } = setup(workflow)
    const created = { video: 'clip.mp4', frame_load_cap: 8 }
    doc.transact(() => storeRecord(doc, created))

    applyCollected()
    const placeholder = graph.getNodeById(toNodeId(1))
    expect(placeholder?.has_errors).toBe(true)
    expect(placeholder?.serialize().widgets_values).toEqual(created)

    const edited = { video: 'edit.mp4', frame_load_cap: 16 }
    applyEdit(() => storeRecord(doc, edited))
    expect(placeholder?.serialize().widgets_values).toEqual(edited)

    const reopenedRecord = { video: 'reopen.mp4', frame_load_cap: 24 }
    const reopened = followedDoc(workflow, CATALOG)
    reopened.doc.transact(() => storeRecord(reopened.doc, reopenedRecord))
    applier.applyChanges(
      reopened.doc,
      reopened.collector.take(),
      CONTEXT,
      'replace',
    )
    expect(graph.getNodeById(toNodeId(1))).toBe(placeholder)
    expect(placeholder?.serialize().widgets_values).toEqual(reopenedRecord)
  })

  it.for([
    { label: 'undersized', size: [10, 10] },
    { label: 'absent', size: undefined },
  ])(
    'floors a created node at its computed size when the document size is $label',
    ({ size }) => {
      const { graph, applyCollected } = setup({
        nodes: [sourceNode(1, { size })],
        links: [],
      })
      applyCollected()

      const node = graph.getNodeById(toNodeId(1))
      expect([...(node?.size ?? [])]).toEqual([
        ...new TestSource().computeSize(),
      ])
    },
  )

  it('keeps a document size that already fits the node content', () => {
    const { graph, applyCollected } = setup({
      nodes: [sourceNode(1, { size: [600, 400] })],
      links: [],
    })
    applyCollected()

    expect([...(graph.getNodeById(toNodeId(1))?.size ?? [])]).toEqual([
      600, 400,
    ])
  })

  it.for([
    {
      field: 'flags.collapsed',
      key: 'flags',
      value: { collapsed: true },
      expected: true,
      renderedSize: [LiteGraph.NODE_COLLAPSED_WIDTH, 0],
    },
    {
      field: 'flags.pinned',
      key: 'flags',
      value: { pinned: true },
      expected: true,
      renderedSize: [210, 100],
    },
    {
      field: 'mode',
      key: 'mode',
      value: 3,
      expected: 3,
      renderedSize: [210, 100],
    },
    {
      field: 'mode',
      key: 'mode',
      value: 4,
      expected: 4,
      renderedSize: [210, 100],
    },
  ])(
    'announces $field=$value once when applying and reapplying a document field',
    ({ field, key, value, expected, renderedSize }) => {
      const { graph, doc, applyCollected, applyEdit } = setup({
        nodes: [sourceNode(1)],
        links: [],
      })
      applyCollected()
      const node = graph.getNodeById(toNodeId(1))
      assert.exists(node)
      const listener = vi.fn()
      onTestFinished(onGraphIntent(listener))

      applyEdit(() => nodesMap(doc).get('1')?.set(key, value))
      applyEdit(() => nodesMap(doc).get('1')?.set(key, value))

      expect(listener).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          type: 'set_node_field',
          field,
          value: expected,
          source: 'agent-remote',
        }),
      )
      expect([...node.size]).toEqual([210, 100])
      expect([...node.renderingSize]).toEqual(renderedSize)
    },
  )

  it.for([
    {
      flags: {},
      collapsed: false,
      pinned: false,
      resizable: true,
      renderedSize: [210, 100],
    },
    {
      flags: { pinned: true },
      collapsed: false,
      pinned: true,
      resizable: false,
      renderedSize: [210, 100],
    },
    {
      flags: { collapsed: true },
      collapsed: true,
      pinned: false,
      resizable: true,
      renderedSize: [LiteGraph.NODE_COLLAPSED_WIDTH, 0],
    },
  ])(
    'updates pinned, collapsed and custom flags to $flags',
    ({ flags, collapsed, pinned, resizable, renderedSize }) => {
      const { graph, doc, applyCollected, applyEdit } = setup({
        nodes: [
          sourceNode(1, {
            flags: { pinned: true, collapsed: true, allow_interaction: true },
          }),
        ],
        links: [],
      })
      applyCollected()
      const node = graph.getNodeById(toNodeId(1))
      assert.exists(node)

      applyEdit(() => nodesMap(doc).get('1')?.set('flags', flags))

      expect(node.collapsed).toBe(collapsed)
      expect(node.pinned).toBe(pinned)
      expect(node.resizable).toBe(resizable)
      expect(node.flags.allow_interaction).toBeUndefined()
      expect([...node.renderingSize]).toEqual(renderedSize)
    },
  )

  it('creates trigger slots through the mode channel', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [sourceNode(1)],
      links: [],
    })
    applyCollected()

    applyEdit(() => nodesMap(doc).get('1')?.set('mode', 3))

    const node = graph.getNodeById(toNodeId(1))
    assert.exists(node)
    expect(node.inputs.map(({ name }) => name)).toContain('onTrigger')
    expect(node.outputs.map(({ name }) => name)).toContain('onExecuted')
  })

  it('reports a refused mode once and preserves the live mode', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [sourceNode(1)],
      links: [],
    })
    applyCollected()

    applyEdit(() => nodesMap(doc).get('1')?.set('mode', 99))
    applyEdit(() => nodesMap(doc).get('1')?.set('mode', 99))

    expect(graph.getNodeById(toNodeId(1))?.mode).toBe(0)
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      expect.objectContaining({ errorType: 'agent_graph_node_mode_rejected' }),
    )
  })

  it.for([
    {
      initial: {},
      update: { color: '#322', bgcolor: '#533' },
      expected: { color: '#322', bgcolor: '#533' },
      calls: 1,
    },
    {
      initial: {},
      update: { color: '#123456', bgcolor: '#654321' },
      expected: { color: '#123456', bgcolor: '#654321' },
      calls: 0,
    },
    {
      initial: { color: '#123456', bgcolor: '#533' },
      update: { color: '#322' },
      expected: { color: '#322', bgcolor: '#533' },
      calls: 1,
    },
    {
      initial: { color: '#322', bgcolor: '#654321' },
      update: { bgcolor: '#533' },
      expected: { color: '#322', bgcolor: '#533' },
      calls: 1,
    },
  ])(
    'applies colour update $update using a named option when available',
    ({ initial, update, expected, calls }) => {
      const { graph, doc, applyCollected, applyEdit } = setup({
        nodes: [sourceNode(1)],
        links: [],
      })
      applyCollected()
      const node = graph.getNodeById(toNodeId(1))
      assert.exists(node)
      Object.assign(node, initial)
      const setColorOption = vi.spyOn(node, 'setColorOption')

      applyEdit(() => {
        nodesMap(doc).get('1')?.set('color', update.color)
        nodesMap(doc).get('1')?.set('bgcolor', update.bgcolor)
      })

      expect(node).toMatchObject(expected)
      expect(setColorOption).toHaveBeenCalledTimes(calls)
    },
  )

  it('keeps a local colour, shape and property when a frame edits only the title (FE-3494)', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [
        sourceNode(1, {
          color: '#232',
          bgcolor: '#353',
          shape: LiteGraph.CARD_SHAPE,
          properties: { mode: 'document' },
        }),
      ],
      links: [],
    })
    applyCollected()
    const node = graph.getNodeById(toNodeId(1))
    assert.exists(node)
    Object.assign(node, { color: '#322', bgcolor: '#533' })
    node.shape = LiteGraph.BOX_SHAPE
    node.setProperty('mode', 'local')

    applyEdit(() => nodesMap(doc).get('1')?.set('title', 'Renamed'))

    expect(node).toMatchObject({
      title: 'Renamed',
      color: '#322',
      bgcolor: '#533',
      shape: LiteGraph.BOX_SHAPE,
      properties: { mode: 'local' },
    })
  })

  it('replaces live flags with the document flags but keeps a live placement ghost', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [sourceNode(1, { flags: { pinned: true } })],
      links: [],
    })
    applyCollected()
    const node = graph.getNodeById(toNodeId(1))
    assert.exists(node, 'node 1 was not created')
    node.flags.ghost = true

    applyEdit(() => {
      nodesMap(doc).get('1')?.set('flags', { collapsed: true })
    })

    expect(node.flags).toEqual({ collapsed: true, ghost: true })
  })

  it('mirrors one flag register without replacing its locally edited sibling', () => {
    const { graph, doc, collector, applier, applyCollected } = setup({
      nodes: [sourceNode(1, { flags: { pinned: true } })],
      links: [],
    })
    applyCollected()
    const node = graph.getNodeById(toNodeId(1))
    assert.exists(node, 'node 1 was not created')
    node.pin(false)

    const collapse = envelope({
      op: 'set_node_field',
      node_id: 1,
      field: 'flags.collapsed',
      value: true,
    })
    expect(applyOps(doc, [collapse], CATALOG).outcomes).toEqual([
      { op_id: collapse.op_id, outcome: 'applied' },
    ])
    applier.applyChanges(doc, collector.take(), CONTEXT)

    expect(node).toMatchObject({ collapsed: true, pinned: false })
  })

  it('applies the rest of a frame when one operation throws, and reports it once', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [sourceNode(1)],
      links: [],
    })
    applyCollected()
    const doomed = graph.getNodeById(toNodeId(1))
    assert.exists(doomed, 'node 1 was not created')
    doomed.onRemoved = () => {
      throw new Error('extension hook exploded')
    }

    const result = applyEdit(() => {
      nodesMap(doc).delete('1')
      nodesMap(doc).set('2', new Y.Map<unknown>(Object.entries(sinkNode(2))))
    })

    expect(result.createdNodeIds).toEqual([toNodeId(2)])
    expect(result.failureCount).toBe(1)
    expect(graph.getNodeById(toNodeId(2))).toBeTruthy()
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'extension hook exploded' }),
      expect.objectContaining({
        errorType: 'agent_graph_apply_failed',
        context: {
          actor: 'agent',
          opIds: ['op-1'],
          omittedOpIdCount: 0,
        },
      }),
    )
  })

  it.for([
    ['human:private-user:private-tab', 'human'],
    ['human:private:user:private-tab', 'human'],
    ['human:private-user', 'human'],
    ['agent:private-thread:private-turn:extra', 'agent'],
    ['private-user@example.com', 'unknown'],
    ['system:private-user', 'unknown'],
    ['agent-remote', 'agent-remote'],
    ['agent-collected', 'agent-collected'],
    ['system:client-seed', 'system:client-seed'],
    ['system:mint', 'system:mint'],
  ] as const)(
    'reports only the actor kind of %s when an operation throws',
    ([actor, kind]) => {
      const { graph, doc, applyCollected } = setup({
        nodes: [sourceNode(1)],
        links: [],
      })
      applyCollected()
      const doomed = graph.getNodeById(toNodeId(1))
      assert.exists(doomed)
      doomed.onRemoved = () => {
        throw new Error('extension hook exploded')
      }
      doc.transact(() => nodesMap(doc).delete('1'))
      applyCollected({ actor, opIds: ['op-1'] })

      expect(reportError).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'extension hook exploded' }),
        expect.objectContaining({
          errorType: 'agent_graph_apply_failed',
          context: { actor: kind, opIds: ['op-1'], omittedOpIdCount: 0 },
        }),
      )
      expect(JSON.stringify(vi.mocked(reportError).mock.calls)).not.toContain(
        'private',
      )
    },
  )

  it('counts each frame against its own depth when an extension hook re-enters the applier', () => {
    const { graph, doc, applier, applyCollected, applyEdit } = setup({
      nodes: [sourceNode(1), sinkNode(2)],
      links: [],
    })
    applyCollected()
    const outer = graph.getNodeById(toNodeId(1))
    const victim = graph.getNodeById(toNodeId(2))
    assert.exists(outer, 'nodes 1 and 2 were not created')
    assert.exists(victim, 'nodes 1 and 2 were not created')
    victim.onRemoved = () => {
      throw new Error('inner hook exploded')
    }

    let inner: ReturnType<typeof applier.applyChanges> | undefined
    outer.onRemoved = () => {
      inner = applier.applyChanges(
        doc,
        {
          nodes: new Map([['2', 'delete']]),
          widgets: new Map(),
          resyncNodes: new Map(),
          links: new Set(),
        },
        { actor: 'agent:inner', opIds: ['op-inner'] },
      )
      throw new Error('extension hook exploded')
    }

    const result = applyEdit(() => {
      nodesMap(doc).delete('1')
    })

    expect(inner?.failureCount).toBe(1)
    expect(result.failureCount).toBe(1)
  })

  it('counts a degradation that never threw: an unresolved link', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [sourceNode(1), sinkNode(2)],
      links: [[7, 1, 0, 2, 0, 'IMAGE']],
    })
    applyCollected()
    expect(graph.links.has(toLinkId(7))).toBe(true)

    const result = applyEdit(() => {
      nodesMap(doc)
        .get('2')
        ?.set('inputs', [{ name: 'bogus', type: 'IMAGE', link: 7 }])
      linksMap(doc).set('7', [7, 1, 0, 2, 0, 'IMAGE'])
    })

    expect(result.failureCount).toBe(1)
    expect(reportError).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ errorType: 'agent_graph_link_unresolved' }),
    )
  })

  it('counts a degradation that never threw: a subgraph definition that will not register', () => {
    const { doc, applyCollected, applyEdit } = setup({
      nodes: [sourceNode(1)],
      links: [],
    })
    applyCollected()

    const result = applyEdit(() => {
      doc
        .getMap<unknown>('definitions')
        .set(
          'bad',
          new Y.Map<unknown>(
            Object.entries({ id: 'not-a-uuid', name: 'Broken' }),
          ),
        )
    })

    expect(result.failureCount).toBe(1)
    expect(reportError).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        errorType: 'agent_subgraph_definitions_failed',
      }),
    )
  })

  describe('subgraph definition registration', () => {
    const OUTER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const INNER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const UNRELATED = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
    const interior = (type: string): ISerialisedNode => ({
      id: 1,
      type,
      pos: [0, 0],
      size: [100, 80],
      flags: {},
      order: 0,
      mode: 0,
    })
    const outer = () =>
      createTestSubgraphData({ id: OUTER, nodes: [interior(INNER)] })
    const inner = (type = 'TestSink') =>
      createTestSubgraphData({ id: INNER, nodes: [interior(type)] })

    it.for([
      ['outer first', () => [outer(), inner()]],
      ['inner first', () => [inner(), outer()]],
    ] as const)(
      'registers a definition that nests a sibling delivered %s',
      ([, definitions]) => {
        const { graph, applyCollected } = setup({
          nodes: [],
          links: [],
          definitions: { subgraphs: definitions() },
        })

        const result = applyCollected()

        expect(result.failureCount).toBe(0)
        expect(graph.subgraphs.has(INNER)).toBe(true)
        expect(
          graph.subgraphs.get(OUTER)?.nodes.map(({ type }) => type),
        ).toEqual([INNER])
      },
    )

    it('registers a definition whose interior links arrive as tuples', () => {
      const definition = createTestSubgraphData({
        id: OUTER,
        nodes: [interior('TestSink')],
        links: [],
      })
      const { graph, applyCollected } = setup({
        nodes: [],
        links: [],
        definitions: {
          subgraphs: [
            {
              ...definition,
              links: [[7, 1, 0, 1, 0, 'IMAGE']],
            },
          ],
        },
      })

      const result = applyCollected()

      expect(result.failureCount).toBe(0)
      expect(graph.subgraphs.has(OUTER)).toBe(true)
      expect(reportError).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          errorType: 'agent_subgraph_definitions_failed',
        }),
      )
    })

    it('reports a malformed definition and registers its valid sibling', () => {
      const { graph, applyCollected } = setup({
        nodes: [],
        links: [],
        definitions: {
          subgraphs: [inner(), { ...outer(), inputs: 'invalid' }],
        },
      })

      const result = applyCollected()

      expect(result.failureCount).toBe(1)
      expect([...graph.subgraphs.keys()]).toEqual([INNER])
      expect(reportError).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining(`${OUTER} is malformed: inputs`),
        }),
        expect.objectContaining({
          errorType: 'agent_subgraph_definitions_failed',
          context: expect.objectContaining({ definitionId: OUTER }),
        }),
      )
    })

    it.for(['inputNode', 'outputNode'] as const)(
      'registers a definition written without its %s',
      (missing) => {
        const definition = omit(
          createTestSubgraphData({ id: OUTER, nodes: [interior('TestSink')] }),
          [missing],
        )
        const { graph, applyCollected } = setup({
          nodes: [],
          links: [],
          definitions: { subgraphs: [definition] },
        })

        const result = applyCollected()

        expect(result.failureCount).toBe(0)
        const live = graph.subgraphs.get(OUTER)
        expect(live?.nodes.map(({ type }) => type)).toEqual(['TestSink'])
        expect(live?.inputNode.size[0]).toBeGreaterThan(0)
        expect(live?.outputNode.size[0]).toBeGreaterThan(0)
        expect(live?.inputNode.pos[0]).toBeLessThan(
          live?.outputNode.pos[0] ?? 0,
        )
      },
    )

    it.for(['inputNode', 'outputNode'] as const)(
      'registers a definition whose %s has no bounds',
      (bare) => {
        const full = createTestSubgraphData({
          id: OUTER,
          nodes: [interior('TestSink')],
        })
        const definition = { ...full, [bare]: { id: full[bare].id } }
        const { graph, applyCollected } = setup({
          nodes: [],
          links: [],
          definitions: { subgraphs: [definition] },
        })

        const result = applyCollected()

        expect(result.failureCount).toBe(0)
        const live = graph.subgraphs.get(OUTER)
        expect(live?.[bare].size[0]).toBeGreaterThan(0)
        expect(live?.inputNode.pos[0]).toBeLessThan(
          live?.outputNode.pos[0] ?? 0,
        )
      },
    )

    it('does not register a definition that nests a malformed one', () => {
      const unrelated = createTestSubgraphData({
        id: UNRELATED,
        nodes: [interior('TestSink')],
      })
      const { graph, applyCollected } = setup({
        nodes: [],
        links: [],
        definitions: {
          subgraphs: [outer(), { ...inner(), inputs: 'invalid' }, unrelated],
        },
      })

      const result = applyCollected()

      expect(result.failureCount).toBe(2)
      expect([...graph.subgraphs.keys()]).toEqual([UNRELATED])
      expect(reportError).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          errorType: 'agent_subgraph_definitions_failed',
          context: expect.objectContaining({ definitionId: OUTER }),
        }),
      )
    })

    it('registers a valid sibling when another definition fails to configure', () => {
      const unrelated = createTestSubgraphData({
        id: UNRELATED,
        nodes: [interior('TestSink')],
      })
      const { graph, applyCollected } = setup({
        nodes: [],
        links: [],
        definitions: {
          subgraphs: [outer(), inner('TestThrowingConfigure'), unrelated],
        },
      })

      const result = applyCollected()

      expect(result.failureCount).toBe(2)
      expect([...graph.subgraphs.keys()]).toEqual([UNRELATED])
      expect(reportError).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'configure exploded' }),
        expect.objectContaining({
          errorType: 'agent_subgraph_definitions_failed',
          context: expect.objectContaining({ definitionId: INNER }),
        }),
      )
      expect(reportError).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          errorType: 'agent_subgraph_definitions_failed',
          context: expect.objectContaining({ definitionId: OUTER }),
        }),
      )
    })

    const MALFORMED = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
    const CYCLE_A = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
    const CYCLE_B = 'ffffffff-ffff-4fff-8fff-ffffffffffff'

    it.for([
      [
        'nests a malformed definition',
        () => [
          inner(MALFORMED),
          { ...createTestSubgraphData({ id: MALFORMED }), inputs: 'invalid' },
        ],
      ],
      ['fails to configure', () => [inner('TestThrowingConfigure')]],
    ] as const)(
      'does not register a parent whose child %s when an unrelated cycle exists',
      ([, children]) => {
        const { graph, applyCollected } = setup({
          nodes: [],
          links: [],
          definitions: {
            subgraphs: [
              createTestSubgraphData({
                id: CYCLE_A,
                nodes: [interior(CYCLE_B)],
              }),
              createTestSubgraphData({
                id: CYCLE_B,
                nodes: [interior(CYCLE_A)],
              }),
              outer(),
              ...children(),
            ],
          },
        })

        applyCollected()

        expect(graph.subgraphs.has(INNER)).toBe(false)
        expect(graph.subgraphs.has(OUTER)).toBe(false)
        expect(reportError).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            errorType: 'agent_subgraph_definitions_failed',
            context: expect.objectContaining({ definitionId: OUTER }),
          }),
        )
      },
    )
  })

  it('restores a widget and its mirrored property when a widget callback throws', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [sourceNode(1)],
      links: [],
    })
    applyCollected()
    const node = graph.getNodeById(toNodeId(1))
    const widget = node?.widgets?.[0]
    assert.exists(node, 'node 1 was not created')
    assert.exists(widget, 'node 1 was not created')
    node.properties.steps = 20
    widget.options.property = 'steps'
    node.onWidgetChanged = () => {
      throw new Error('extension hook exploded')
    }

    applyEdit(() => {
      const widgets = nodesMap(doc).get('1')?.get('widgets')
      if (!(widgets instanceof Y.Map)) throw new Error('named storage')
      widgets.set('steps', 35)
    })

    expect(widget.value).toBe(20)
    expect(node.properties.steps).toBe(20)
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'extension hook exploded' }),
      expect.objectContaining({ errorType: 'agent_graph_apply_failed' }),
    )
  })

  it('reports bounded apply context and owner scope when a created node collides with an id in a sibling subgraph', () => {
    const graph = new LGraph()
    const subgraph = createTestSubgraph({ rootGraph: graph, inputs: [] })
    graph.subgraphs.set(subgraph.id, subgraph)
    const interior = new LGraphNode('Interior')
    subgraph.add(interior)
    const host = createTestSubgraphNode(subgraph, { id: 501 })
    graph.add(host)
    const collidingId = Number(interior.id)

    const { doc, collector } = followedDoc(
      { nodes: [sourceNode(collidingId)], links: [] },
      CATALOG,
    )

    const firstOpId = 'a'.repeat(128)
    const secondOpId = 'b'.repeat(128)
    const thirdOpId = 'c'.repeat(128)
    const fourthOpId = 'd'.repeat(128)
    const omittedOpId = 'e'.repeat(128)
    const opIds = [firstOpId, secondOpId, thirdOpId, fourthOpId, omittedOpId]
    new LiveGraphApplier({ getGraph: () => graph }).applyChanges(
      doc,
      collector.take(),
      { actor: 'agent:private-thread:private-turn', opIds },
    )

    const created = graph._nodes.find((node) => node.type === 'TestSource')
    expect(created).toBeDefined()
    expect(created?.id).not.toBe(toNodeId(collidingId))
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          `Live graph reminted node ${collidingId} as`,
        ),
      }),
      expect.objectContaining({
        errorType: 'agent_graph_node_id_reminted',
        context: expect.objectContaining({
          nodeId: String(collidingId),
          nodeType: 'TestSource',
          mode: 'merge',
          existingOwnerKind: 'subgraph',
          existingOwnerGraphId: subgraph.id,
          actor: 'agent',
          opIds: [firstOpId, secondOpId, thirdOpId, fourthOpId],
          omittedOpIdCount: 1,
          liveAgentTurn: false,
        }),
      }),
    )
  })

  it('shows a hidden promoted input on a mounted host when Show clears the last hidden name', () => {
    const graph = new LGraph()
    const subgraph = createTestSubgraph({
      rootGraph: graph,
      inputs: [{ name: 'steps', type: 'number' }],
    })
    const interior = new LGraphNode('Interior')
    const interiorInput = interior.addInput('steps', 'number')
    interiorInput.widget = { name: 'steps' }
    interior.addWidget('number', 'steps', 20, () => {})
    subgraph.add(interior)
    subgraph.inputNode.slots[0].connect(interiorInput, interior)
    const host = createTestSubgraphNode(subgraph, { id: 1 })
    graph.add(host)

    hideInput(host, 'steps')
    const hiddenProperties = host.serialize().properties
    showInput(host, 'steps')
    const shownProperties = host.serialize().properties
    expect(hiddenProperties?.hiddenInputs).toEqual(['steps'])
    expect(shownProperties?.hiddenInputs).toBeUndefined()

    const { doc, collector } = followedDoc(
      {
        nodes: [{ id: Number(host.id), type: host.type, widgets_values: [20] }],
        links: [],
      },
      CATALOG,
    )
    collector.take()
    const docNode = nodesMap(doc).get(String(host.id))
    assert.exists(docNode, 'host was not seeded')
    const applier = new LiveGraphApplier({ getGraph: () => graph })

    doc.transact(() => docNode.set('properties', hiddenProperties))
    applier.applyChanges(doc, collector.take(), CONTEXT)
    expect(isInputHidden(host, 'steps')).toBe(true)

    doc.transact(() => docNode.set('properties', shownProperties))
    applier.applyChanges(doc, collector.take(), CONTEXT)
    expect(isInputHidden(host, 'steps')).toBe(false)
  })

  it('applies Hide to an input whose cable the same frame removes', () => {
    const graph = new LGraph()
    const subgraph = createTestSubgraph({
      rootGraph: graph,
      inputs: [{ name: 'steps', type: 'number' }],
    })
    const interior = new LGraphNode('Interior')
    const interiorInput = interior.addInput('steps', 'number')
    interiorInput.widget = { name: 'steps' }
    interior.addWidget('number', 'steps', 20, () => {})
    subgraph.add(interior)
    subgraph.inputNode.slots[0].connect(interiorInput, interior)
    const host = createTestSubgraphNode(subgraph, { id: 1 })
    graph.add(host)
    const source = LiteGraph.createNode('TestSource')
    assert.exists(source)
    source.outputs[0].type = 'number'
    graph.add(source)
    source.connect(0, host, 0)
    expect(host.inputs[0].link).not.toBeNull()
    const linkId = host.inputs[0].link

    const { doc, collector } = followedDoc(
      {
        nodes: [
          { id: Number(host.id), type: host.type, widgets_values: [20] },
          sourceNode(Number(source.id)),
        ],
        links: [
          [Number(linkId), Number(source.id), 0, Number(host.id), 0, 'number'],
        ],
      },
      CATALOG,
    )
    collector.take()
    const docNode = nodesMap(doc).get(String(host.id))
    assert.exists(docNode, 'host was not seeded')

    doc.transact(() => {
      linksMap(doc).delete(String(linkId))
      docNode.set('properties', { hiddenInputs: ['steps'] })
    })
    const result = new LiveGraphApplier({ getGraph: () => graph }).applyChanges(
      doc,
      collector.take(),
      CONTEXT,
    )

    expect(result.failureCount).toBe(0)
    expect(host.inputs[0].link).toBeNull()
    expect(isInputHidden(host, 'steps')).toBe(true)
    expect(host.serialize().properties?.hiddenInputs).toEqual(['steps'])
  })

  describe('a stale document root node that a live subgraph interior now holds', () => {
    function convertedGraph() {
      const graph = new LGraph()
      const subgraph = createTestSubgraph({ rootGraph: graph, inputs: [] })
      graph.subgraphs.set(subgraph.id, subgraph)
      const interiorSource = LiteGraph.createNode('TestSource')
      const interiorSink = LiteGraph.createNode('TestSink')
      assert.exists(interiorSource)
      assert.exists(interiorSink)
      interiorSource.id = toNodeId(1)
      interiorSink.id = toNodeId(2)
      subgraph.add(interiorSource)
      subgraph.add(interiorSink)
      interiorSource.connect(0, interiorSink, 0)
      graph.add(createTestSubgraphNode(subgraph, { id: 501 }))
      const { doc, collector } = followedDoc(
        {
          nodes: [sourceNode(1), sinkNode(2)],
          links: [[1, 1, 0, 2, 0, 'IMAGE']],
        },
        CATALOG,
      )
      return { graph, subgraph, interiorSource, interiorSink, doc, collector }
    }

    it('leaves the interior nodes alone instead of adding root duplicates on a catch-up merge', () => {
      const { graph, subgraph, interiorSource, interiorSink, doc, collector } =
        convertedGraph()

      const result = new LiveGraphApplier({
        getGraph: () => graph,
      }).applyChanges(doc, collector.take(), {
        actor: 'agent-remote',
        opIds: [],
        liveAgentTurn: false,
        catchUp: true,
      })

      expect(graph._nodes.map((node) => node.type)).not.toContain('TestSource')
      expect(graph._nodes.map((node) => node.type)).not.toContain('TestSink')
      expect(graph._nodes).toHaveLength(1)
      expect(subgraph.getNodeById(toNodeId(1))).toBe(interiorSource)
      expect(subgraph.getNodeById(toNodeId(2))).toBe(interiorSink)
      expect(result).toEqual({
        createdNodeIds: [],
        failureCount: 0,
        failureKinds: {},
        settledInteriorLinks: new Map(),
      })
      expect(reportError).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ errorType: 'agent_graph_node_id_reminted' }),
      )
      expect(reportError).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Live subgraph interior holds document root node 1',
        }),
        expect.objectContaining({
          errorType: 'agent_graph_node_held_by_subgraph',
          level: 'warning',
          sentryMode: 'never',
          context: expect.objectContaining({
            nodeId: '1',
            nodeType: 'TestSource',
            existingOwnerKind: 'subgraph',
            existingOwnerGraphId: subgraph.id,
            catchUp: true,
          }),
        }),
      )
    })

    it('keeps the root create when the same frame removes its interior copy', () => {
      const { graph, subgraph, doc, collector } = convertedGraph()
      const result = new LiveGraphApplier({
        getGraph: () => graph,
      }).applyChanges(
        doc,
        {
          ...collector.take(),
          interiorDeletes: new Map([[subgraph.id, new Set(['1'])]]),
        },
        { actor: 'agent-remote', opIds: [], storedBeforeAck: true },
      )
      expect(result.failureCount).toBe(0)
      expect(graph.getNodeById(toNodeId(1))?.type).toBe('TestSource')
      expect(subgraph.getNodeById(toNodeId(1))).toBeFalsy()
    })

    it('leaves the interior nodes alone for a writerless frame before the subscribe ack', () => {
      const { graph, subgraph, interiorSource, doc, collector } =
        convertedGraph()

      const result = new LiveGraphApplier({
        getGraph: () => graph,
      }).applyChanges(doc, collector.take(), {
        actor: 'agent-remote',
        opIds: [],
        storedBeforeAck: true,
        catchUp: false,
      })

      expect(graph._nodes).toHaveLength(1)
      expect(subgraph.getNodeById(toNodeId(1))).toBe(interiorSource)
      expect(result).toEqual({
        createdNodeIds: [],
        failureCount: 0,
        failureKinds: {},
        settledInteriorLinks: new Map(),
      })
      expect(reportError).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ errorType: 'agent_graph_node_id_reminted' }),
      )
      expect(reportError).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          errorType: 'agent_graph_node_held_by_subgraph',
          context: expect.objectContaining({ nodeId: '1', catchUp: false }),
        }),
      )
    })

    it.for([
      {
        name: 'a live agent turn',
        context: { actor: 'agent:test:turn-1', opIds: [], liveAgentTurn: true },
        mode: 'merge',
      },
      {
        name: 'a writerless live update after the subscribe ack',
        context: { actor: 'agent-remote', opIds: [], catchUp: false },
        mode: 'merge',
      },
      {
        name: 'a frame another tab wrote',
        context: {
          actor: 'human:user-1:tab-2',
          opIds: [],
          liveAgentTurn: false,
          catchUp: false,
        },
        mode: 'merge',
      },
      {
        name: 'a revert of rejected ops',
        context: { actor: 'agent:revert', opIds: [] },
        mode: 'merge',
      },
      {
        name: 'frames collected while no graph could take them',
        context: { actor: 'agent-collected', opIds: [] },
        mode: 'merge',
      },
      {
        name: 'a lineage replacement',
        context: { actor: 'agent-remote', opIds: [], catchUp: true },
        mode: 'replace',
      },
    ] as const)('still adds the root node for $name', ({ context, mode }) => {
      const { graph, doc, collector } = convertedGraph()

      new LiveGraphApplier({ getGraph: () => graph }).applyChanges(
        doc,
        collector.take(),
        context,
        mode,
      )

      expect(graph._nodes.map((node) => node.type)).toContain('TestSource')
      expect(reportError).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          errorType: 'agent_graph_node_held_by_subgraph',
        }),
      )
    })
  })

  it('routes a promoted host widget once and treats deferred callback writes as local', async () => {
    const graph = new LGraph()
    const subgraph = createTestSubgraph({
      rootGraph: graph,
      inputs: [{ name: 'steps', type: 'number' }],
    })
    const interior = new LGraphNode('Interior')
    const interiorInput = interior.addInput('steps', 'number')
    interiorInput.widget = { name: 'steps' }
    interior.addWidget('number', 'steps', 20, () => {})
    subgraph.add(interior)
    subgraph.inputNode.slots[0].connect(interiorInput, interior)
    const host = createTestSubgraphNode(subgraph, { id: 1 })
    graph.add(host)
    const hostWidget = host.widgets[0]
    const originalCallback = hostWidget.callback
    const callbackReceivers: unknown[] = []
    const callback = vi.fn(function (this: unknown, value: WidgetValue) {
      callbackReceivers.push(this)
      originalCallback?.(value, undefined, host)
      hostWidget.value = 30
      queueMicrotask(() => {
        // Callback work that outlives the graph call is a separate local edit:
        // provenance is scoped to the synchronous remote graph operation.
        hostWidget.value = 36
      })
    })
    const onWidgetChanged = vi.fn()
    hostWidget.callback = callback
    host.onWidgetChanged = onWidgetChanged
    host.properties.steps = 99
    hostWidget.options.property = 'steps'

    const { doc, collector } = followedDoc(
      {
        nodes: [
          {
            id: Number(host.id),
            type: host.type,
            widgets_values: [20],
          },
        ],
        links: [],
      },
      CATALOG,
    )
    collector.take()
    const docNode = nodesMap(doc).get(String(host.id))
    assert.exists(docNode, 'host was not seeded')
    doc.transact(() => docNode.set('widgets', new Y.Map([['steps', 20]])))
    collector.take()
    doc.transact(() => {
      const widgets = docNode.get('widgets')
      if (!(widgets instanceof Y.Map)) throw new Error('named storage')
      widgets.set('steps', 35)
    })
    const intents: Pick<GraphIntentEvent, 'source' | 'type'>[] = []
    const detach = onGraphIntent(({ source, type }) => {
      intents.push({ source, type })
    })

    new LiveGraphApplier({ getGraph: () => graph }).applyChanges(
      doc,
      collector.take(),
      CONTEXT,
    )
    await Promise.resolve()
    detach()

    expect(hostWidget.value).toBe(36)
    expect(host.properties.steps).toBe(99)
    expect(callback).toHaveBeenCalledTimes(1)
    expect(callback).toHaveBeenCalledWith(35, undefined, host)
    expect(callbackReceivers).toEqual([hostWidget])
    expect(onWidgetChanged).toHaveBeenCalledWith('steps', 35, 20, hostWidget)
    expect(intents).toContainEqual({
      source: 'agent-remote',
      type: 'set_widget',
    })
    expect(intents).toContainEqual({ source: 'local', type: 'set_widget' })
  })

  it('restores a promoted callback when its value setter throws', () => {
    const graph = new LGraph()
    const subgraph = createTestSubgraph({
      rootGraph: graph,
      inputs: [{ name: 'steps', type: 'number' }],
    })
    const interior = new LGraphNode('Interior')
    const interiorInput = interior.addInput('steps', 'number')
    interiorInput.widget = { name: 'steps' }
    interior.addWidget('number', 'steps', 20, () => {})
    subgraph.add(interior)
    subgraph.inputNode.slots[0].connect(interiorInput, interior)
    const host = createTestSubgraphNode(subgraph, { id: 101 })
    graph.add(host)
    const widget = host.widgets[0]
    const callback = vi.fn()
    widget.callback = callback
    Object.defineProperty(widget, 'value', {
      configurable: true,
      get: () => 20,
      set: () => {
        throw new Error('extension setter exploded')
      },
    })

    const { doc, collector } = followedDoc(
      {
        nodes: [{ id: 101, type: host.type, widgets_values: [20] }],
        links: [],
      },
      CATALOG,
    )
    collector.take()
    const docNode = nodesMap(doc).get('101')
    assert.exists(docNode, 'host was not seeded')
    doc.transact(() => docNode.set('widgets', new Y.Map([['steps', 35]])))

    new LiveGraphApplier({ getGraph: () => graph }).applyChanges(
      doc,
      collector.take(),
      CONTEXT,
    )

    expect(widget.callback).toBe(callback)
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'extension setter exploded' }),
      expect.objectContaining({
        errorType: 'agent_graph_apply_failed',
        tags: expect.objectContaining({ outcome: 'degraded' }),
        context: { nodeId: '101', widget: 'steps' },
      }),
    )
  })

  it('isolates a throwing promoted-widget callback from later widgets in the frame', () => {
    const graph = new LGraph()
    const host = addTwoPromotedWidgets(graph)
    const first = host.widgets.find(({ name }) => name === 'first')
    const second = host.widgets.find(({ name }) => name === 'second')
    assert.exists(first, 'host widgets were not promoted')
    assert.exists(second, 'host widgets were not promoted')
    first.callback = () => {
      throw new Error('first callback exploded')
    }

    const { doc, collector } = followedDoc(
      {
        nodes: [{ id: 100, type: host.type, widgets_values: [1, 1] }],
        links: [],
      },
      CATALOG,
    )
    collector.take()
    const docNode = nodesMap(doc).get('100')
    assert.exists(docNode, 'host was not seeded')
    doc.transact(() =>
      docNode.set(
        'widgets',
        new Y.Map([
          ['first', 2],
          ['second', 3],
        ]),
      ),
    )

    new LiveGraphApplier({ getGraph: () => graph }).applyChanges(
      doc,
      collector.take(),
      CONTEXT,
    )

    expect(first.value).toBe(1)
    expect(second.value).toBe(3)
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'first callback exploded' }),
      expect.objectContaining({ errorType: 'agent_graph_apply_failed' }),
    )
  })

  it.for([
    {
      name: 'unwrapped connection',
      wrap: (_node: LGraphNode) => {},
    },
    {
      name: 'fixed-arity connect wrapper',
      wrap: (node: LGraphNode) => {
        const original = node.connect
        node.connect = (slot, target, input, reroute) =>
          original.call(node, slot, target, input, reroute)
      },
    },
    {
      name: 'fixed-arity connectSlots wrapper',
      wrap: (node: LGraphNode) => {
        const original = node.connectSlots
        node.connectSlots = (output, target, input, reroute) =>
          original.call(node, output, target, input, reroute)
      },
    },
  ])(
    'preserves an unrelated document link after local deletion with $name',
    async ({ wrap }) => {
      const { graph, doc, applyCollected, applyEdit } = setup({
        nodes: [sourceNode(1), sinkNode(2), sourceNode(3), sinkNode(4)],
        links: [],
      })
      applyCollected()
      const origin = graph.getNodeById(toNodeId(1))
      assert.exists(origin)
      wrap(origin)
      applyEdit(() => linksMap(doc).set('5', [5, 1, 0, 2, 0, 'IMAGE']))
      const materializedIds = [...graph.links.keys()]
      linksMap(doc).set('1', [1, 3, 0, 4, 0, 'IMAGE'])
      const minted: GraphOperation[] = []
      const minterDeps = {
        isEnabled: () => true,
        isDocBound: () => true,
        isBoundWorkflow: () => true,
        getGraph: () => graph,
        boundRootGraphId: () => toRootGraphId(graph.id),
        docInputNames: () => ['image'],
        docWidgetValue: () => undefined,
        docPromotedWidgets: () => null,
        mayWritePromotedHost: () => true,
        docHasSubgraphDefinition: () => true,
        onWidgetWriteRefused: () => {},
        enqueue: (operations: GraphOperation[]) => minted.push(...operations),
      }
      const minter = attachDocOpMinter(minterDeps)
      onTestFinished(() => minter.detach())

      graph.remove(origin)
      await new Promise<void>((resolve) => queueMicrotask(resolve))
      const result = applyOps(
        doc,
        mintWireOps(minted, { actor: 'human:test:tab', baseVersion: 1 }),
        CATALOG,
      )

      expect(result.outcomes.map(({ outcome }) => outcome)).toEqual(['applied'])
      expect(linksMap(doc).get('1')).toEqual([1, 3, 0, 4, 0, 'IMAGE'])
      expect(nodesMap(doc).has('1')).toBe(false)
      expect(linksMap(doc).has('5')).toBe(false)
      expect(materializedIds.filter((id) => id !== toLinkId(5))).toEqual([])
    },
  )

  it('repairs a matching connection whose live id differs from its document id', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [sourceNode(1), sinkNode(2)],
      links: [],
    })
    applyCollected()
    const origin = graph.getNodeById(toNodeId(1))
    const target = graph.getNodeById(toNodeId(2))
    assert.exists(origin)
    assert.exists(target)
    expect(origin.connect(0, target, 0)?.id).toBe(toLinkId(1))

    applyEdit(() => linksMap(doc).set('5', [5, 1, 0, 2, 0, 'IMAGE']))

    expect([...graph.links.keys()]).toEqual([toLinkId(5)])
    expect(target.getInputLink(0)?.id).toBe(toLinkId(5))
  })

  it('reports a link id collision with a subgraph once without replacing its link', () => {
    const { graph, applyCollected, applyEdit, doc } = setup({
      nodes: [sourceNode(1), sinkNode(2)],
      links: [[1, 1, 0, 2, 0, 'IMAGE']],
    })
    const subgraph = createTestSubgraph({ rootGraph: graph })
    graph.subgraphs.set(subgraph.id, subgraph)
    const interiorSource = new TestSource()
    interiorSource.id = toNodeId(101)
    const interiorSink = new TestSink()
    interiorSink.id = toNodeId(102)
    subgraph.add(interiorSource)
    subgraph.add(interiorSink)
    const existing = interiorSource.connect(0, interiorSink, 0)
    expect(existing?.id).toBe(toLinkId(1))

    applyCollected()
    applyEdit(() => linksMap(doc).set('1', [1, 1, 0, 2, 0, 'IMAGE']))

    expect(subgraph.links.get(toLinkId(1))).toBe(existing)
    expect(graph.getNodeById(toNodeId(2))?.getInputLink(0)).toBeNull()
    expect(graph.links.size).toBe(0)
    expect(linksMap(doc).get('1')).toEqual([1, 1, 0, 2, 0, 'IMAGE'])
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'agent_graph_link_refused',
        context: { linkId: toLinkId(1) },
      }),
    )
  })

  describe('a link from the second of two same-named outputs', () => {
    const twinNode = {
      id: 1,
      type: 'TestTwinOutputs',
      pos: [0, 0],
      size: [210, 100],
      outputs: [
        { name: 'IMAGE', type: 'IMAGE', links: [7] },
        { name: 'IMAGE', type: 'IMAGE', links: [] },
      ],
    }

    it.for([
      { originSlot: 0, empty: 1 },
      { originSlot: 1, empty: 0 },
    ])(
      'connects from output $originSlot, not the first match by name',
      ({ originSlot, empty }) => {
        const { graph, applyCollected } = setup({
          nodes: [twinNode, sinkNode(2)],
          links: [[7, 1, originSlot, 2, 0, 'IMAGE']],
        })
        applyCollected()
        const origin = graph.getNodeById(toNodeId(1))
        assert.exists(origin)
        expect(origin.outputs[originSlot].links).toEqual([toLinkId(7)])
        expect(origin.outputs[empty].links ?? []).toEqual([])
      },
    )
  })

  describe('a document link whose id a subgraph link already holds', () => {
    const FOUR_NODES = [sourceNode(1), sinkNode(2), sourceNode(3), sinkNode(4)]

    function setupOccupiedLinkOne() {
      const followed = setup({ nodes: FOUR_NODES, links: [] })
      const { graph, applyCollected } = followed
      const subgraph = createTestSubgraph({ rootGraph: graph })
      graph.subgraphs.set(subgraph.id, subgraph)
      const interiorSource = new TestSource()
      interiorSource.id = toNodeId(101)
      const interiorSink = new TestSink()
      interiorSink.id = toNodeId(102)
      subgraph.add(interiorSource)
      subgraph.add(interiorSink)
      const interiorLink = interiorSource.connect(0, interiorSink, 0)
      assert.exists(interiorLink)
      expect(interiorLink.id).toBe(toLinkId(1))
      applyCollected()

      const liveInput = (id: number) =>
        graph.getNodeById(toNodeId(id))?.getInputLink(0)
      const expectInteriorLinkKept = () =>
        expect(subgraph.links.get(toLinkId(1))).toBe(interiorLink)
      return { ...followed, liveInput, expectInteriorLinkKept }
    }

    it('removes only the deleted node links from a shared document holding an unseen one', async () => {
      const { graph, doc, applyEdit, expectInteriorLinkKept } =
        setupOccupiedLinkOne()
      const host = new Y.Doc()
      onTestFinished(() => host.destroy())
      applyEdit(() => linksMap(doc).set('1', [1, 1, 0, 2, 0, 'IMAGE']))
      Y.applyUpdate(host, Y.encodeStateAsUpdate(doc))
      linksMap(host).set('2', [2, 3, 0, 4, 0, 'IMAGE'])

      const minted: GraphOperation[] = []
      const minter = attachDocOpMinter({
        isEnabled: () => true,
        isDocBound: () => true,
        isBoundWorkflow: () => true,
        getGraph: () => graph,
        boundRootGraphId: () => toRootGraphId(graph.id),
        docInputNames: () => ['image'],
        docWidgetValue: () => undefined,
        docPromotedWidgets: () => null,
        mayWritePromotedHost: () => true,
        docHasSubgraphDefinition: () => true,
        onWidgetWriteRefused: () => {},
        enqueue: (operations: GraphOperation[]) => minted.push(...operations),
      })
      onTestFinished(() => minter.detach())
      const target = graph.getNodeById(toNodeId(2))
      assert.exists(target)

      graph.remove(target)
      await new Promise<void>((resolve) => queueMicrotask(resolve))
      const result = applyOps(
        host,
        mintWireOps(minted, { actor: 'human:test:tab', baseVersion: 1 }),
        CATALOG,
      )

      expect(minted).toEqual([
        { op: 'delete_node', node_id: '2', removed_links: [] },
      ])
      expect(result.outcomes.map(({ outcome }) => outcome)).toEqual(['applied'])
      expect(linksMap(host).has('1')).toBe(false)
      expect(linksMap(host).get('2')).toEqual([2, 3, 0, 4, 0, 'IMAGE'])
      expectInteriorLinkKept()
    })

    it('leaves nothing attached for a later link to remove after the refused link is deleted', () => {
      const { graph, doc, applyEdit, liveInput, expectInteriorLinkKept } =
        setupOccupiedLinkOne()
      applyEdit(() => linksMap(doc).set('1', [1, 1, 0, 2, 0, 'IMAGE']))
      expect(graph.links.size).toBe(0)

      applyEdit(() => linksMap(doc).delete('1'))
      applyEdit(() => linksMap(doc).set('2', [2, 3, 0, 4, 0, 'IMAGE']))

      expect([...graph.links.keys()]).toEqual([toLinkId(2)])
      expect(liveInput(2)).toBeNull()
      expect(liveInput(4)?.id).toBe(toLinkId(2))
      expectInteriorLinkKept()
    })

    it('applies or reports every link of one frame without writing the document', () => {
      const {
        graph,
        doc,
        collector,
        applier,
        liveInput,
        expectInteriorLinkKept,
      } = setupOccupiedLinkOne()
      doc.transact(() => {
        linksMap(doc).set('1', [1, 1, 0, 2, 0, 'IMAGE'])
        linksMap(doc).set('2', [2, 3, 0, 4, 0, 'IMAGE'])
      })
      const before = Y.encodeStateAsUpdate(doc)

      applier.applyChanges(doc, collector.take(), CONTEXT)

      expect(Y.encodeStateAsUpdate(doc)).toEqual(before)
      expect([...graph.links.keys()]).toEqual([toLinkId(2)])
      expect(liveInput(2)).toBeNull()
      expect(liveInput(4)?.id).toBe(toLinkId(2))
      expectInteriorLinkKept()
      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_graph_link_refused',
          context: { linkId: toLinkId(1) },
        }),
      )
    })
  })

  it('leaves an input alone while a local link edit on it waits to be sent', () => {
    let waiting = true
    const held: HeldLinkInput[] = []
    const { graph, doc, applyCollected, applyEdit } = setup(
      {
        nodes: [sourceNode(1), sinkNode(2), sourceNode(3)],
        links: [],
      },
      {
        holdsLocalLink: (input) => {
          held.push(input)
          return waiting && input.nodeId === '2' && input.inputName === 'image'
        },
      },
    )
    applyCollected()
    const target = graph.getNodeById(toNodeId(2))
    const local = graph.getNodeById(toNodeId(3))?.connect(0, target, 0)
    assert.exists(local, 'local link was not created')

    applyEdit(() => {
      linksMap(doc).set('7', [7, 1, 0, 2, 0, 'IMAGE'])
    })
    expect(target?.inputs[0]?.link).toBe(local.id)
    expect(graph.links.has(toLinkId(7))).toBe(false)
    expect(held.at(-1)).toEqual({
      graphId: graph.id,
      nodeId: '2',
      inputName: 'image',
      inputSlot: 0,
      linkId: 7,
    })
    expect(reportError).not.toHaveBeenCalled()

    waiting = false
    applyEdit(() => {
      linksMap(doc).set('8', [8, 1, 0, 2, 0, 'IMAGE'])
    })
    expect(target?.inputs[0]?.link).toBe(toLinkId(8))
  })

  it('mints a later local link above a document link it held back', () => {
    const { graph, doc, applyCollected, applyEdit } = setup(
      {
        nodes: [sourceNode(1), sinkNode(2), sourceNode(3), sinkNode(4)],
        links: [],
      },
      { holdsLocalLink: ({ nodeId }) => nodeId === '2' },
    )
    applyCollected()
    applyEdit(() => {
      linksMap(doc).set('70', [70, 1, 0, 2, 0, 'IMAGE'])
    })
    expect(graph.links.has(toLinkId(70))).toBe(false)

    const local = graph
      .getNodeById(toNodeId(3))
      ?.connect(0, graph.getNodeById(toNodeId(4)), 0)
    expect(local?.id).toBeGreaterThan(70)
  })

  it('holds a document link by the live input name when the document lists no inputs', () => {
    const { graph, doc, applyCollected, applyEdit } = setup(
      {
        nodes: [sourceNode(1), sinkNode(2), sourceNode(3)],
        links: [],
      },
      {
        holdsLocalLink: ({ nodeId, inputName }) =>
          nodeId === '2' && inputName === 'image',
      },
    )
    applyCollected()
    const target = graph.getNodeById(toNodeId(2))
    const local = graph.getNodeById(toNodeId(3))?.connect(0, target, 0)
    assert.exists(local, 'local link was not created')

    applyEdit(() => {
      nodesMap(doc).get('2')?.delete('inputs')
      linksMap(doc).set('7', [7, 1, 0, 2, 0, 'IMAGE'])
    })
    expect(target?.inputs[0]?.link).toBe(local.id)
    expect(graph.links.has(toLinkId(7))).toBe(false)
  })

  it('keeps a waiting local link when a reset replaces the graph', () => {
    const { graph, doc, collector, applier, applyCollected } = setup(
      {
        nodes: [sourceNode(1), sinkNode(2), sourceNode(3)],
        links: [],
      },
      { holdsLocalLink: ({ nodeId }) => nodeId === '2' },
    )
    applyCollected()
    const target = graph.getNodeById(toNodeId(2))
    const local = graph.getNodeById(toNodeId(3))?.connect(0, target, 0)
    assert.exists(local, 'local link was not created')

    doc.transact(() => {
      linksMap(doc).set('7', [7, 1, 0, 2, 0, 'IMAGE'])
    })
    applier.applyChanges(doc, collector.take(), CONTEXT, 'replace')
    expect(target?.inputs[0]?.link).toBe(local.id)
    expect(graph.links.has(toLinkId(7))).toBe(false)
  })

  it('mints a later local link above every document link id', () => {
    const { graph, applyCollected } = setup({
      nodes: [sourceNode(1), sinkNode(2), sourceNode(3), sinkNode(4)],
      links: [[40, 1, 0, 2, 0, 'IMAGE']],
    })
    applyCollected()

    const origin = graph.getNodeById(toNodeId(3))
    const target = graph.getNodeById(toNodeId(4))
    assert.exists(origin, 'nodes 3 and 4 were not created')
    assert.exists(target, 'nodes 3 and 4 were not created')

    expect(origin.connect(0, target, 0)?.id).toBeGreaterThan(40)
  })

  it('connects a link from an output whose document name predates the definition, by position', () => {
    const { graph, applyCollected } = setup({
      nodes: [
        {
          ...sourceNode(1, { type: 'TestDefinedSource' }),
          outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [] }],
          widgets_values: [],
        },
        sinkNode(2),
      ],
      links: [[7, 1, 0, 2, 0, 'IMAGE']],
    })

    applyCollected()

    expect(graph.getNodeById(toNodeId(1))?.outputs[0]?.name).toBe('image')
    expect(graph.links.get(toLinkId(7))).toMatchObject({
      origin_id: toNodeId(1),
      origin_slot: 0,
      target_id: toNodeId(2),
    })
    expect(reportError).not.toHaveBeenCalled()
  })

  it('connects a dangling link when its endpoint arrives in a later frame', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [sourceNode(1), sinkNode(2)],
      links: [],
    })
    applyCollected()

    applyEdit(() => {
      linksMap(doc).set('7', [7, 3, 0, 2, 0, 'IMAGE'])
    })
    expect(graph.links.has(toLinkId(7))).toBe(false)

    applyEdit(() => {
      nodesMap(doc).set('3', new Y.Map<unknown>(Object.entries(sourceNode(3))))
    })

    expect(graph.links.get(toLinkId(7))).toMatchObject({
      origin_id: toNodeId(3),
      target_id: toNodeId(2),
    })
  })

  it('removes a live link whose document entry now names a slot the node lacks', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [sourceNode(1), sinkNode(2)],
      links: [[7, 1, 0, 2, 0, 'IMAGE']],
    })
    applyCollected()
    expect(graph.links.has(toLinkId(7))).toBe(true)

    applyEdit(() => {
      nodesMap(doc)
        .get('2')
        ?.set('inputs', [{ name: 'bogus', type: 'IMAGE', link: 7 }])
      linksMap(doc).set('7', [7, 1, 0, 2, 0, 'IMAGE'])
    })

    expect(graph.links.has(toLinkId(7))).toBe(false)
    expect(reportError).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ errorType: 'agent_graph_link_unresolved' }),
    )
  })

  it('reports a document node whose slots are not arrays instead of creating it', () => {
    const { graph, doc, applyCollected, applyEdit } = setup({
      nodes: [sourceNode(1)],
      links: [],
    })
    applyCollected()

    applyEdit(() => {
      nodesMap(doc).set(
        '2',
        new Y.Map<unknown>(
          Object.entries({
            ...sinkNode(2),
            inputs: { name: 'image', type: 'IMAGE' },
          }),
        ),
      )
    })

    expect(graph.getNodeById(toNodeId(2))).toBeNull()
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          'Document node 2 (TestSink) is malformed',
        ),
      }),
      expect.objectContaining({ errorType: 'agent_graph_node_malformed' }),
    )
  })

  it('parks a far offscreen batch beside existing content and leaves updated nodes where they are', () => {
    const viewport = { x: 0, y: 0, width: 1000, height: 1000 }
    const { graph, doc, applyCollected, applyEdit } = setup(
      { nodes: [sourceNode(1)], links: [] },
      { viewportBounds: () => viewport },
    )
    applyCollected()
    const existing = graph.getNodeById(toNodeId(1))
    assert.exists(existing, 'node 1 was not created')
    const positionOf = (id: number) => [
      ...(graph.getNodeById(toNodeId(id))?.pos ?? []),
    ]

    applyEdit(() => {
      nodesMap(doc).get('1')?.set('title', 'renamed')
      nodesMap(doc).set(
        '2',
        new Y.Map<unknown>(
          Object.entries(sourceNode(2, { pos: [9000, 9000] })),
        ),
      )
      nodesMap(doc).set(
        '3',
        new Y.Map<unknown>(Object.entries(sinkNode(3, [9400, 9000]))),
      )
    })

    expect(existing.title).toBe('renamed')
    expect(positionOf(1)).toEqual([0, 0])
    expect(positionOf(2)).toEqual([290, 0])
    expect(positionOf(3)).toEqual([690, 0])
  })

  it('moves a created batch off the nodes it lands on only for a live agent turn', () => {
    const { graph, doc, collector, applier, applyCollected } = setup({
      nodes: [sourceNode(1)],
      links: [],
    })
    applyCollected()
    const addOnTopOfNode1 = (id: number, context: RemoteApplyContext) => {
      doc.transact(() =>
        nodesMap(doc).set(
          String(id),
          new Y.Map<unknown>(Object.entries(sinkNode(id, [50, 20]))),
        ),
      )
      applier.applyChanges(doc, collector.take(), context)
    }
    const positionOf = (id: number) => [
      ...(graph.getNodeById(toNodeId(id))?.pos ?? []),
    ]

    addOnTopOfNode1(2, CONTEXT)
    addOnTopOfNode1(3, { ...CONTEXT, liveAgentTurn: true })

    expect(positionOf(2)).toEqual([50, 20])
    expect(positionOf(3)).toEqual([50, 230])
  })

  it.for<{
    name: string
    link: boolean
    groups: { id: number; title: string; bounding: number[] }[]
    expected: number[][]
  }>([
    {
      name: 'node by node when a link ties it to the graph',
      link: true,
      groups: [],
      expected: [
        [-400, 200],
        [350, 210],
        [1000, 550],
      ],
    },
    {
      name: 'as one block when nothing links it to the graph',
      link: false,
      groups: [],
      expected: [
        [-400, 210],
        [350, 220],
        [1000, 560],
      ],
    },
    {
      name: 'as one block when it brings a group, even with a link',
      link: true,
      groups: [{ id: 1, title: 'New', bounding: [-420, 20, 300, 200] }],
      expected: [
        [-400, 210],
        [350, 220],
        [1000, 560],
      ],
    },
  ])(
    'clears a live-turn batch that lands on a node $name',
    ({ link, groups, expected }) => {
      const { graph, doc, collector, applier, applyCollected } = setup({
        nodes: [sourceNode(1), sourceNode(9, { pos: [300, 0] })],
        links: [],
      })
      applyCollected()

      doc.transact(() => {
        nodesMap(doc).set(
          '2',
          new Y.Map<unknown>(Object.entries(sinkNode(2, [-400, 50]))),
        )
        nodesMap(doc).set(
          '3',
          new Y.Map<unknown>(Object.entries(sinkNode(3, [350, 60]))),
        )
        nodesMap(doc).set(
          '4',
          new Y.Map<unknown>(Object.entries(sinkNode(4, [1000, 400]))),
        )
        if (link) linksMap(doc).set('5', [5, 1, 0, 3, 0, 'IMAGE'])
        doc.getMap('meta').set('groups', groups)
      })
      applier.applyChanges(doc, collector.take(), {
        ...CONTEXT,
        liveAgentTurn: true,
      })

      expect(
        [2, 3, 4].map((id) => [
          ...(graph.getNodeById(toNodeId(id))?.pos ?? []),
        ]),
      ).toEqual(expected)
    },
  )

  it('keeps the relative layout of an unconnected live-turn template whose nodes do not overlap each other', () => {
    const { graph, doc, collector, applier, applyCollected } = setup({
      nodes: [sourceNode(1)],
      links: [],
    })
    applyCollected()
    const planned: Record<number, [number, number]> = {
      2: [50, 20],
      3: [300, 20],
      4: [50, 180],
    }

    doc.transact(() => {
      for (const [id, pos] of Object.entries(planned))
        nodesMap(doc).set(
          id,
          new Y.Map<unknown>(Object.entries(sinkNode(Number(id), pos))),
        )
    })
    applier.applyChanges(doc, collector.take(), {
      ...CONTEXT,
      liveAgentTurn: true,
    })

    const positionOf = (id: number) => [
      ...(graph.getNodeById(toNodeId(id))?.pos ?? []),
    ]
    expect(positionOf(1)).toEqual([0, 0])
    const [originX, originY] = positionOf(2)
    expect([originX, originY]).not.toEqual(planned[2])
    expect(
      [3, 4].map((id) => {
        const [x, y] = positionOf(id)
        return [x - originX, y - originY]
      }),
    ).toEqual([
      [planned[3][0] - planned[2][0], planned[3][1] - planned[2][1]],
      [planned[4][0] - planned[2][0], planned[4][1] - planned[2][1]],
    ])
  })

  it('separates overlapping nodes of an unconnected live-turn batch on an empty tab', () => {
    const { graph, doc, collector, applier, applyCollected } = setup({
      nodes: [],
      links: [],
    })
    applyCollected()

    doc.transact(() => {
      nodesMap(doc).set(
        '1',
        new Y.Map<unknown>(Object.entries(sourceNode(1, { pos: [0, 0] }))),
      )
      nodesMap(doc).set(
        '2',
        new Y.Map<unknown>(Object.entries(sinkNode(2, [0, 60]))),
      )
      linksMap(doc).set('3', [3, 1, 0, 2, 0, 'IMAGE'])
    })
    applier.applyChanges(doc, collector.take(), {
      ...CONTEXT,
      liveAgentTurn: true,
    })

    const node = (id: number) => {
      const found = graph.getNodeById(toNodeId(id))
      if (!found) throw new Error(`node ${id} was not created`)
      return found
    }
    expect([...node(1).pos]).toEqual([0, 0])
    const [ax, ay] = node(1).pos
    const [aw, ah] = node(1).size
    const [bx, by] = node(2).pos
    const [bw, bh] = node(2).size
    expect(ax < bx + bw && bx < ax + aw && ay < by + bh && by < ay + ah).toBe(
      false,
    )
  })

  it('separates live-turn nodes outside a new group and leaves the framed ones as planned', () => {
    const { graph, doc, collector, applier, applyCollected } = setup({
      nodes: [sourceNode(1)],
      links: [],
    })
    applyCollected()
    const planned: Record<number, [number, number]> = {
      2: [450, 40],
      3: [450, 80],
      4: [1200, 40],
      5: [1200, 80],
    }

    doc.transact(() => {
      for (const [id, pos] of Object.entries(planned))
        nodesMap(doc).set(
          id,
          new Y.Map<unknown>(Object.entries(sinkNode(Number(id), pos))),
        )
      doc
        .getMap('meta')
        .set('groups', [
          { id: 1, title: 'New', bounding: [400, -50, 400, 400] },
        ])
    })
    applier.applyChanges(doc, collector.take(), {
      ...CONTEXT,
      liveAgentTurn: true,
    })

    const node = (id: number) => {
      const found = graph.getNodeById(toNodeId(id))
      if (!found) throw new Error(`node ${id} was not created`)
      return found
    }
    expect([2, 3, 4].map((id) => [...node(id).pos])).toEqual([
      planned[2],
      planned[3],
      planned[4],
    ])
    const [ax, ay] = node(4).pos
    const [aw, ah] = node(4).size
    const [bx, by] = node(5).pos
    const [bw, bh] = node(5).size
    expect(ax < bx + bw && bx < ax + aw && ay < by + bh && by < ay + ah).toBe(
      false,
    )
  })

  it('keeps the planned layout of a live batch above the total-node separation cap', () => {
    const { graph, doc, collector, applier, applyCollected } = setup({
      nodes: [],
      links: [],
    })
    applyCollected()
    const framed = Array.from(
      { length: MAX_SEPARATED_BATCH - 1 },
      framedSinkNode,
    )
    const unframed = [
      sinkNode(MAX_SEPARATED_BATCH, [1200, 40]),
      sinkNode(MAX_SEPARATED_BATCH + 1, [1200, 80]),
    ]

    doc.transact(() => {
      framed
        .concat(unframed)
        .forEach((node) =>
          nodesMap(doc).set(
            String(node.id),
            new Y.Map<unknown>(Object.entries(node)),
          ),
        )
      doc
        .getMap('meta')
        .set('groups', [{ id: 1, title: 'New', bounding: [0, -50, 600, 600] }])
    })
    applier.applyChanges(doc, collector.take(), {
      ...CONTEXT,
      liveAgentTurn: true,
    })

    expect(
      unframed.map(({ id }) => [
        ...(graph.getNodeById(toNodeId(id))?.pos ?? []),
      ]),
    ).toEqual([
      [1200, 40],
      [1200, 80],
    ])
  })

  it('scopes every write to the remote actor', () => {
    const actors: string[] = []
    const { doc, collector, applier, applyCollected } = setup(
      { nodes: [sourceNode(1)], links: [] },
      {
        withRemoteActor: (actor, fn) => {
          actors.push(actor)
          return fn()
        },
      },
    )

    applyCollected({ actor: 'agent:remote', opIds: [] })
    applier.applyChanges(
      doc,
      collector.take(),
      { actor: 'agent:reset', opIds: [] },
      'replace',
    )

    expect(actors).toEqual(['agent:remote', 'agent:reset'])
  })

  it('replaces the graph with a new lineage: shared nodes stay the same instance, the rest leaves, nothing is re-parked', () => {
    const viewport = { x: 0, y: 0, width: 1000, height: 1000 }
    const { graph, applier, applyCollected } = setup(
      {
        nodes: [
          sourceNode(1, {
            outputs: [{ name: 'image', type: 'IMAGE', links: [7] }],
          }),
          {
            ...sinkNode(2),
            inputs: [{ name: 'image', type: 'IMAGE', link: 7 }],
          },
          sourceNode(9, { pos: [0, 300] }),
        ],
        links: [[7, 1, 0, 2, 0, 'IMAGE']],
      },
      { viewportBounds: () => viewport },
    )
    applyCollected()
    const shared = graph.getNodeById(toNodeId(1))
    const lineage = followedDoc(
      {
        nodes: [
          sourceNode(1, {
            title: 'kept by id',
            outputs: [{ name: 'image', type: 'IMAGE', links: [8] }],
          }),
          {
            ...sinkNode(3, [9000, 9000]),
            inputs: [{ name: 'image', type: 'IMAGE', link: 8 }],
          },
        ],
        links: [[8, 1, 0, 3, 0, 'IMAGE']],
      },
      CATALOG,
    )

    const result = applier.applyChanges(
      lineage.doc,
      lineage.collector.take(),
      CONTEXT,
      'replace',
    )

    expect(result.createdNodeIds).toEqual([toNodeId(3)])
    expect(graph._nodes.map((node) => node.id).sort()).toEqual([
      toNodeId(1),
      toNodeId(3),
    ])
    expect(graph.getNodeById(toNodeId(1))).toBe(shared)
    expect(shared?.title).toBe('kept by id')
    expect([...(graph.getNodeById(toNodeId(3))?.pos ?? [])]).toEqual([
      9000, 9000,
    ])
    expect([...graph.links.keys()]).toEqual([toLinkId(8)])
  })
})

type OpBody = DistributiveOmit<Op, keyof OpEnvelope>
type OpEnvelope = Pick<Op, 'op_id' | 'actor' | 'base_version' | 'stamp'>
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never

function envelope(body: OpBody): Op {
  const stamp: OpEnvelope = {
    op_id: 'bracket-op'.padEnd(32, '0'),
    actor: 'agent:test',
    base_version: 1,
    stamp: [1, 'agent:test'],
  }
  return { ...stamp, ...body }
}

describe('LiveGraphApplier widget writes through BaseWidget.setValue', () => {
  function rangedSetup(deps: Omit<LiveGraphApplierDeps, 'getGraph'> = {}) {
    const fixture = setup(
      {
        nodes: [
          {
            id: 1,
            type: 'TestRangedWidgets',
            pos: [0, 0],
            size: [210, 100],
            widgets_values: [5, 'euler'],
          },
        ],
        links: [],
      },
      deps,
    )
    fixture.applyCollected()
    const node = fixture.graph.getNodeById(toNodeId(1))
    assert.exists(node)
    const enqueue = vi.fn<(ops: GraphOperation[]) => void>()
    const minter = attachDocOpMinter({
      isEnabled: () => true,
      isDocBound: () => true,
      isBoundWorkflow: () => true,
      getGraph: () => fixture.graph,
      boundRootGraphId: () => toRootGraphId(fixture.graph.id),
      docInputNames: () => [],
      docWidgetValue: (nodeId, widgetName) => {
        const widgets = nodesMap(fixture.doc)
          .get(String(nodeId))
          ?.get('widgets')
        return widgets instanceof Y.Map ? widgets.get(widgetName) : undefined
      },
      docPromotedWidgets: () => null,
      mayWritePromotedHost: () => true,
      docHasSubgraphDefinition: () => true,
      onWidgetWriteRefused: () => {},
      enqueue,
    })
    onTestFinished(() => minter.detach())
    const writeDocWidget = (name: string, value: WidgetValue) =>
      fixture.applyEdit(() => {
        const widgets = nodesMap(fixture.doc).get('1')?.get('widgets')
        assert.instanceOf(widgets, Y.Map)
        widgets.set(name, value)
      })
    return { ...fixture, node, enqueue, writeDocWidget }
  }

  it.for([
    {
      name: 'applies a value inside the range',
      widget: 'cfg',
      docValue: 8,
      live: [8, 'euler'],
    },
    {
      name: 'clamps a number above its max',
      widget: 'cfg',
      docValue: 99,
      live: [10, 'euler'],
    },
    {
      name: 'clamps a number below its min',
      widget: 'cfg',
      docValue: -3,
      live: [0, 'euler'],
    },
    {
      name: 'coerces a numeric string',
      widget: 'cfg',
      docValue: '7',
      live: [7, 'euler'],
    },
    {
      name: 'refuses a non-numeric string',
      widget: 'cfg',
      docValue: 'invalid',
      live: [5, 'euler'],
    },
    {
      name: 'keeps a number finer than its display precision',
      widget: 'cfg',
      docValue: 1.23456,
      live: [1.23456, 'euler'],
    },
    {
      name: 'keeps a combo value outside its listed values',
      widget: 'sampler',
      docValue: 'heun',
      live: [5, 'heun'],
    },
  ] as const)(
    '$name without minting a document write',
    async ({ widget, docValue, live }) => {
      const { node, enqueue, writeDocWidget } = rangedSetup()

      writeDocWidget(widget, docValue)
      await Promise.resolve()

      expect(node.serialize().widgets_values).toEqual(live)
      expect(enqueue).not.toHaveBeenCalled()
    },
  )

  it('reaches the widget callback, onWidgetChanged and the mirrored property with the accepted value', () => {
    const canvas = fromPartial<LGraphCanvas>({
      graph_mouse: [3, 4],
      emitBeforeChange: () => {},
      emitAfterChange: () => {},
      setDirty: () => {},
    })
    const { node, writeDocWidget } = rangedSetup({ getCanvas: () => canvas })
    const widget = node.widgets?.find(({ name }) => name === 'cfg')
    assert.exists(widget)
    const callback = vi.fn()
    const onWidgetChanged = vi.fn()
    widget.callback = callback
    widget.options.property = 'cfg'
    node.properties.cfg = 5
    node.onWidgetChanged = onWidgetChanged

    writeDocWidget('cfg', '7')

    expect(callback).toHaveBeenCalledExactlyOnceWith(
      7,
      canvas,
      node,
      [3, 4],
      undefined,
    )
    expect(onWidgetChanged).toHaveBeenCalledExactlyOnceWith('cfg', 7, 5, widget)
    expect(node.properties.cfg).toBe(7)
  })

  it('skips the widget callback when a numeric string equals the live value', () => {
    const { node, writeDocWidget } = rangedSetup()
    const widget = node.widgets?.find(({ name }) => name === 'cfg')
    assert.exists(widget)
    const callback = vi.fn()
    widget.callback = callback

    writeDocWidget('cfg', '5')

    expect(callback).not.toHaveBeenCalled()
  })

  it('mints a document write for the same edit made outside the applier', async () => {
    const { node, enqueue } = rangedSetup()
    const widget = node.widgets?.find(({ name }) => name === 'cfg')
    assert.exists(widget)

    widget.value = 8
    await Promise.resolve()

    expect(enqueue).toHaveBeenCalled()
  })
})

/**
 * A canvas that only records the undo bracket: `emitBeforeChange` /
 * `emitAfterChange` are what the change tracker listens for; the rest are the
 * calls a frame's node and link writes make on the way through.
 */
function recordingCanvas() {
  const events: Array<'before' | 'after'> = []
  const canvas = fromPartial<LGraphCanvas>({
    emitBeforeChange: () => events.push('before'),
    emitAfterChange: () => events.push('after'),
    setDirty: () => {},
    clear: () => {},
    deselect: () => {},
    checkPanels: () => {},
    selected_nodes: {},
  })
  return { canvas, events }
}

describe('LiveGraphApplier change bracket', () => {
  const seed: WorkflowJSON = {
    nodes: [
      sourceNode(1, {
        outputs: [{ name: 'image', type: 'IMAGE', links: [7] }],
      }),
      {
        ...sinkNode(2),
        inputs: [{ name: 'image', type: 'IMAGE', link: 7 }],
      },
      sourceNode(3),
    ],
    links: [[7, 1, 0, 2, 0, 'IMAGE']],
  }

  it.for<{ name: string; op: Op }>([
    {
      name: 'add_node',
      op: envelope({
        op: 'add_node',
        node_id: 9,
        class_type: 'TestSink',
        pos: [0, 300],
        node: sinkNode(9),
      }),
    },
    {
      name: 'delete_node',
      op: envelope({
        op: 'delete_node',
        node_id: 1,
        removed_links: [7],
      }),
    },
    {
      name: 'connect',
      op: envelope({
        op: 'connect',
        link_id: 8,
        from_node: 3,
        from_slot: 0,
        to_node: 2,
        to_slot: 0,
        link_type: 'IMAGE',
      }),
    },
    {
      name: 'disconnect',
      op: envelope({
        op: 'disconnect',
        link_id: 7,
        to_node: 2,
        to_slot: 0,
      }),
    },
    {
      name: 'set_widget',
      op: envelope({
        op: 'set_widget',
        node_id: 1,
        widget: 'steps',
        value: 35,
      }),
    },
    {
      name: 'set_node_field',
      op: envelope({
        op: 'set_node_field',
        node_id: 1,
        field: 'title',
        value: 'Renamed',
      }),
    },
    {
      name: 'clear',
      op: envelope({ op: 'clear', removed_nodes: [1, 2, 3] }),
    },
  ])(
    'applies a $name frame inside exactly one before/after bracket that changes the graph',
    ({ op }) => {
      const { canvas, events } = recordingCanvas()
      const { graph, doc, applier, collector, applyCollected } = setup(seed, {
        getCanvas: () => canvas,
      })
      applyCollected()
      events.length = 0
      const before = graph.serialize()

      expect(applyOps(doc, [op], CATALOG).outcomes).toEqual([
        { op_id: op.op_id, outcome: 'applied' },
      ])
      applier.applyChanges(doc, collector.take(), CONTEXT)

      expect(events).toEqual(['before', 'after'])
      expect(graph.serialize()).not.toEqual(before)
    },
  )

  it('drops the groups a replacement document no longer holds', () => {
    const { graph, applier, applyCollected } = setup({
      nodes: [],
      links: [],
      groups: [
        { id: 5, title: 'Dropped', bounding: [0, 0, 100, 100] },
        { id: 6, title: 'Kept', bounding: [200, 0, 100, 100] },
      ],
    })
    applyCollected()
    const replacement = followedDoc(
      {
        nodes: [],
        links: [],
        groups: [{ id: 6, title: 'Kept', bounding: [200, 0, 100, 100] }],
      },
      CATALOG,
    )

    applier.applyChanges(
      replacement.doc,
      replacement.collector.take(),
      CONTEXT,
      'replace',
    )

    expect(graph.groups.map((group) => group.title)).toEqual(['Kept'])
  })

  it('brackets a catch-up frame and a lineage replacement once each, and never without a graph', () => {
    const { canvas, events } = recordingCanvas()
    const { graph, doc, collector, applier } = setup(seed, {
      getCanvas: () => canvas,
    })
    const catchUp = collector.peek()
    const empty = followedDoc({ nodes: [], links: [] }, CATALOG)

    applier.applyChanges(doc, collector.take(), CONTEXT)
    applier.applyChanges(empty.doc, empty.collector.take(), CONTEXT, 'replace')

    expect(events).toEqual(['before', 'after', 'before', 'after'])
    expect(graph._nodes).toEqual([])
    expect(reportError).not.toHaveBeenCalled()

    const detached = new LiveGraphApplier({
      getGraph: () => null,
      getCanvas: () => canvas,
    })
    detached.applyChanges(doc, catchUp, CONTEXT)
    detached.applyChanges(empty.doc, empty.collector.take(), CONTEXT, 'replace')
    expect(events).toHaveLength(4)
  })

  it('invalidates the graph when no canvas is available', () => {
    const { graph, doc, collector, applier } = setup(seed)
    const setDirtyCanvas = vi.spyOn(graph, 'setDirtyCanvas')

    applier.applyChanges(doc, collector.take(), CONTEXT)

    expect(setDirtyCanvas).toHaveBeenCalledWith(true, true)
  })
})

describe('readDocGroups', () => {
  const frame = { title: 'Stage', bounding: [0, 0, 100, 100] }

  it('keeps a stored positive integer id', () => {
    expect([...readDocGroups([{ ...frame, id: 7 }]).keys()]).toEqual(['7'])
  })

  it('names a record without a usable id the same way on every read', () => {
    const records = [frame, { ...frame, id: -1 }, { ...frame, id: Number.NaN }]
    const first = [...readDocGroups(records).values()].map(({ id }) => id)
    const second = [...readDocGroups(records).values()].map(({ id }) => id)
    expect(first).toHaveLength(3)
    expect(second).toEqual(first)
    expect(first.every((id) => Number.isSafeInteger(id) && id > 0)).toBe(true)
  })

  it('tells apart id-less records whose titles differ only in an astral character', () => {
    const groups = readDocGroups([
      { ...frame, title: 'Stage \u{1F600}' },
      { ...frame, title: 'Stage \u{1F601}' },
    ])
    expect(groups.size).toBe(2)
  })

  it('reads an id-less record that carries a bigint field', () => {
    expect(readDocGroups([{ ...frame, extra: 1n }]).size).toBe(1)
  })
})
