import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { addValueControlWidgets } from '@/core/graph/widgets/valueControlWidgets'
import { customWidgetsExtension } from '@/extensions/core/customWidgets'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import { useApp } from '@/scripts/appInstance'
import { ComfyWidgets } from '@/scripts/widgets'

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
  it('uses a compatible PrimitiveInt without creating an unused SeedNode', () => {
    const { graph, primitive } = legacyPrimitive(
      'INT',
      17,
      { min: 0, max: 100, step2: 1 },
      'fixed',
    )
    LiteGraph.registerNodeType(
      'SeedNode',
      class extends LGraphNode {
        override onNodeCreated() {
          throw new Error('Unused SeedNode creation failed')
        }
      },
    )

    const plan = planPrimitiveNodeConversion(graph, [primitive])

    expect(plan.skipped).toEqual([])
    expect(plan.convertible[0].rewrite.nodes[0].type).toBe('PrimitiveInt')
  })

  it.for([
    { fallbackWidget: 'number', converted: ['SeedNode'], reasons: [] },
    { fallbackWidget: 'text', converted: [], reasons: ['rounding'] },
  ] as const)(
    'preserves candidate preference with a $fallbackWidget fallback',
    ({ fallbackWidget, converted, reasons }) => {
      const { graph, primitive } = legacyPrimitive(
        'INT',
        17,
        { min: 0, max: 100, step2: 1 },
        'fixed',
      )
      registerCoreNode('PrimitiveInt', (node) => {
        node.addOutput('INT', 'INT')
        node.addWidget('number', 'value', 0, () => {}, { round: 1 })
      })
      registerCoreNode('SeedNode', (node) => {
        node.addOutput('INT', 'INT')
        node.addWidget(fallbackWidget, 'seed', 0, () => {})
      })

      const plan = planPrimitiveNodeConversion(graph, [primitive])

      expect(
        plan.convertible.map(({ rewrite }) => rewrite.nodes[0].type),
      ).toEqual(converted)
      expect(plan.skipped.map(({ reason }) => reason)).toEqual(reasons)
    },
  )

  it('leaves a Primitive with a floating output reroute unchanged', () => {
    const { graph, primitive } = legacyPrimitive(
      'INT',
      37,
      { min: 1, max: 99, step2: 1 },
      'fixed',
    )
    const target = new LGraphNode('Floating target')
    target.addInput('value', 'INT')
    graph.add(target)
    const link = primitive.connect(0, target, 0)
    assert.exists(link)
    graph.createReroute([120, 80], link)
    target.disconnectInput(0, true)
    const before = graph.serialize()

    const plan = planPrimitiveNodeConversion(graph, [primitive])
    const converted = convertPrimitiveNodes(graph, plan.convertible)

    expect(plan.skipped).toEqual([{ node: primitive, reason: 'floatingLink' }])
    expect(converted).toEqual([])
    expect(graph.serialize()).toEqual(before)
  })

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
    const [converted] = convertPrimitiveNodes(graph, plan.convertible)
    expect(converted).toMatchObject({
      type: 'PrimitiveInt',
      properties: { min: 1, max: 10000, step: 1 },
    })
  })

  it('keeps identity, outgoing links and custom properties while retiring legacy metadata', () => {
    const { graph, primitive } = legacyPrimitive(
      'INT',
      37,
      { min: 1, max: 99, step2: 1 },
      'fixed',
    )
    primitive.properties = {
      'Run widget replace on values': false,
      'Node name for S&R': 'PrimitiveNode',
      custom: 'kept',
      cnr_id: 'legacy-pack',
      aux_id: 'legacy-source',
      ver: 'old',
    }
    const [link] = outputLinks(graph, primitive.id, 0)
    const otherSource = new LGraphNode('Other source')
    otherSource.addOutput('INT', 'INT')
    const otherTarget = new LGraphNode('Other target')
    otherTarget.addInput('value', 'INT')
    graph.add(otherSource)
    graph.add(otherTarget)
    otherSource.connect(0, otherTarget, 0)
    const before = graph.serialize().links
    const plan = planPrimitiveNodeConversion(graph, [primitive])
    expect(graph.getNodeById(primitive.id)).toBe(primitive)

    const [converted] = convertPrimitiveNodes(graph, plan.convertible)

    expect(converted.id).toBe(primitive.id)
    expect(converted).not.toBe(primitive)
    expect(primitive.graph).toBeNull()
    expect(outputLinks(graph, converted.id, 0)[0]).toBe(link)
    expect(graph.serialize().links).toEqual(before)
    expect(converted.widgets?.[0].value).toBe(37)
    expect(converted.properties).toMatchObject({
      custom: 'kept',
      'Node name for S&R': 'PrimitiveInt',
    })
    expect(converted.properties).not.toHaveProperty(
      'Run widget replace on values',
    )
    expect(converted.properties).not.toHaveProperty('cnr_id')
    expect(converted.properties).not.toHaveProperty('aux_id')
    expect(converted.properties).not.toHaveProperty('ver')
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
