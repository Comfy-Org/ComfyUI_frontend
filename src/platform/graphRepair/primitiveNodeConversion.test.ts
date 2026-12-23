import { GET_CONFIG } from '@comfyorg/graph-model/widgets'
import type {
  ComboInputOptions,
  ComfyNodeDef,
} from '@comfyorg/object-info-parser'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { nextValueForLinkedTarget } from '@/core/graph/widgets/valueControl'
import { addValueControlWidgets } from '@/core/graph/widgets/valueControlWidgets'
import { customWidgetsExtension } from '@/extensions/core/customWidgets'
import { primitiveComboExtension } from '@/extensions/core/primitiveCombo'
import { widgetInputsExtension } from '@/extensions/core/widgetInputs'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { assetService } from '@/platform/assets/services/assetService'
import { useApp } from '@/scripts/appInstance'
import { ComfyWidgets } from '@/scripts/widgets'
import { useNodeDefStore } from '@/stores/nodeDefStore'

import {
  convertPrimitiveNodes,
  planPrimitiveNodeConversion,
} from './primitiveNodeConversion'

vi.mock(import('@/scripts/app'))

function registerCoreNode(
  type: string,
  addWidgets: (node: LGraphNode) => void,
) {
  const nodeClass = class extends LGraphNode {
    constructor() {
      super(type)
      addWidgets(this)
    }
  }
  void customWidgetsExtension.beforeRegisterNodeDef?.(
    nodeClass,
    { name: type } as ComfyNodeDef,
    useApp(),
  )
  LiteGraph.registerNodeType(type, nodeClass)
}

beforeEach(() => {
  registerCoreNode('PrimitiveFloat', (node) => {
    node.addOutput('FLOAT', 'FLOAT')
    ComfyWidgets.FLOAT(
      node,
      'value',
      ['FLOAT', { step: 0.1, round: 0.1 }],
      useApp(),
    )
  })
  for (const [type, name, min] of [
    ['PrimitiveInt', 'value', -Number.MAX_SAFE_INTEGER],
    ['SeedNode', 'seed', 0],
  ] as const)
    registerCoreNode(type, (node) => {
      node.addOutput('INT', 'INT')
      ComfyWidgets.INT(
        node,
        name,
        [
          'INT',
          {
            min,
            max: Number.MAX_SAFE_INTEGER,
            control_after_generate: 'fixed',
          },
        ],
        useApp(),
      )
    })
})

function legacyPrimitive(
  type: 'INT' | 'FLOAT',
  value: number,
  options: {
    min: number
    max: number
    step2: number
    round?: number
    precision?: number
  },
  mode: string,
) {
  const graph = new LGraph()
  const target = new LGraphNode('Target')
  const targetWidget = target.addWidget(
    'number',
    'target',
    0,
    () => {},
    options,
  )
  target.addInput('target', type, { widget: { name: targetWidget.name } })
  graph.add(target)

  const primitive = new LGraphNode('Primitive', 'PrimitiveNode')
  primitive.addOutput(type, type)
  const source = primitive.addWidget(
    'number',
    'value',
    value,
    () => {},
    options,
  )
  addValueControlWidgets(primitive, source, mode)
  graph.add(primitive)
  primitive.connect(0, target, 0)
  return { graph, primitive, source }
}

describe('planPrimitiveNodeConversion', () => {
  it('copies the downstream range into the core primitive limits', () => {
    const { graph, primitive } = legacyPrimitive(
      'INT',
      20,
      { min: 0, max: 100, step2: 1 },
      'fixed',
    )

    const plan = planPrimitiveNodeConversion(graph, [primitive])
    const [converted] = convertPrimitiveNodes(graph, plan.convertible)

    expect(converted.type).toBe('PrimitiveInt')
    expect(converted.properties).toMatchObject({ min: 0, max: 100, step: 1 })
    expect(converted.widgets![0].options).toMatchObject({ min: 0, max: 100 })
  })

  it('converts a non-fixed INT control mode, which keeps its range on PrimitiveInt', () => {
    const { graph, primitive } = legacyPrimitive(
      'INT',
      20,
      { min: 1, max: 10000, step2: 1 },
      'increment',
    )

    const plan = planPrimitiveNodeConversion(graph, [primitive])

    expect(plan.skipped).toEqual([])
    expect(plan.convertible[0]).toMatchObject({
      replacement: { new_node_id: 'PrimitiveInt' },
      properties: { min: 1, max: 10000, step: 1 },
    })
  })

  it.for([
    {
      case: 'a non-fixed FLOAT control mode, which no core primitive drives',
      value: 1,
      options: { min: 0, max: 1, step2: 0.01, round: 0.01, precision: 2 },
      mode: 'increment',
      reason: 'controlMode',
    },
    {
      case: 'an unrounded FLOAT the core primitive would round',
      value: 7.25,
      options: { min: 0, max: 100, step2: 0.01 },
      mode: 'fixed',
      reason: 'rounding',
    },
    {
      case: 'a saved FLOAT outside its own range',
      value: 150,
      options: { min: 0, max: 100, step2: 0.01, round: 0.01, precision: 2 },
      mode: 'fixed',
      reason: 'valueChanged',
    },
  ])('leaves $case unchanged', ({ value, options, mode, reason }) => {
    const { graph, primitive, source } = legacyPrimitive(
      'FLOAT',
      value,
      options,
      mode,
    )

    const plan = planPrimitiveNodeConversion(graph, [primitive])

    expect(plan.convertible).toEqual([])
    expect(plan.skipped.map((skipped) => skipped.reason)).toEqual([reason])
    expect(source.value).toBe(value)
  })
})

const SAMPLERS = ['euler', 'heun', 'dpmpp_2m']

function connectedLegacyCombo(
  assetPicker: boolean,
  controlOptions: ComboInputOptions = {},
) {
  const type = assetPicker ? 'CheckpointLoaderSimple' : 'KSampler'
  const name = assetPicker ? 'ckpt_name' : 'sampler_name'
  const values = assetPicker ? ['a.safetensors', 'b.safetensors'] : SAMPLERS
  const config = { control_after_generate: !assetPicker, ...controlOptions }
  useNodeDefStore().addNodeDef({
    name: type,
    display_name: type,
    category: '',
    python_module: 'nodes',
    description: '',
    input: { required: { [name]: [values, config] } },
    output: [],
    output_is_list: [],
    output_name: [],
    output_node: false,
  })
  void widgetInputsExtension.registerCustomNodes?.(useApp())
  void primitiveComboExtension.registerCustomNodes?.(useApp())
  const graph = new LGraph()
  const target = new LGraphNode(type, type)
  target.comfyClass = type
  target.addWidget('combo', name, values[0], () => {}, { values })
  target.addInput(name, 'COMBO', {
    widget: { name, [GET_CONFIG]: () => [values, config] },
  })
  const primitive = LiteGraph.createNode('PrimitiveNode')
  if (!primitive) throw new Error('PrimitiveNode is not registered')
  graph.add(target)
  graph.add(primitive)
  primitive.connect(0, target, 0)
  return { graph, primitive, target }
}

function legacyCombo({
  value = 'heun',
  mode = 'randomize',
  filter = '',
  targets = [{ type: 'KSampler', name: 'sampler_name', values: SAMPLERS }],
}: {
  value?: string
  mode?: string
  filter?: string
  targets?: { type: string; name: string; values: string[] }[]
}) {
  useNodeDefStore().addNodeDef({
    name: 'KSampler',
    display_name: 'KSampler',
    category: 'sampling',
    python_module: 'nodes',
    description: '',
    input: {
      required: {
        sampler_name: [SAMPLERS],
        scheduler: [['normal', 'karras']],
      },
    },
    output: [],
    output_is_list: [],
    output_name: [],
    output_node: false,
  })
  void primitiveComboExtension.registerCustomNodes?.(useApp())
  const graph = new LGraph()
  const primitive = new LGraphNode('sampler_name', 'PrimitiveNode')
  primitive.addOutput('COMBO', 'COMBO')
  primitive.serialize_widgets = true
  const source = primitive.addWidget('combo', 'sampler_name', value, () => {}, {
    values: targets[0].values,
  })
  const [control, filterWidget] = addValueControlWidgets(
    primitive,
    source,
    mode,
  )
  source.linkedWidgets = [control]
  filterWidget.value = filter
  graph.add(primitive)
  const targetNodes = targets.map(({ type, name, values }) => {
    const target = new LGraphNode(type, type)
    const widget = target.addWidget('combo', name, values[0], () => {}, {
      values,
    })
    target.addInput(name, 'COMBO', { widget: { name: widget.name } })
    graph.add(target)
    primitive.connect(0, target, 0)
    return target
  })
  return { graph, primitive, control, targetNodes }
}

describe('planPrimitiveNodeConversion for combos', () => {
  it('keeps a legacy Primitive that uses the Cloud asset picker', () => {
    vi.spyOn(assetService, 'shouldUseWidgetAssetPicker').mockImplementation(
      (type, name) => type === 'CheckpointLoaderSimple' && name === 'ckpt_name',
    )
    const { graph, primitive, target } = connectedLegacyCombo(true)
    expect(primitive.widgets?.[0]).toMatchObject({
      type: 'asset',
      value: 'a.safetensors',
    })

    const plan = planPrimitiveNodeConversion(graph, [primitive])

    expect(plan.convertible).toEqual([])
    expect(target.getInputNode(0)).toBe(primitive)
  })

  it.for([
    { options: {}, name: 'control_filter_list' },
    {
      options: { control_filter_list: 'sampler_filter' },
      name: 'sampler_filter',
    },
    {
      options: { control_prefix: 'sampler' },
      name: 'sampler control_filter_list',
    },
  ])('preserves the linked queue filter $name', ({ options, name }) => {
    const { graph, primitive } = connectedLegacyCombo(false, options)
    const [source, control, filter] = primitive.widgets ?? []
    assert.exists(source)
    assert.exists(control)
    assert.exists(filter)
    expect(filter.name).toBe(name)
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    source.value = 'heun'
    control.value = 'randomize'
    filter.value = '/^dpmpp_2m$/'
    expect(
      nextValueForLinkedTarget({
        target: source,
        linkedWidgets: source.linkedWidgets,
        nodeId: primitive.id,
      }),
    ).toBe('dpmpp_2m')

    const plan = planPrimitiveNodeConversion(graph, [primitive])
    const converted = convertPrimitiveNodes(graph, plan.convertible).at(0)

    expect(plan.skipped.map(({ reason }) => reason)).toEqual([])
    assert.exists(converted)
    expect(converted.type).toBe('PrimitiveCombo')
    const value = converted.widgets?.at(0)
    assert.exists(value)
    expect(
      nextValueForLinkedTarget({
        target: value,
        linkedWidgets: value.linkedWidgets,
        nodeId: converted.id,
      }),
    ).toBe('dpmpp_2m')
  })

  it('leaves a fixed Combo with a saved unlinked filter unchanged', () => {
    const { graph, primitive, target } = connectedLegacyCombo(false, {
      control_after_generate: false,
    })
    const [source, control, filter] = primitive.widgets ?? []
    assert.exists(source)
    assert.exists(control)
    assert.exists(filter)
    expect(control.value).toBe('fixed')
    expect(source.linkedWidgets).not.toContain(filter)
    filter.value = '/^dpmpp_2m$/'

    const plan = planPrimitiveNodeConversion(graph, [primitive])
    convertPrimitiveNodes(graph, plan.convertible)

    expect(plan.skipped.map(({ reason }) => reason)).toEqual(['comboFilter'])
    expect(target.getInputNode(0)).toBe(primitive)
    expect(filter.value).toBe('/^dpmpp_2m$/')
  })

  it('converts a combo driving matching inputs into a Combo primitive bound to the first input', () => {
    const { graph, primitive, targetNodes } = legacyCombo({
      targets: [
        { type: 'KSampler', name: 'sampler_name', values: SAMPLERS },
        { type: 'Other', name: 'sampler', values: [...SAMPLERS, 'lcm'] },
      ],
    })

    const plan = planPrimitiveNodeConversion(graph, [primitive])
    const [converted] = convertPrimitiveNodes(graph, plan.convertible)

    expect(plan.skipped).toEqual([])
    expect(converted.type).toBe('PrimitiveCombo')
    expect(
      Object.fromEntries(converted.widgets!.map((w) => [w.name, w.value])),
    ).toMatchObject({
      value: 'heun',
      source: 'KSampler.sampler_name',
      control_after_generate: 'randomize',
    })
    expect(targetNodes.map((target) => target.getInputNode(0)?.id)).toEqual([
      converted.id,
      converted.id,
    ])
  })

  it.for([
    {
      case: 'a combo whose first input has no node definition',
      targets: [{ type: 'Unknown', name: 'sampler_name', values: SAMPLERS }],
      reason: 'comboSource',
    },
    {
      case: 'a combo driving an input missing one of its options',
      targets: [
        { type: 'KSampler', name: 'sampler_name', values: SAMPLERS },
        { type: 'Other', name: 'sampler', values: ['euler', 'heun'] },
      ],
      reason: 'comboTargets',
    },
    {
      case: 'a saved value its source no longer offers',
      value: 'lcm',
      reason: 'valueChanged',
    },
    {
      case: 'a randomized combo with a filter the legacy node ignored',
      filter: '/^heun$/',
      reason: 'comboFilter',
    },
  ])('leaves $case unchanged', ({ reason, ...options }) => {
    const { graph, primitive } = legacyCombo(options)

    const plan = planPrimitiveNodeConversion(graph, [primitive])

    expect(plan.convertible).toEqual([])
    expect(plan.skipped.map((skipped) => skipped.reason)).toEqual([reason])
  })
})
