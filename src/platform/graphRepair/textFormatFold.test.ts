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
import type { RewriteNode } from './graphRewrite'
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
  it('refuses an input redirect without displacing its incumbent link', () => {
    const graph = new LGraph()
    const source = textSource(graph, 'Requested')
    const incumbent = textSource(graph, 'Incumbent')
    const target = textSink(graph)
    target.addInput('other', 'STRING')
    const original = incumbent.connect(0, target, 1)
    target.onBeforeConnectInput = () => 1

    expect(
      applyGraphRewrite(graph, {
        remove: [],
        nodes: [],
        connect: [
          {
            from: { node: source, slot: source.outputs[0] },
            to: { node: target, slot: target.inputs[0] },
          },
        ],
      }),
    ).toBe(false)
    expect(inputLink(graph, target.id, 0)).toBeUndefined()
    expect(inputLink(graph, target.id, 1)).toBe(original)
    expect(graph.links.size).toBe(1)
  })

  it('preserves a connection installed by admission instead of implicitly replacing it', () => {
    const graph = new LGraph()
    const source = textSource(graph, 'Requested')
    const incumbent = textSource(graph, 'Admission source')
    const target = textSink(graph)
    target.onConnectInput = vi
      .fn(() => true)
      .mockImplementationOnce(() => {
        incumbent.connect(0, target, 0)
        return true
      })

    expect(
      applyGraphRewrite(graph, {
        remove: [],
        nodes: [],
        connect: [
          {
            from: { node: source, slot: source.outputs[0] },
            to: { node: target, slot: target.inputs[0] },
          },
        ],
      }),
    ).toBe(false)
    expect(inputLink(graph, target.id, 0)?.origin_id).toBe(incumbent.id)
    expect(graph.links.size).toBe(1)
  })

  it('does not displace a surviving single-link event output', () => {
    const graph = new LGraph()
    const source = new LGraphNode('Events')
    source.addOutput('event', LiteGraph.EVENT)
    graph.add(source)
    const incumbent = new LGraphNode('Incumbent')
    incumbent.addInput('event', LiteGraph.ACTION)
    graph.add(incumbent)
    const target = new LGraphNode('Requested')
    target.addInput('event', LiteGraph.ACTION)
    graph.add(target)
    const original = source.connect(0, incumbent, 0)
    const previous = LiteGraph.allow_multi_output_for_events
    onTestFinished(() => {
      LiteGraph.allow_multi_output_for_events = previous
    })
    LiteGraph.allow_multi_output_for_events = false

    expect(
      applyGraphRewrite(graph, {
        remove: [],
        nodes: [],
        connect: [
          {
            from: { node: source, slot: source.outputs[0] },
            to: { node: target, slot: target.inputs[0] },
          },
        ],
      }),
    ).toBe(false)
    expect(inputLink(graph, incumbent.id, 0)).toBe(original)
    expect(inputLink(graph, target.id, 0)).toBeUndefined()
    expect(graph.links.size).toBe(1)
  })

  it('clears both surviving observers during rollback even if one throws', () => {
    const graph = new LGraph()
    const first = textSource(graph, 'First')
    const second = textSource(graph, 'Second')
    const firstSink = textSink(graph)
    const secondSink = textSink(graph)
    const connected = { source: false, target: false }
    first.onConnectionsChange = (_type, _slot, value) => {
      connected.source = value
      if (!value) throw new Error('disconnect observer failed')
    }
    firstSink.onConnectionsChange = (_type, _slot, value) => {
      connected.target = value
    }
    second.onConnectOutput = () => false

    expect(
      applyGraphRewrite(graph, {
        remove: [],
        nodes: [],
        connect: [
          {
            from: { node: first, slot: first.outputs[0] },
            to: { node: firstSink, slot: firstSink.inputs[0] },
          },
          {
            from: { node: second, slot: second.outputs[0] },
            to: { node: secondSink, slot: secondSink.inputs[0] },
          },
        ],
      }),
    ).toBe(false)
    expect(connected).toEqual({ source: false, target: false })
    expect(graph.links.size).toBe(0)
  })

  it.for([
    { name: 'incompatible type', type: 'INT', accepts: true },
    { name: 'connection veto', type: 'STRING', accepts: false },
  ])(
    'refuses a retained link at a surviving input with $name',
    ({ type, accepts }) => {
      const graph = new LGraph()
      const source = textSource(graph, 'Source')
      const old = concatenate(graph, source, 'tail')
      const target = new LGraphNode('Survivor')
      const slot = target.addInput('value', type)
      target.onConnectInput = () => accepts
      graph.add(target)
      const original = inputLink(graph, old.id, 0)

      expect(
        applyGraphRewrite(graph, {
          remove: [old],
          nodes: [],
          inputs: [
            {
              from: { node: old, slot: old.inputs[0] },
              to: { node: target, slot },
            },
          ],
        }),
      ).toBe(false)
      expect(graph.getNodeById(old.id)).toBe(old)
      expect(inputLink(graph, old.id, 0)).toBe(original)
      expect(inputLink(graph, target.id, 0)).toBeUndefined()
    },
  )

  it('refuses same-ID replacement input drops before transferring ownership', () => {
    const graph = new LGraph()
    const source = textSource(graph, 'Source')
    const old = concatenate(graph, source, 'tail')
    const original = inputLink(graph, old.id, 0)

    expect(
      applyGraphRewrite(graph, {
        remove: [],
        nodes: [{ type: 'StringConcatenate', replaces: old, widgets: {} }],
        inputs: [{ from: { node: old, slot: old.inputs[0] }, to: null }],
      }),
    ).toBe(false)
    expect(graph.getNodeById(old.id)).toBe(old)
    expect(inputLink(graph, old.id, 0)).toBe(original)
  })

  it('refuses to implicitly consume a same-ID replacement self-link', () => {
    const graph = new LGraph()
    const old = concatenate(graph, 'left', 'right')
    const original = old.connectSlots(
      old.outputs[0],
      old,
      old.inputs[0],
      undefined,
    )
    assert.exists(original)
    LiteGraph.registerNodeType('NoPorts', class extends LGraphNode {})

    expect(
      applyGraphRewrite(graph, {
        remove: [],
        nodes: [{ type: 'NoPorts', replaces: old, widgets: {} }],
      }),
    ).toBe(false)
    expect(graph.getNodeById(old.id)).toBe(old)
    expect(inputLink(graph, old.id, 0)).toBe(original)
  })

  it('notifies a same-ID replacement input once for its retained link', () => {
    const graph = new LGraph()
    const source = textSource(graph, 'Source')
    const old = concatenate(graph, source, 'tail')
    const connected = vi.fn()
    LiteGraph.registerNodeType(
      'InputObserver',
      class extends LGraphNode {
        constructor() {
          super('Input observer')
          this.addInput('text', 'STRING')
          this.onConnectionsChange = connected
        }
      },
    )
    const replacement: RewriteNode = {
      type: 'InputObserver',
      replaces: old,
      widgets: {},
    }
    const original = inputLink(graph, old.id, 0)

    expect(
      applyGraphRewrite(graph, {
        remove: [],
        nodes: [replacement],
        inputs: [
          {
            from: { node: old, slot: old.inputs[0] },
            to: { node: replacement, input: 'text' },
          },
        ],
      }),
    ).toBe(true)
    expect(inputLink(graph, old.id, 0)).toBe(original)
    expect(connected).toHaveBeenCalledTimes(1)
  })

  it.for([
    { name: 'rounding prevents progress', x: 2 ** 60, width: 100 },
    {
      name: 'placement overflows',
      x: Number.MAX_VALUE,
      width: Number.MAX_VALUE,
    },
  ])('refuses automatic placement when $name', ({ x, width }) => {
    const graph = new LGraph()
    const old = concatenate(graph, 'left', 'right')
    old.pos = [x, 200]
    const survivor = textSink(graph)
    survivor.pos = [x, 200]
    survivor.size = [width, 100]

    expect(
      applyGraphRewrite(graph, {
        remove: [old],
        nodes: [{ type: 'StringFormat', widgets: {} }],
      }),
    ).toBe(false)
    expect(graph.nodes).toEqual([old, survivor])
    expect([...survivor.pos]).toEqual([x, 200])
  })

  it.for([
    { accepts: true, linkCount: 2 },
    { accepts: false, linkCount: 0 },
  ])(
    'connects surviving ports without leaving partial links when acceptance is $accepts',
    ({ accepts, linkCount }) => {
      const graph = new LGraph()
      const first = textSource(graph, 'First')
      const second = textSource(graph, 'Second')
      const firstSink = textSink(graph)
      const secondSink = textSink(graph)
      second.onConnectOutput = () => accepts

      expect(
        applyGraphRewrite(graph, {
          remove: [],
          nodes: [],
          connect: [
            {
              from: { node: first, slot: first.outputs[0] },
              to: { node: firstSink, slot: firstSink.inputs[0] },
            },
            {
              from: { node: second, slot: second.outputs[0] },
              to: { node: secondSink, slot: secondSink.inputs[0] },
            },
          ],
        }),
      ).toBe(accepts)

      expect(graph.links.size).toBe(linkCount)
      expect(graph.nodes).toEqual([first, second, firstSink, secondSink])
    },
  )

  it('bypasses a removed node onto a surviving source and preserves its fan-out links', () => {
    const graph = new LGraph()
    const source = textSource(graph, 'Subject')
    const old = concatenate(graph, source, 'tail')
    const first = textSink(graph)
    const second = textSink(graph)
    const firstLink = old.connect(0, first, 0)
    const secondLink = old.connect(0, second, 0)

    expect(
      applyGraphRewrite(graph, {
        remove: [old],
        nodes: [],
        inputs: [{ from: { node: old, slot: old.inputs[0] }, to: null }],
        outputs: [
          {
            from: { node: old, slot: old.outputs[0] },
            to: { node: source, slot: source.outputs[0] },
          },
        ],
      }),
    ).toBe(true)

    expect(graph.nodes).toEqual([source, first, second])
    expect(inputLink(graph, first.id, 0)).toBe(firstLink)
    expect(inputLink(graph, second.id, 0)).toBe(secondLink)
    expect(firstLink?.origin_id).toBe(source.id)
    expect(secondLink?.origin_id).toBe(source.id)
  })

  it('moves an incoming link to a surviving input after its slot index changes', () => {
    const graph = new LGraph()
    const source = textSource(graph, 'Subject')
    const old = concatenate(graph, source, 'tail')
    const survivor = new LGraphNode('Survivor')
    survivor.addInput('unused', 'STRING')
    const slot = survivor.addInput('text', 'STRING')
    graph.add(survivor)
    const incoming = inputLink(graph, old.id, 0)
    survivor.removeInput(0)

    expect(
      applyGraphRewrite(graph, {
        remove: [old],
        nodes: [],
        inputs: [
          {
            from: { node: old, slot: old.inputs[0] },
            to: { node: survivor, slot },
          },
        ],
      }),
    ).toBe(true)

    expect(inputLink(graph, survivor.id, 0)).toBe(incoming)
    expect(incoming?.target_id).toBe(survivor.id)
    expect(incoming?.target_slot).toBe(0)
  })

  it('refuses surviving endpoints in another graph without changing either graph', () => {
    const graph = new LGraph()
    const other = new LGraph()
    const source = textSource(other, 'Elsewhere')
    const old = concatenate(graph, 'left', 'right')
    const sink = textSink(graph)
    const link = old.connect(0, sink, 0)

    expect(
      applyGraphRewrite(graph, {
        remove: [old],
        nodes: [],
        outputs: [
          {
            from: { node: old, slot: old.outputs[0] },
            to: { node: source, slot: source.outputs[0] },
          },
        ],
      }),
    ).toBe(false)

    expect(graph.nodes).toEqual([old, sink])
    expect(other.nodes).toEqual([source])
    expect(inputLink(graph, sink.id, 0)).toBe(link)
  })

  it('replaces a multi-node region while retaining a link mapped at both ends', () => {
    const graph = new LGraph()
    const source = textSource(graph, 'Subject')
    const first = concatenate(graph, source, 'left', '|')
    const last = concatenate(graph, first, 'right', '/')
    const firstSink = textSink(graph)
    const lastSink = textSink(graph)
    const firstConsumer = first.connect(0, firstSink, 0)
    const lastConsumer = last.connect(0, lastSink, 0)
    const internal = inputLink(graph, last.id, 0)
    const incoming = inputLink(graph, first.id, 0)
    const firstSpec: RewriteNode = {
      type: 'StringFormat',
      widgets: { f_string: '{a}|left' },
    }
    const lastSpec: RewriteNode = {
      type: 'StringFormat',
      widgets: { f_string: '{a}/right' },
    }

    expect(
      applyGraphRewrite(graph, {
        remove: [first, last],
        nodes: [firstSpec, lastSpec],
        inputs: [
          {
            from: { node: first, slot: first.inputs[0] },
            to: { node: firstSpec, input: 'values.a' },
          },
          {
            from: { node: last, slot: last.inputs[0] },
            to: { node: lastSpec, input: 'values.a' },
          },
        ],
        outputs: [
          {
            from: { node: first, slot: first.outputs[0] },
            to: { node: firstSpec, output: 'STRING' },
          },
          {
            from: { node: last, slot: last.outputs[0] },
            to: { node: lastSpec, output: 'STRING' },
          },
        ],
      }),
    ).toBe(true)

    const [newFirst, newLast] = formatNodes(graph)
    expect(
      formatNodes(graph).map((node) => describeFormat(graph, node)),
    ).toEqual([
      { f_string: '{a}|left', values: { 'values.a': 'Subject' } },
      { f_string: '{a}/right', values: { 'values.a': 'Format Text' } },
    ])
    expect(concatenateNodes(graph)).toEqual([])
    expect(inputLink(graph, firstSink.id, 0)).toBe(firstConsumer)
    expect(inputLink(graph, lastSink.id, 0)).toBe(lastConsumer)
    expect(inputLink(graph, newFirst.id, 1)).toBe(incoming)
    expect(inputLink(graph, newLast.id, 1)).toBe(internal)
    expect(internal?.origin_id).toBe(newFirst.id)
    expect(internal?.target_id).toBe(newLast.id)
  })

  it('refuses a rewrite that would discard an unmapped incoming link', () => {
    const graph = new LGraph()
    const source = textSource(graph, 'Subject')
    const old = concatenate(graph, source, 'tail')
    const incoming = inputLink(graph, old.id, 0)
    const [rewrite] = planExpressionFold(graph, [old], textFormatFold).rewrites

    expect(applyGraphRewrite(graph, { ...rewrite, inputs: [] })).toBe(false)

    expect(graph.nodes).toEqual([source, old])
    expect(inputLink(graph, old.id, 0)).toBe(incoming)
  })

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

    const applied = applyGraphRewrite(graph, { ...rewrite, outputs: [] })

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
    const last = concatenate(graph, first, 'c')
    const failure = new Error('extension disconnection callback failed')
    first.onConnectionsChange = (_type, _slot, connected) => {
      if (!connected) throw failure
    }

    const { applied } = foldAll(graph)

    expect(applied).toEqual([true])
    expect(titlesIn(graph)).toEqual(['Format Text'])
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ errors: [failure] }),
      {
        surface: 'graph',
        errorType: 'failure_removing_graph_node',
        context: { nodeId: last.id },
      },
    )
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
