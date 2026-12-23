/**
 * FRONT-5195 / Sentry CLOUD-FRONTEND-PROD-3T1: an Agent turn set Pad Image's
 * fill color and the live node reported `has no widget 'padding_style.color'`.
 * Core `PadImageNode.padding_style` is a DynamicCombo whose `color` option
 * owns `color` (COLOR) and `feathering` (INT); `mirror image` owns nothing.
 */
import { applyOps, mint } from '@comfyorg/comfy-multi-player'
import type {
  Op,
  WidgetCatalog,
  WorkflowJSON,
} from '@comfyorg/comfy-multi-player'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { ISerialisedGraph } from '@comfyorg/graph-model/serialisation'
import type { InputSpec } from '@comfyorg/object-info-parser'
import { transformInputSpecV1ToV2 } from '@comfyorg/object-info-parser/migration'
import { fromAny } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import * as Y from 'yjs'

import { withGraphIntentSource } from '@/lib/litegraph/src/graphIntents'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useLitegraphService } from '@/services/litegraphService'

import { AgentCrdtProjection } from './agentCrdtProjection'
import { FollowerDoc } from './followerDoc'

const CLASS = 'TestPadImageNode'
const WORKFLOW_ID = 'wf-pad-image'
const HOST_ACTOR = 'agent:comfy:host'
const AGENT_ACTOR = 'agent:test'
const COLOR = 'color'
const MIRROR = 'mirror image'
const PAD_BY = 'pad by multiplier'

const paddingTypeSpec: InputSpec = [
  'COMFY_DYNAMICCOMBO_V3',
  {
    options: [
      {
        key: 'pad dimensions',
        inputs: {
          required: {
            left: ['INT', { default: 0, min: 0 }],
            top: ['INT', { default: 0, min: 0 }],
            right: ['INT', { default: 0, min: 0 }],
            bottom: ['INT', { default: 0, min: 0 }],
          },
        },
      },
      {
        key: PAD_BY,
        inputs: {
          required: {
            multiplier: ['FLOAT', { default: 1, min: 1, max: 8, step: 0.01 }],
          },
        },
      },
    ],
  },
]

const paddingStyleSpec: InputSpec = [
  'COMFY_DYNAMICCOMBO_V3',
  {
    options: [
      {
        key: COLOR,
        inputs: {
          required: {
            color: ['COLOR', { default: '#000000' }],
            feathering: ['INT', { default: 0, min: 0 }],
          },
        },
      },
      { key: MIRROR, inputs: {} },
    ],
  },
]

class TestPadImageNode extends LGraphNode {
  static override nodeData = fromAny<
    LGraphNode['constructor']['nodeData'],
    unknown
  >({
    name: CLASS,
    inputs: {
      padding_type: transformInputSpecV1ToV2(paddingTypeSpec, {
        name: 'padding_type',
        isOptional: false,
      }),
      padding_style: transformInputSpecV1ToV2(paddingStyleSpec, {
        name: 'padding_style',
        isOptional: false,
      }),
    },
  })

  constructor() {
    super('Test Pad Image')
    this.widgets = []
    const { addNodeInput } = useLitegraphService()
    addNodeInput(
      this,
      transformInputSpecV1ToV2(paddingTypeSpec, {
        name: 'padding_type',
        isOptional: false,
      }),
    )
    addNodeInput(
      this,
      transformInputSpecV1ToV2(paddingStyleSpec, {
        name: 'padding_style',
        isOptional: false,
      }),
    )
    this.addOutput('IMAGE', 'IMAGE')
    this.serialize_widgets = true
  }
}

const CATALOG: WidgetCatalog = {
  types: {
    [CLASS]: {
      widget_order: ['padding_type', 'padding_style'],
      dynamic_combos: {
        padding_type: {
          default: 'pad dimensions',
          options: {
            'pad dimensions': {
              widgets: [
                'padding_type.left',
                'padding_type.top',
                'padding_type.right',
                'padding_type.bottom',
              ],
              defaults: {
                'padding_type.left': 0,
                'padding_type.top': 0,
                'padding_type.right': 0,
                'padding_type.bottom': 0,
              },
            },
            [PAD_BY]: {
              widgets: ['padding_type.multiplier'],
              defaults: { 'padding_type.multiplier': 1 },
            },
          },
        },
        padding_style: {
          default: COLOR,
          options: {
            [COLOR]: {
              widgets: ['padding_style.color', 'padding_style.feathering'],
              defaults: {
                'padding_style.color': '#000000',
                'padding_style.feathering': 0,
              },
            },
            [MIRROR]: { widgets: [], defaults: {} },
          },
        },
      },
    },
  },
}

/**
 * PR #25351 review (ryan-di): a catalog that does not name a DynamicCombo's
 * option children makes the host address them as `_extra_i` aliases, which are
 * positions in the document's own layout, i.e. under the selected option.
 */
const MODE_CLASS = 'TestModeNode'

const modeSpec: InputSpec = [
  'COMFY_DYNAMICCOMBO_V3',
  {
    options: [
      { key: 'first', inputs: { required: { a: ['INT', { default: 5 }] } } },
      { key: 'second', inputs: { required: { b: ['INT', { default: 6 }] } } },
    ],
  },
]

class TestModeNode extends LGraphNode {
  static override nodeData = fromAny<
    LGraphNode['constructor']['nodeData'],
    unknown
  >({
    name: MODE_CLASS,
    inputs: {
      mode: transformInputSpecV1ToV2(modeSpec, {
        name: 'mode',
        isOptional: false,
      }),
    },
  })

  constructor() {
    super('Test Mode')
    this.widgets = []
    useLitegraphService().addNodeInput(
      this,
      transformInputSpecV1ToV2(modeSpec, { name: 'mode', isOptional: false }),
    )
    this.serialize_widgets = true
  }
}

const MODE_CATALOG: WidgetCatalog = {
  types: { [MODE_CLASS]: { widget_order: ['mode'] } },
}

function toWorkflowJson({ nodes, ...rest }: ISerialisedGraph): WorkflowJSON {
  return {
    ...rest,
    nodes: nodes.map(({ flags, ...node }) => ({
      ...node,
      flags: { ...flags },
    })),
  }
}

let stamp = 1
function envelope(label: string) {
  stamp++
  return {
    op_id: `${AGENT_ACTOR}-${label}-${stamp}`,
    actor: AGENT_ACTOR,
    base_version: 1,
    stamp: [stamp, AGENT_ACTOR] as [number, string],
  }
}

function setWidget(nodeId: NodeId, widget: string, value: unknown) {
  return {
    ...envelope(widget),
    op: 'set_widget',
    node_id: nodeId,
    widget,
    value,
  } as Op
}

function addPadImage(nodeId: NodeId, widgetsValues: unknown[]): Op {
  return addNode(CLASS, nodeId, widgetsValues)
}

function addNode(
  classType: string,
  nodeId: NodeId,
  widgetsValues: unknown[],
  size: [number, number] = [300, 200],
): Op {
  return {
    ...envelope('add'),
    op: 'add_node',
    node_id: nodeId,
    class_type: classType,
    pos: [10, 10],
    node: {
      id: nodeId,
      type: classType,
      pos: [10, 10],
      size,
      inputs: [],
      outputs: [],
      widgets_values: widgetsValues,
    },
  }
}

function setup(initialStyle: string = MIRROR) {
  return setupFor(CLASS, CATALOG, (node) => {
    widgetOf(node, 'padding_type').value = PAD_BY
    widgetOf(node, 'padding_style').value = initialStyle
  })
}

function setupFor(
  classType: string,
  catalog: WidgetCatalog,
  prepare: (node: LGraphNode) => void = () => {},
) {
  const graph = new LGraph()
  const node = withGraphIntentSource('load', () => {
    const created = LiteGraph.createNode(classType)
    if (!created) throw new Error(`${classType} not registered`)
    graph.add(created)
    return created
  })
  withGraphIntentSource('load', () => prepare(node))

  const host = mint(toWorkflowJson(structuredClone(graph.serialize())), catalog)
  const follower = new FollowerDoc()
  const projection = new AgentCrdtProjection(() => graph)
  let seq = 0
  const deliver = (update: Uint8Array) => {
    follower.applyRemoteUpdate(update)
    projection.applyFrame({
      workflowId: WORKFLOW_ID,
      seq: ++seq,
      update,
      actor: HOST_ACTOR,
      opIds: [],
    })
  }
  projection.bind(WORKFLOW_ID, follower)
  deliver(Y.encodeStateAsUpdate(host))

  const hostApplies = (ops: Op[]) => {
    const before = Y.encodeStateVector(host)
    const { outcomes } = applyOps(host, ops, catalog)
    expect(outcomes.map((outcome) => outcome.outcome)).toEqual(
      ops.map(() => 'applied'),
    )
    deliver(Y.encodeStateAsUpdate(host, before))
  }
  onTestFinished(() => {
    projection.destroy()
    follower.destroy()
    host.destroy()
  })
  return { graph, node, hostApplies }
}

function widgetOf(node: LGraphNode, name: string) {
  const found = node.widgets?.find((candidate) => candidate.name === name)
  if (!found) throw new Error(`no widget ${name}`)
  return found
}

function widgetNames(node: LGraphNode | null | undefined) {
  return node?.widgets?.map(({ name }) => name) ?? []
}

const FILL = '#ff8800'

beforeEach(() => {
  LiteGraph.registerNodeType(CLASS, TestPadImageNode)
  LiteGraph.registerNodeType(MODE_CLASS, TestModeNode)
})

describe('an Agent turn that sets Pad Image fill color (FRONT-5195)', () => {
  it.for([
    [
      'selector first',
      [
        ['padding_style', COLOR],
        ['padding_style.color', FILL],
      ],
    ],
    [
      'child first',
      [
        ['padding_style.color', FILL],
        ['padding_style', COLOR],
      ],
    ],
  ] as const)(
    'grows the color option and lands the color (%s)',
    ([, writes]) => {
      const s = setup(MIRROR)

      s.hostApplies(
        writes.map(([widget, value]) => setWidget(s.node.id, widget, value)),
      )

      expect(widgetOf(s.node, 'padding_style').value).toBe(COLOR)
      expect(widgetNames(s.node)).toContain('padding_style.color')
      expect(widgetOf(s.node, 'padding_style.color').value).toBe(FILL)
    },
  )

  it('lands the color when the selector and the color arrive in separate frames', () => {
    const s = setup(MIRROR)

    s.hostApplies([setWidget(s.node.id, 'padding_style', COLOR)])
    s.hostApplies([setWidget(s.node.id, 'padding_style.color', FILL)])

    expect(widgetOf(s.node, 'padding_style.color').value).toBe(FILL)
  })

  it('lands the color on a node the same turn added', () => {
    const s = setup(MIRROR)
    const id = toNodeId(77)

    s.hostApplies([
      addPadImage(id, [PAD_BY, 1.5, MIRROR]),
      setWidget(id, 'padding_style', COLOR),
      setWidget(id, 'padding_style.color', FILL),
    ])

    const added = s.graph.getNodeById(id)
    expect(widgetNames(added)).toContain('padding_style.color')
    expect(widgetOf(added!, 'padding_style.color').value).toBe(FILL)
  })

  it('lands a later color write on a node added already showing color', () => {
    const s = setup(MIRROR)
    const id = toNodeId(78)

    s.hostApplies([addPadImage(id, [PAD_BY, 1.5, COLOR, '#000000', 0])])
    const added = s.graph.getNodeById(id)!
    expect(widgetNames(added)).toEqual([
      'padding_type',
      'padding_type.multiplier',
      'padding_style',
      'padding_style.color',
      'padding_style.feathering',
    ])
    expect(widgetOf(added, 'padding_type.multiplier').value).toBe(1.5)
    expect(widgetOf(added, 'padding_style').value).toBe(COLOR)

    s.hostApplies([setWidget(id, 'padding_style.color', FILL)])

    expect(widgetOf(added, 'padding_style.color').value).toBe(FILL)
  })
})

describe('add_node with a non-default DynamicCombo option (PR #25351 review)', () => {
  it('keeps the document height taller than the content', () => {
    const s = setup(MIRROR)
    const id = toNodeId(80)

    s.hostApplies([addNode(CLASS, id, [PAD_BY, 1.5, MIRROR], [300, 600])])

    const added = s.graph.getNodeById(id)!
    expect(widgetOf(added, 'padding_style').value).toBe(MIRROR)
    expect(added.size[1]).toBe(600)
  })
})

describe('add_node with an uncatalogued option child (PR #25351 review)', () => {
  it('lands an _extra_i alias on the child of the selected option', () => {
    const s = setupFor(MODE_CLASS, MODE_CATALOG)
    const id = toNodeId(79)

    s.hostApplies([addNode(MODE_CLASS, id, ['second', 71])])

    const added = s.graph.getNodeById(id)!
    expect(widgetNames(added)).toEqual(['mode', 'mode.b'])
    expect(widgetOf(added, 'mode').value).toBe('second')
    expect(widgetOf(added, 'mode.b').value).toBe(71)
  })
})
