import { transformInputSpecV1ToV2 } from '@comfyorg/object-info-parser/migration'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
} from 'vitest'

import {
  LGraph,
  LGraphEventMode,
  LGraphNode,
  LiteGraph,
} from '@/lib/litegraph/src/litegraph'
import { inputLink } from '@/lib/litegraph/src/node/slotLinks'
import { useLitegraphService } from '@/services/litegraphService'

import { planExpressionFold } from './expressionFold'
import { applyGraphRewrite } from './graphRewrite'
import { textFormatFold } from './textFormatFold'

const variableNames = 'abcdefghijklmnopqrstuvwxyz'.split('')

function addTextWidget(node: LGraphNode, name: string) {
  node.addWidget('text', name, '', () => {})
  node.addInput(name, 'STRING', { widget: { name } })
}

beforeEach(() => {
  LiteGraph.registerNodeType(
    'StringConcatenate',
    class extends LGraphNode {
      constructor() {
        super('Concatenate Text')
        for (const name of ['string_a', 'string_b', 'delimiter'])
          addTextWidget(this, name)
        this.addOutput('STRING', 'STRING')
      }
    },
  )
  LiteGraph.registerNodeType(
    'StringFormat',
    class extends LGraphNode {
      constructor() {
        super('Format Text')
        this.widgets = []
        useLitegraphService().addNodeInput(
          this,
          transformInputSpecV1ToV2(
            [
              'COMFY_AUTOGROW_V3',
              {
                template: {
                  input: { required: { value: ['*', {}] } },
                  names: variableNames,
                  min: 0,
                },
              },
            ],
            { name: 'values', isOptional: false },
          ),
        )
        addTextWidget(this, 'f_string')
        this.addOutput('STRING', 'STRING')
      }
    },
  )
})

function textSource(graph: LGraph, title: string) {
  const node = new LGraphNode(title)
  node.addOutput('STRING', 'STRING')
  graph.add(node)
  return node
}

function textSink(graph: LGraph) {
  const node = new LGraphNode('Sink')
  node.addInput('text', 'STRING')
  graph.add(node)
  return node
}

type Operand = LGraphNode | string

function concatenate(
  graph: LGraph,
  stringA: Operand,
  stringB: Operand,
  delimiter: Operand = '',
) {
  const node = LiteGraph.createNode('StringConcatenate')
  assert.exists(node)
  graph.add(node)
  for (const [slot, operand] of [stringA, stringB, delimiter].entries()) {
    if (typeof operand === 'string') node.widgets![slot].value = operand
    else operand.connect(0, node, slot)
  }
  return node
}

function foldAll(graph: LGraph, nodes: Iterable<LGraphNode> = graph.nodes) {
  const plan = planExpressionFold(graph, [...nodes], textFormatFold)
  const applied = plan.rewrites.map((rewrite) =>
    applyGraphRewrite(graph, rewrite),
  )
  return { plan, applied }
}

function formatNodes(graph: LGraph) {
  return graph.nodes.filter((node) => node.type === 'StringFormat')
}

function describeFormat(graph: LGraph, node: LGraphNode) {
  return {
    f_string: node.widgets?.find((widget) => widget.name === 'f_string')?.value,
    values: Object.fromEntries(
      node.inputs.flatMap((input, slot) => {
        const link = inputLink(graph, node.id, slot)
        const origin = link && graph.getNodeById(link.origin_id)
        return origin ? [[input.name, origin.title]] : []
      }),
    ),
  }
}

function titlesIn(graph: LGraph) {
  return graph.nodes.map((node) => node.title).sort()
}

describe('folding Concatenate Text chains into Format Text', () => {
  it('writes a chain as one format string in reading order, keeping every source and consumer link', () => {
    const graph = new LGraph()
    const [subject, style, artist] = ['Subject', 'Style', 'Artist'].map(
      (title) => textSource(graph, title),
    )
    const first = concatenate(graph, subject, style, ', ')
    const second = concatenate(graph, first, artist)
    const last = concatenate(graph, second, '{raw}', ' ')
    const sink = textSink(graph)
    const consumerLink = last.connect(0, sink, 0)
    assert.exists(consumerLink)

    const { applied } = foldAll(graph)

    expect(applied).toEqual([true])
    const [format] = formatNodes(graph)
    expect(describeFormat(graph, format)).toEqual({
      f_string: '{a}, {b}{c} {{raw}}',
      values: {
        'values.a': 'Subject',
        'values.b': 'Style',
        'values.c': 'Artist',
      },
    })
    expect(inputLink(graph, sink.id, 0)).toBe(consumerLink)
    expect(consumerLink.origin_id).toBe(format.id)
    expect(titlesIn(graph)).toEqual([
      'Artist',
      'Format Text',
      'Sink',
      'Style',
      'Subject',
    ])
  })

  it('folds the whole chain when asked about any node in it', () => {
    const graph = new LGraph()
    const first = concatenate(graph, textSource(graph, 'A'), 'x')
    concatenate(graph, first, 'y')

    const { applied } = foldAll(graph, [first])

    expect(applied).toEqual([true])
    expect(
      graph.nodes.filter((node) => node.type === 'StringConcatenate'),
    ).toEqual([])
  })

  it('gives a source used twice one input and a linked delimiter its own', () => {
    const graph = new LGraph()
    const word = textSource(graph, 'Word')
    const separator = textSource(graph, 'Separator')
    const doubled = concatenate(graph, word, word, separator)
    concatenate(graph, doubled, '!')

    foldAll(graph)

    expect(describeFormat(graph, formatNodes(graph)[0])).toEqual({
      f_string: '{a}{b}{a}!',
      values: { 'values.a': 'Word', 'values.b': 'Separator' },
    })
  })

  it('converts a node whose text is also used elsewhere on its own and keeps both of its consumers', () => {
    const graph = new LGraph()
    const shared = concatenate(graph, textSource(graph, 'A'), 'shared')
    const second = concatenate(graph, shared, 'x')
    concatenate(graph, second, 'y')
    const sink = textSink(graph)
    shared.connect(0, sink, 0)

    const { applied } = foldAll(graph)

    expect(applied).toEqual([true, true])
    const formats = formatNodes(graph).map((node) =>
      describeFormat(graph, node),
    )
    expect(formats).toHaveLength(2)
    expect(formats).toEqual(
      expect.arrayContaining([
        { f_string: '{a}shared', values: { 'values.a': 'A' } },
        { f_string: '{a}xy', values: { 'values.a': 'Format Text' } },
      ]),
    )
    const sinkLink = inputLink(graph, sink.id, 0)
    expect(graph.getNodeById(sinkLink?.origin_id)?.type).toBe('StringFormat')
  })

  it('converts a lone Concatenate Text node', () => {
    const graph = new LGraph()
    concatenate(graph, textSource(graph, 'A'), 'x', '-')

    const { applied } = foldAll(graph)

    expect(applied).toEqual([true])
    expect(titlesIn(graph)).toEqual(['A', 'Format Text'])
    expect(describeFormat(graph, formatNodes(graph)[0])).toEqual({
      f_string: '{a}-x',
      values: { 'values.a': 'A' },
    })
  })

  it('does not fold through a bypassed node, and reports it', () => {
    const graph = new LGraph()
    const first = concatenate(graph, 'a', 'b')
    const bypassed = concatenate(graph, first, 'c')
    bypassed.mode = LGraphEventMode.BYPASS
    const last = concatenate(graph, bypassed, 'd')

    const { plan } = foldAll(graph)

    expect(plan.skipped).toEqual([{ node: bypassed, reason: 'bypassed' }])
    expect(plan.rewrites.map((rewrite) => rewrite.remove)).toEqual([
      [first],
      [last],
    ])
    expect(graph.nodes).toContain(bypassed)
    expect(
      formatNodes(graph).map((node) => describeFormat(graph, node)),
    ).toEqual(
      expect.arrayContaining([
        { f_string: 'ab', values: {} },
        { f_string: '{a}d', values: { 'values.a': 'Concatenate Text' } },
      ]),
    )
  })

  it('leaves a chain with more sources than Format Text has inputs unchanged', () => {
    const graph = new LGraph()
    const sources = Array.from({ length: 27 }, (_, index) =>
      textSource(graph, `Source ${index}`),
    )
    const last = sources
      .slice(1)
      .reduce<LGraphNode>(
        (chain, source) => concatenate(graph, chain, source),
        sources[0],
      )
    const before = titlesIn(graph)

    const { plan } = foldAll(graph)

    expect(plan.rewrites).toEqual([])
    expect(plan.skipped).toEqual([{ node: last, reason: 'tooManyInputs' }])
    expect(titlesIn(graph)).toEqual(before)
  })
})

describe('applyGraphRewrite', () => {
  it('refuses a rewrite that would drop a link leaving the removed nodes', () => {
    const graph = new LGraph()
    const first = concatenate(graph, 'a', 'b')
    const last = concatenate(graph, first, 'c')
    const sink = textSink(graph)
    const consumerLink = last.connect(0, sink, 0)
    const [rewrite] = planExpressionFold(
      graph,
      graph.nodes,
      textFormatFold,
    ).rewrites

    const applied = applyGraphRewrite(graph, { ...rewrite, rewire: [] })

    expect(applied).toBe(false)
    expect(formatNodes(graph)).toEqual([])
    expect(inputLink(graph, sink.id, 0)).toBe(consumerLink)
    expect(consumerLink?.origin_id).toBe(last.id)
  })

  it('refuses a rewrite when the graph cannot hold another node', () => {
    const graph = new LGraph()
    const node = concatenate(graph, 'a', 'b')
    const [rewrite] = planExpressionFold(
      graph,
      graph.nodes,
      textFormatFold,
    ).rewrites
    const limit = LiteGraph.MAX_NUMBER_OF_NODES
    onTestFinished(() => {
      LiteGraph.MAX_NUMBER_OF_NODES = limit
    })
    LiteGraph.MAX_NUMBER_OF_NODES = graph.nodes.length

    const applied = applyGraphRewrite(graph, rewrite)

    expect(applied).toBe(false)
    expect(graph.nodes).toEqual([node])
  })
})
