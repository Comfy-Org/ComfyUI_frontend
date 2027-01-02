import { transformInputSpecV1ToV2 } from '@comfyorg/object-info-parser/migration'
import { reportError } from '@comfyorg/telemetry/reportError'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import {
  LGraph,
  LGraphEventMode,
  LGraphNode,
  LiteGraph,
} from '@/lib/litegraph/src/litegraph'
import { inputLink } from '@/lib/litegraph/src/node/slotLinks'
import { createTestSubgraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useLitegraphService } from '@/services/litegraphService'

import { planExpressionFold } from './expressionFold'
import { applyGraphRewrite } from './graphRewrite'
import { textFormatFold } from './textFormatFold'

vi.mock(import('@comfyorg/telemetry/reportError'))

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

function concatenateNodes(graph: LGraph) {
  return graph.nodes.filter((node) => node.type === 'StringConcatenate')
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
    expect(concatenateNodes(graph)).toEqual([])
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

  it('converts a node the next one reads twice on its own', () => {
    const graph = new LGraph()
    const repeated = concatenate(graph, textSource(graph, 'A'), 'x')
    concatenate(graph, repeated, repeated, ' ')

    const { applied } = foldAll(graph)

    expect(applied).toEqual([true, true])
    const formats = formatNodes(graph).map((node) =>
      describeFormat(graph, node),
    )
    expect(formats).toHaveLength(2)
    expect(formats).toEqual(
      expect.arrayContaining([
        { f_string: '{a}x', values: { 'values.a': 'A' } },
        { f_string: '{a} {a}', values: { 'values.a': 'Format Text' } },
      ]),
    )
  })

  it('converts a node created after the node that reads it twice', () => {
    const graph = new LGraph()
    const reader = concatenate(graph, 'p', 'q')
    const repeated = concatenate(graph, 'x', 'y')
    repeated.connect(0, reader, 0)
    repeated.connect(0, reader, 1)
    repeated.connect(0, textSink(graph), 0)

    const { applied } = foldAll(graph)

    expect(applied).toEqual([true, true])
    expect(concatenateNodes(graph)).toEqual([])
  })

  it('converts a node on its own when the template of the next one reads it twice', () => {
    const graph = new LGraph()
    const repeated = concatenate(graph, 'a', 'b')
    const reader = concatenate(graph, repeated, 'c')

    const plan = planExpressionFold(graph, graph.nodes, {
      ...textFormatFold,
      templates: {
        StringConcatenate: {
          template: {
            expression: '{string_a}{string_b}{string_a}',
            output: 'STRING',
          },
        },
      },
    })

    expect(plan.rewrites.map((rewrite) => rewrite.remove)).toEqual([
      [repeated],
      [reader],
    ])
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

  it('leaves a chain with more sources than Format Text has inputs unchanged, and reports every node in it', () => {
    const graph = new LGraph()
    const sources = Array.from({ length: 27 }, (_, index) =>
      textSource(graph, `Source ${index}`),
    )
    sources
      .slice(1)
      .reduce<LGraphNode>(
        (chain, source) => concatenate(graph, chain, source),
        sources[0],
      )
    const chain = concatenateNodes(graph)
    const before = titlesIn(graph)

    const { plan } = foldAll(graph)

    expect(plan.rewrites).toEqual([])
    expect(plan.skipped).toHaveLength(26)
    expect(plan.skipped).toEqual(
      expect.arrayContaining(
        chain.map((node) => ({ node, reason: 'tooManyInputs' })),
      ),
    )
    expect(titlesIn(graph)).toEqual(before)
  })

  it('reports every node of a chain when one of them holds a value Format Text cannot', () => {
    const graph = new LGraph()
    const first = concatenate(graph, 'a', 'b')
    const last = concatenate(graph, 'x', first)
    last.widgets![0].value = 7

    const { plan } = foldAll(graph)

    expect(plan.rewrites).toEqual([])
    expect(plan.skipped).toHaveLength(2)
    expect(plan.skipped).toEqual(
      expect.arrayContaining([
        { node: first, reason: 'unsupportedValue' },
        { node: last, reason: 'unsupportedValue' },
      ]),
    )
  })

  it.for([
    {
      loop: 'closed on itself',
      feedOutside: (_graph: LGraph, _nodes: LGraphNode[]) => {},
    },
    {
      loop: 'that also feeds another node',
      feedOutside: (graph: LGraph, [first]: LGraphNode[]) => {
        first.connect(0, textSink(graph), 0)
      },
    },
    {
      loop: 'whose nodes each also feed another node',
      feedOutside: (graph: LGraph, nodes: LGraphNode[]) => {
        for (const node of nodes) node.connect(0, textSink(graph), 0)
      },
    },
  ])(
    'leaves a loop $loop unchanged, and reports both nodes',
    ({ feedOutside }) => {
      const graph = new LGraph()
      const first = concatenate(graph, 'a', 'b')
      const second = concatenate(graph, first, 'c')
      second.connect(0, first, 0)
      feedOutside(graph, [first, second])

      const { plan } = foldAll(graph)

      expect(plan.rewrites).toEqual([])
      expect(plan.skipped).toHaveLength(2)
      expect(plan.skipped).toEqual(
        expect.arrayContaining([
          { node: first, reason: 'cycle' },
          { node: second, reason: 'cycle' },
        ]),
      )
    },
  )

  it('leaves a chosen node unchanged when its loop runs through a node of another type', () => {
    const graph = new LGraph()
    const relay = textSource(graph, 'Relay')
    relay.addInput('text', 'STRING')
    const node = concatenate(graph, relay, 'b')
    node.connect(0, relay, 0)

    const { plan } = foldAll(graph, [node])

    expect(plan.rewrites).toEqual([])
    expect(plan.skipped).toEqual([{ node, reason: 'cycle' }])
  })

  it('converts a node that reads a loop without being part of it', () => {
    const graph = new LGraph()
    const first = concatenate(graph, 'a', 'b')
    const second = concatenate(graph, first, 'c')
    second.connect(0, first, 0)
    first.connect(0, textSink(graph), 0)
    second.connect(0, textSink(graph), 0)
    const reader = concatenate(graph, second, 'd')
    reader.connect(0, textSink(graph), 0)

    const { plan, applied } = foldAll(graph)

    expect(applied).toEqual([true])
    expect(plan.skipped.map(({ node }) => node)).toEqual(
      expect.arrayContaining([first, second]),
    )
    expect(plan.skipped).toHaveLength(2)
    expect(concatenateNodes(graph)).toEqual([first, second])
    expect(
      formatNodes(graph).map((node) => describeFormat(graph, node)),
    ).toEqual([
      { f_string: '{a}d', values: { 'values.a': 'Concatenate Text' } },
    ])
  })

  it.for([
    {
      reason: 'locked',
      blocked: () => {
        const graph = new LGraph()
        const node = concatenate(graph, 'a', 'b')
        node.removable = false
        return { graph, node }
      },
    },
    {
      reason: 'floatingLink',
      blocked: () => {
        const graph = new LGraph()
        const node = concatenate(graph, 'a', 'b')
        const sink = textSink(graph)
        const link = node.connect(0, sink, 0)
        assert.exists(link)
        graph.createReroute([0, 0], link)
        sink.disconnectInput(0, true)
        return { graph, node }
      },
    },
    {
      reason: 'subgraphIO',
      blocked: () => {
        const graph = createTestSubgraph({
          inputs: [{ name: 'text', type: 'STRING' }],
        })
        const node = concatenate(graph, 'a', 'b')
        graph.inputNode.slots[0].connect(node.inputs[0], node)
        return { graph, node }
      },
    },
    {
      reason: 'virtualSource',
      blocked: () => {
        const graph = new LGraph()
        const source = textSource(graph, 'Primitive')
        source.isVirtualNode = true
        return { graph, node: concatenate(graph, source, 'b') }
      },
    },
    {
      reason: 'unsupportedValue',
      blocked: () => {
        const graph = new LGraph()
        const node = concatenate(graph, 'a', 'b')
        node.widgets![0].value = 7
        return { graph, node }
      },
    },
  ])(
    'leaves a node unchanged and reports it as $reason',
    ({ reason, blocked }) => {
      const { graph, node } = blocked()

      const { plan } = foldAll(graph)

      expect(plan.rewrites).toEqual([])
      expect(plan.skipped).toEqual([{ node, reason }])
    },
  )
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

  it('gives Format Text its next free input even when the source connection callback throws', () => {
    const graph = new LGraph()
    const source = textSource(graph, 'Subject')
    concatenate(graph, source, 'b')
    const failure = new Error('source extension failed')
    source.onConnectionsChange = () => {
      throw failure
    }

    const { applied } = foldAll(graph)

    expect(applied).toEqual([true])
    const [format] = formatNodes(graph)
    expect(format.inputs.map((input) => input.name)).toEqual([
      'values',
      'values.a',
      'values.b',
      'f_string',
    ])
    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure, {
      surface: 'graph',
      errorType: 'failure_notifying_graph_rewrite',
    })
  })

  it('leaves the graph unchanged when the add hook of the new node throws', () => {
    const graph = new LGraph()
    const node = concatenate(graph, 'a', 'b')
    const [rewrite] = planExpressionFold(
      graph,
      graph.nodes,
      textFormatFold,
    ).rewrites
    const failure = new Error('extension add hook failed')
    LiteGraph.registered_node_types.StringFormat.prototype.onAdded = () => {
      throw failure
    }

    const applied = applyGraphRewrite(graph, rewrite)

    expect(applied).toBe(false)
    expect(graph.nodes).toEqual([node])
    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure, {
      surface: 'graph',
      errorType: 'failure_adding_graph_rewrite_node',
    })
  })

  it('takes back a new node whose add hook refuses removal before it throws', () => {
    const graph = new LGraph()
    const node = concatenate(graph, 'a', 'b')
    const [rewrite] = planExpressionFold(
      graph,
      graph.nodes,
      textFormatFold,
    ).rewrites
    LiteGraph.registered_node_types.StringFormat.prototype.onAdded = function (
      this: LGraphNode,
    ) {
      this.ignore_remove = true
      throw new Error('extension add hook failed')
    }

    const applied = applyGraphRewrite(graph, rewrite)

    expect(applied).toBe(false)
    expect(graph.nodes).toEqual([node])
  })

  it('leaves the graph unchanged when a widget of the new node rejects its value', () => {
    const graph = new LGraph()
    const source = textSource(graph, 'Subject')
    const node = concatenate(graph, source, 'b')
    const sink = textSink(graph)
    node.connect(0, sink, 0)
    const [rewrite] = planExpressionFold(
      graph,
      graph.nodes,
      textFormatFold,
    ).rewrites
    const failure = new Error('extension widget setter failed')
    LiteGraph.registered_node_types.StringFormat.prototype.onNodeCreated =
      function (this: LGraphNode) {
        const widget = this.widgets?.find(({ name }) => name === 'f_string')
        assert.exists(widget)
        Object.defineProperty(widget, 'value', {
          set() {
            throw failure
          },
        })
      }

    const applied = applyGraphRewrite(graph, rewrite)

    expect(applied).toBe(false)
    expect(graph.nodes).toEqual([source, node, sink])
    expect(inputLink(graph, sink.id, 0)?.origin_id).toBe(node.id)
    expect(inputLink(graph, node.id, 0)?.origin_id).toBe(source.id)
    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure, {
      surface: 'graph',
      errorType: 'failure_setting_graph_rewrite_widget',
    })
  })

  it('removes the whole chain when a disconnection callback of one node throws', () => {
    const graph = new LGraph()
    const first = concatenate(graph, 'a', 'b')
    concatenate(graph, first, 'c')
    const failure = new Error('extension disconnection callback failed')
    first.onConnectionsChange = (_type, _slot, connected) => {
      if (!connected) throw failure
    }

    const { applied } = foldAll(graph)

    expect(applied).toEqual([true])
    expect(titlesIn(graph)).toEqual(['Format Text'])
    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure, {
      surface: 'graph',
      errorType: 'failure_removing_graph_rewrite_node',
    })
  })

  it('removes the rest of the chain when the removal hook of one node throws', () => {
    const graph = new LGraph()
    const first = concatenate(graph, 'a', 'b')
    const last = concatenate(graph, first, 'c')
    const failure = new Error('extension removal hook failed')
    last.onRemoved = () => {
      throw failure
    }

    const { applied } = foldAll(graph)

    expect(applied).toEqual([true])
    expect(titlesIn(graph)).toEqual(['Format Text'])
    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure, {
      surface: 'graph',
      errorType: 'failure_removing_graph_rewrite_node',
    })
  })
})
