import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { transformInputSpecV1ToV2 } from '@comfyorg/object-info-parser/migration'
import { assert, beforeEach, describe, expect, it } from 'vitest'

import {
  connectGetter,
  getConnectableNames,
  isUnboundGetter,
} from '@/core/graph/namedOutputs/namedOutputs'
import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { inputLink, outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import { useLitegraphService } from '@/services/litegraphService'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'

import { planExpressionFold } from './expressionFold'
import { applyGraphRewrite } from './graphRewrite'
import { mathExpressionFold } from './mathExpressionFold'

type NumericType = 'INT' | 'FLOAT' | 'BOOLEAN'

interface PackNode {
  type: string
  module: string
  inputs: Record<string, NumericType>
  output: string
  choiceWidget?: string
}

const various = 'custom_nodes.comfyui-various'
const comfyMath = 'custom_nodes.ComfyMath'

const packNodes: PackNode[] = [
  {
    type: 'JWIntegerAdd',
    module: various,
    inputs: { a: 'INT', b: 'INT' },
    output: 'INT',
  },
  {
    type: 'JWIntegerDiv',
    module: various,
    inputs: { a: 'INT', b: 'INT' },
    output: 'FLOAT',
  },
  {
    type: 'JWIntegerMin',
    module: various,
    inputs: { a: 'INT', b: 'INT' },
    output: 'INT',
  },
  {
    type: 'JWFloatMul',
    module: various,
    inputs: { a: 'FLOAT', b: 'FLOAT' },
    output: 'FLOAT',
  },
  {
    type: 'JWFloatToInteger',
    module: various,
    inputs: { value: 'FLOAT' },
    output: 'INT',
    choiceWidget: 'mode',
  },
  {
    type: 'CM_IntBinaryOperation',
    module: comfyMath,
    inputs: { a: 'INT', b: 'INT' },
    output: 'INT',
    choiceWidget: 'op',
  },
  {
    type: 'CM_IntUnaryOperation',
    module: comfyMath,
    inputs: { a: 'INT' },
    output: 'INT',
    choiceWidget: 'op',
  },
  {
    type: 'CM_FloatBinaryCondition',
    module: comfyMath,
    inputs: { a: 'FLOAT', b: 'FLOAT' },
    output: 'BOOLEAN',
    choiceWidget: 'op',
  },
  {
    type: 'CM_BoolBinaryOperation',
    module: comfyMath,
    inputs: { a: 'BOOLEAN', b: 'BOOLEAN' },
    output: 'BOOLEAN',
    choiceWidget: 'op',
  },
]

function registerPackNode({
  type,
  module,
  inputs,
  output,
  choiceWidget,
}: PackNode) {
  LiteGraph.registerNodeType(
    type,
    class extends LGraphNode {
      static override nodeData = new ComfyNodeDefImpl({
        name: type,
        display_name: type,
        description: '',
        category: 'math',
        python_module: module,
        input: {},
        output: [output],
        output_is_list: [false],
        output_name: [output],
        output_node: false,
      })

      constructor() {
        super(type)
        if (choiceWidget)
          this.addWidget('combo', choiceWidget, '', () => {}, { values: [] })
        for (const [name, slotType] of Object.entries(inputs)) {
          if (slotType === 'BOOLEAN')
            this.addWidget('toggle', name, false, () => {})
          else this.addWidget('number', name, 0, () => {})
          this.addInput(name, slotType, { widget: { name } })
        }
        this.addOutput(output, output)
      }
    },
  )
}

function registerMathExpression() {
  LiteGraph.registerNodeType(
    'ComfyMathExpression',
    class extends LGraphNode {
      constructor() {
        super('Math Expression')
        this.addWidget('text', 'expression', 'a + b', () => {})
        this.addInput('expression', 'STRING', {
          widget: { name: 'expression' },
        })
        useLitegraphService().addNodeInput(
          this,
          transformInputSpecV1ToV2(
            [
              'COMFY_AUTOGROW_V3',
              {
                template: {
                  input: { required: { value: ['FLOAT,INT,BOOLEAN', {}] } },
                  names: 'abcdefghijklmnopqrstuvwxyz'.split(''),
                  min: 1,
                },
              },
            ],
            { name: 'values', isOptional: false },
          ),
        )
        this.addOutput('FLOAT', 'FLOAT')
        this.addOutput('INT', 'INT')
        this.addOutput('BOOL', 'BOOLEAN')
      }
    },
  )
}

beforeEach(() => {
  registerMathExpression()
  for (const node of packNodes) registerPackNode(node)
})

function source(graph: LGraph, title: string, type: string) {
  const node = new LGraphNode(title)
  node.addOutput(type, type)
  graph.add(node)
  return node
}

function sink(graph: LGraph, from: LGraphNode) {
  const node = new LGraphNode('Sink')
  node.addInput('value', '*')
  graph.add(node)
  from.connect(0, node, 0)
  return node
}

type Operand = LGraphNode | number | boolean

function mathNode(
  graph: LGraph,
  type: string,
  operands: Record<string, Operand>,
  choice?: string,
) {
  const node = LiteGraph.createNode(type)
  assert.exists(node)
  graph.add(node)
  const widget = (name: string) => {
    const found = node.widgets?.find((candidate) => candidate.name === name)
    assert.exists(found)
    return found
  }
  if (choice !== undefined) {
    const combo = node.widgets?.find(({ type }) => type === 'combo')
    assert.exists(combo)
    combo.value = choice
  }
  for (const [name, operand] of Object.entries(operands)) {
    if (operand instanceof LGraphNode)
      operand.connect(
        0,
        node,
        node.inputs.findIndex((input) => input.name === name),
      )
    else widget(name).value = operand
  }
  return node
}

function convertAll(graph: LGraph) {
  const plan = planExpressionFold(graph, [...graph.nodes], mathExpressionFold)
  const applied = plan.rewrites.map((rewrite) =>
    applyGraphRewrite(graph, rewrite),
  )
  return { plan, applied }
}

function expressions(graph: LGraph) {
  return graph.nodes
    .filter((node) => node.type === 'ComfyMathExpression')
    .map((node) => ({
      expression: node.widgets?.find((widget) => widget.name === 'expression')
        ?.value,
      values: Object.fromEntries(
        node.inputs.flatMap((input, slot) => {
          const link = inputLink(graph, node.id, slot)
          const origin = link && graph.getNodeById(link.origin_id)
          return origin ? [[input.name, origin.title]] : []
        }),
      ),
      linkedOutputs: node.outputs.flatMap((output, slot) =>
        outputLinks(graph, node.id, slot).length ? [output.name] : [],
      ),
    }))
}

describe('folding pack math nodes into Math Expression', () => {
  it('keeps named getters bound to the replacement typed output', () => {
    const graph = new LGraph()
    const x = source(graph, 'X', 'INT')
    const sum = mathNode(graph, 'JWIntegerAdd', { a: x, b: 7 })
    const reader = sink(graph, sum)
    connectGetter(
      graph,
      { node: sum, slot: 0 },
      { node: reader, slot: 0 },
      'Total',
    )

    convertAll(graph)

    const link = inputLink(graph, reader.id, 0)
    assert.exists(link)
    const replacement = graph.getNodeById(link.origin_id)
    assert.exists(replacement)
    expect(replacement.type).toBe('ComfyMathExpression')
    expect(link.origin_slot).toBe(1)
    expect(
      isUnboundGetter(
        graph,
        link,
        useLinkPresentationStore().getPresentation(
          graphScopeOf(graph),
          link.id,
        ),
      ),
    ).toBe(false)
    expect(getConnectableNames(graph, { node: reader, slot: 0 })).toEqual([
      { node: replacement, slot: 1, label: 'Total' },
    ])
  })

  it('keeps and reports a widget-only upstream node while converting its reader', () => {
    const graph = new LGraph()
    const constant = mathNode(graph, 'JWIntegerAdd', { a: 2, b: 3 })
    const x = source(graph, 'X', 'INT')
    mathNode(graph, 'JWIntegerAdd', { a: constant, b: x })
    const before = constant.serialize()

    const { plan, applied } = convertAll(graph)

    expect(applied).toEqual([true])
    expect(plan.skipped).toEqual([{ node: constant, reason: 'noLinkedInput' }])
    expect(constant.graph).toBe(graph)
    expect(constant.serialize()).toEqual(before)
    expect(expressions(graph)).toEqual([
      {
        expression: 'a + b',
        values: { 'values.a': 'JWIntegerAdd', 'values.b': 'X' },
        linkedOutputs: [],
      },
    ])
  })

  it.for([
    {
      initial: 'Add',
      next: 'Pow',
      initialRewrites: 1,
      nextRewrites: 0,
      reasons: ['unsupportedOperation'],
    },
    {
      initial: 'Pow',
      next: 'Add',
      initialRewrites: 0,
      nextRewrites: 1,
      reasons: [],
    },
  ])(
    'rechecks a changed operation from $initial to $next on the next plan',
    ({ initial, next, initialRewrites, nextRewrites, reasons }) => {
      const graph = new LGraph()
      const x = source(graph, 'X', 'INT')
      const node = mathNode(
        graph,
        'CM_IntBinaryOperation',
        { a: x, b: 2 },
        initial,
      )
      const operation = node.widgets?.find(({ name }) => name === 'op')
      assert.exists(operation)
      const before = planExpressionFold(graph, [node], mathExpressionFold)

      operation.value = next
      const after = planExpressionFold(graph, [node], mathExpressionFold)

      expect(before.rewrites).toHaveLength(initialRewrites)
      expect(after.rewrites).toHaveLength(nextRewrites)
      expect(after.skipped.map(({ reason }) => reason)).toEqual(reasons)
    },
  )

  it('writes a chain across both packs with the grouping the old nodes implied', () => {
    const graph = new LGraph()
    const x = source(graph, 'X', 'INT')
    const y = source(graph, 'Y', 'INT')
    const sum = mathNode(graph, 'JWIntegerAdd', { a: x, b: y })
    const scaled = mathNode(
      graph,
      'CM_IntBinaryOperation',
      { a: sum, b: 3 },
      'Mul',
    )
    const least = mathNode(graph, 'JWIntegerMin', { a: scaled, b: -2 })
    sink(graph, least)

    const { applied } = convertAll(graph)

    expect(applied).toEqual([true])
    expect(expressions(graph)).toEqual([
      {
        expression: 'min((a + b) * 3, -2)',
        values: { 'values.a': 'X', 'values.b': 'Y' },
        linkedOutputs: ['INT'],
      },
    ])
    const titles = graph.nodes.map((node) => node.title)
    expect(titles).toHaveLength(4)
    expect(titles).toEqual(
      expect.arrayContaining(['Math Expression', 'Sink', 'X', 'Y']),
    )
  })

  it.for<{
    name: string
    type: string
    choice?: string
    operands: (x: LGraphNode) => Record<string, Operand>
    sourceType: NumericType
    expression: string
    output: string
  }>([
    {
      name: 'an integer result on the INT output',
      type: 'CM_IntBinaryOperation',
      choice: 'Sub',
      operands: (x) => ({ a: x, b: -2 }),
      sourceType: 'INT',
      expression: 'a - (-2)',
      output: 'INT',
    },
    {
      name: 'true division on the FLOAT output',
      type: 'JWIntegerDiv',
      operands: (x) => ({ a: 7, b: x }),
      sourceType: 'INT',
      expression: '7 / a',
      output: 'FLOAT',
    },
    {
      name: 'a comparison on the BOOL output',
      type: 'CM_FloatBinaryCondition',
      choice: 'Gte',
      operands: (x) => ({ a: x, b: 0.5 }),
      sourceType: 'FLOAT',
      expression: 'a >= 0.5',
      output: 'BOOL',
    },
    {
      name: 'a whole FLOAT widget value as a float literal',
      type: 'JWFloatMul',
      operands: (x) => ({ a: x, b: 2 }),
      sourceType: 'FLOAT',
      expression: 'a * 2.0',
      output: 'FLOAT',
    },
    {
      name: 'a BOOLEAN widget value as a Python literal',
      type: 'CM_BoolBinaryOperation',
      choice: 'Nand',
      operands: (x) => ({ a: x, b: true }),
      sourceType: 'BOOLEAN',
      expression: 'not (a & True)',
      output: 'BOOL',
    },
    {
      name: 'the operation its mode widget selects',
      type: 'JWFloatToInteger',
      choice: 'ceiling',
      operands: (x) => ({ value: x }),
      sourceType: 'FLOAT',
      expression: 'ceil(a)',
      output: 'INT',
    },
    {
      name: 'an input used twice as one variable',
      type: 'CM_IntUnaryOperation',
      choice: 'Sqr',
      operands: (x) => ({ a: x }),
      sourceType: 'INT',
      expression: 'a * a',
      output: 'INT',
    },
  ])(
    'converts a single node to $name',
    ({ type, choice, operands, sourceType, expression, output }) => {
      const graph = new LGraph()
      const x = source(graph, 'X', sourceType)
      sink(graph, mathNode(graph, type, operands(x), choice))

      convertAll(graph)

      expect(expressions(graph)).toEqual([
        { expression, values: { 'values.a': 'X' }, linkedOutputs: [output] },
      ])
    },
  )

  it.for([
    { choice: 'And', expression: 'a & (b >= 0.5)' },
    { choice: 'Or', expression: 'a | (b >= 0.5)' },
    { choice: 'Nand', expression: 'not (a & (b >= 0.5))' },
    { choice: 'Nor', expression: 'not (a | (b >= 0.5))' },
  ])(
    'writes $choice with an operator that still evaluates a folded second operand',
    ({ choice, expression }) => {
      const graph = new LGraph()
      const flag = source(graph, 'Flag', 'BOOLEAN')
      const level = source(graph, 'Level', 'FLOAT')
      const compared = mathNode(
        graph,
        'CM_FloatBinaryCondition',
        { a: level, b: 0.5 },
        'Gte',
      )
      sink(
        graph,
        mathNode(
          graph,
          'CM_BoolBinaryOperation',
          { a: flag, b: compared },
          choice,
        ),
      )

      convertAll(graph)

      expect(expressions(graph)).toEqual([
        {
          expression,
          values: { 'values.a': 'Flag', 'values.b': 'Level' },
          linkedOutputs: ['BOOL'],
        },
      ])
    },
  )

  it('converts each node on its own when the next one reads it more than once', () => {
    const graph = new LGraph()
    const cubes = ['first', 'second', 'third'].reduce<LGraphNode>(
      (previous) =>
        mathNode(graph, 'CM_IntUnaryOperation', { a: previous }, 'Cube'),
      source(graph, 'X', 'INT'),
    )
    sink(graph, cubes)

    const { applied } = convertAll(graph)

    expect(applied).toEqual([true, true, true])
    expect(expressions(graph)).toEqual([
      {
        expression: 'a * a * a',
        values: { 'values.a': 'X' },
        linkedOutputs: ['INT'],
      },
      {
        expression: 'a * a * a',
        values: { 'values.a': 'Math Expression' },
        linkedOutputs: ['INT'],
      },
      {
        expression: 'a * a * a',
        values: { 'values.a': 'Math Expression' },
        linkedOutputs: ['INT'],
      },
    ])
  })

  it('keeps a node with an operation Math Expression lacks, reports it, and reads it as an input', () => {
    const graph = new LGraph()
    const x = source(graph, 'X', 'INT')
    const power = mathNode(
      graph,
      'CM_IntBinaryOperation',
      { a: x, b: 2 },
      'Pow',
    )
    mathNode(graph, 'JWIntegerAdd', { a: x, b: power })

    const { plan } = convertAll(graph)

    expect(plan.skipped).toEqual([
      { node: power, reason: 'unsupportedOperation' },
    ])
    expect(graph.nodes).toContain(power)
    expect(expressions(graph)).toEqual([
      {
        expression: 'a + b',
        values: { 'values.a': 'X', 'values.b': 'CM_IntBinaryOperation' },
        linkedOutputs: [],
      },
    ])
  })

  it.for<{
    name: string
    build: (graph: LGraph) => LGraphNode
    reason: string
  }>([
    {
      name: 'has no connected input',
      build: (graph) => mathNode(graph, 'JWIntegerAdd', { a: 2, b: 3 }),
      reason: 'noLinkedInput',
    },
    {
      name: 'is fed by a type Math Expression does not take',
      build: (graph) =>
        mathNode(graph, 'JWIntegerAdd', {
          a: source(graph, 'Any', '*'),
          b: 3,
        }),
      reason: 'unsupportedSource',
    },
    {
      name: 'has its operation chosen by a link',
      build: (graph) => {
        const node = mathNode(
          graph,
          'CM_IntBinaryOperation',
          { a: source(graph, 'X', 'INT'), b: 1 },
          'Add',
        )
        node.addInput('op', 'COMBO', { widget: { name: 'op' } })
        source(graph, 'Operation', 'COMBO').connect(
          0,
          node,
          node.inputs.length - 1,
        )
        return node
      },
      reason: 'linkedOperation',
    },
  ])('leaves a node that $name unchanged', ({ build, reason }) => {
    const graph = new LGraph()
    const node = build(graph)

    const { plan } = convertAll(graph)

    expect(plan).toEqual({ rewrites: [], skipped: [{ node, reason }] })
    expect(graph.nodes).toContain(node)
  })

  it('converts a ComfyMath node installed under the folder name Cloud uses', () => {
    registerPackNode({
      type: 'CM_IntBinaryOperation',
      module: 'custom_nodes.CustomNodeComfyMath',
      inputs: { a: 'INT', b: 'INT' },
      output: 'INT',
      choiceWidget: 'op',
    })
    const graph = new LGraph()
    const x = source(graph, 'X', 'INT')
    sink(graph, mathNode(graph, 'CM_IntBinaryOperation', { a: x, b: 2 }, 'Mul'))

    const { applied } = convertAll(graph)

    expect(applied).toEqual([true])
    expect(expressions(graph)).toEqual([
      {
        expression: 'a * 2',
        values: { 'values.a': 'X' },
        linkedOutputs: ['INT'],
      },
    ])
  })

  it('ignores a node of the same type that another pack defines', () => {
    registerPackNode({
      type: 'JWIntegerAdd',
      module: 'custom_nodes.another-pack',
      inputs: { a: 'INT', b: 'INT' },
      output: 'INT',
    })
    const graph = new LGraph()
    mathNode(graph, 'JWIntegerAdd', { a: source(graph, 'X', 'INT'), b: 1 })

    const { plan } = convertAll(graph)

    expect(plan).toEqual({ rewrites: [], skipped: [] })
  })
})
