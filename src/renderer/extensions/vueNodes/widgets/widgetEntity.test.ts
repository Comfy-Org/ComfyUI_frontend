import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import {
  createNodeExecutionId,
  createNodeLocatorId,
} from '@comfyorg/graph-model/nodeIdentification'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { reportError } from '@comfyorg/telemetry/reportError'
import { assert, describe, expect, it, vi } from 'vitest'
import { computed, nextTick, watchEffect } from 'vue'

import { IS_CONTROL_WIDGET } from '@/core/graph/widgets/controlWidgetMarker'
import { BaseWidget, LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
  setupComplexPromotionFixture,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import {
  setWidgetValue,
  widgetControl,
  widgetLinkedValue,
  widgetLive,
  widgetName,
  widgetNodeLocatorId,
  widgetOptions,
  widgetValue,
} from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { app } from '@/scripts/app'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

vi.mock(import('@/scripts/app'))
vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })

function nodeWithNumberWidget(graph: LGraph, title: string) {
  const node = new LGraphNode(title)
  node.addInput('steps', 'INT', { widget: { name: 'steps' } })
  node.addWidget('number', 'steps', 20, () => {}, { min: 1, max: 100 })
  graph.add(node)
  return node
}

describe('widgetEntity', () => {
  it('renders a widget whose input is linked as disabled, showing the value its source publishes', () => {
    const graph = new LGraph()
    vi.mocked(app).rootGraph = graph
    const source = new LGraphNode('PrimitiveInt')
    source.type = 'PrimitiveInt'
    source.addOutput('INT', 'INT')
    source.addWidget('number', 'value', 42, () => {})
    graph.add(source)
    const target = nodeWithNumberWidget(graph, 'Target')
    source.connect(0, target, 0)

    const id = widgetId(graph.id, target.id, 'steps')

    expect(widgetOptions(id)).toMatchObject({
      min: 1,
      max: 100,
      disabled: true,
    })
    expect(widgetLinkedValue(id)).toBe(42)
  })

  it('shows no linked value from a node that computes its output from its widget', () => {
    const graph = new LGraph()
    vi.mocked(app).rootGraph = graph
    const source = new LGraphNode('SamplingPercentToSigma')
    source.type = 'SamplingPercentToSigma'
    source.addOutput('sigma_value', 'FLOAT')
    source.addWidget('number', 'sampling_percent', 0.3, () => {})
    graph.add(source)
    const target = new LGraphNode('Target')
    target.addInput('sigma', 'FLOAT', { widget: { name: 'sigma' } })
    target.addWidget('number', 'sigma', 1, () => {})
    graph.add(target)
    source.connect(0, target, 0)

    expect(
      widgetLinkedValue(widgetId(graph.id, target.id, 'sigma')),
    ).toBeUndefined()
  })

  it('shows a text computed before running from a linked Primitive String', () => {
    const graph = new LGraph()
    vi.mocked(app).rootGraph = graph
    const primitive = new LGraphNode('PrimitiveString')
    primitive.type = 'PrimitiveString'
    primitive.addOutput('STRING', 'STRING')
    primitive.addWidget('text', 'value', 'cat', () => {})
    const concatenate = new LGraphNode('StringConcatenate')
    concatenate.type = 'StringConcatenate'
    concatenate.addInput('string_a', 'STRING', {
      widget: { name: 'string_a' },
    })
    concatenate.addWidget('text', 'string_a', '', () => {})
    concatenate.addWidget('text', 'string_b', 'dog', () => {})
    concatenate.addWidget('text', 'delimiter', ' & ', () => {})
    concatenate.addOutput('STRING', 'STRING')
    const target = new LGraphNode('CLIPTextEncode')
    target.addInput('text', 'STRING', { widget: { name: 'text' } })
    target.addWidget('text', 'text', '', () => {})
    graph.add(primitive)
    graph.add(concatenate)
    graph.add(target)
    primitive.connect(0, concatenate, 0)
    concatenate.connect(0, target, 0)

    expect(widgetLinkedValue(widgetId(graph.id, target.id, 'text'))).toBe(
      'cat & dog',
    )
  })

  it('ignores a live node that shares the node id of a widget from another graph', () => {
    const graph = new LGraph()
    vi.mocked(app).rootGraph = graph
    const source = new LGraphNode('Source')
    source.addOutput('value', 'INT')
    graph.add(source)
    const liveTarget = nodeWithNumberWidget(graph, 'Target')
    source.connect(0, liveTarget, 0)
    const otherGraphWidget = widgetId(new LGraph().id, liveTarget.id, 'steps')
    useWidgetValueStore().registerWidget(otherGraphWidget, {
      type: 'number',
      value: 5,
      options: { min: 0, max: 10 },
    })

    expect(widgetValue(otherGraphWidget)).toBe(5)
    expect(widgetOptions(otherGraphWidget)).toEqual({ min: 0, max: 10 })
    expect(widgetLinkedValue(otherGraphWidget)).toBeUndefined()
    expect(widgetLive(otherGraphWidget)).toBeUndefined()
  })

  it('locates a widget inside a subgraph by that subgraph', () => {
    const subgraph = createTestSubgraph()
    subgraph.rootGraph.subgraphs.set(subgraph.id, subgraph)
    vi.mocked(app).rootGraph = subgraph.rootGraph
    const interior = nodeWithNumberWidget(subgraph, 'Interior')

    expect(
      widgetNodeLocatorId(
        widgetId(subgraph.rootGraph.id, interior.id, 'steps'),
      ),
    ).toBe(createNodeLocatorId(subgraph.id, interior.id))
  })

  it("clears a subgraph widget's validation error when the view writes a value", () => {
    const subgraph = createTestSubgraph()
    const { rootGraph } = subgraph
    rootGraph.subgraphs.set(subgraph.id, subgraph)
    vi.mocked(app).rootGraph = rootGraph
    const subgraphNode = createTestSubgraphNode(subgraph)
    rootGraph.add(subgraphNode)
    const interior = nodeWithNumberWidget(subgraph, 'Interior')
    const executionId = createNodeExecutionId([subgraphNode.id, interior.id])
    const errors = useExecutionErrorStore()
    const rootId = toRootGraphId(rootGraph.id)
    errors.recordNodeErrors(rootId, {
      [executionId]: {
        errors: [
          {
            type: 'required_input_missing',
            message: 'steps is required',
            details: '',
            extra_info: { input_name: 'steps' },
          },
        ],
        class_type: 'Interior',
        dependent_outputs: [],
      },
    })
    expect(errors.nodeErrorsFor(rootId)?.[executionId]).toBeDefined()

    setWidgetValue(widgetId(rootGraph.id, interior.id, 'steps'), 50)

    expect(errors.nodeErrorsFor(rootId)?.[executionId]).toBeUndefined()
  })

  it('follows the source output when the widget input is relinked', () => {
    const graph = new LGraph()
    vi.mocked(app).rootGraph = graph
    const first = new LGraphNode('PrimitiveInt')
    first.type = 'PrimitiveInt'
    first.addOutput('INT', 'INT')
    first.addWidget('number', 'value', 7, () => {})
    const second = new LGraphNode('CustomCombo')
    second.type = 'CustomCombo'
    second.addOutput('STRING', 'STRING')
    second.addOutput('INDEX', 'INT')
    second.addWidget('combo', 'choice', 'd', () => {}, { values: [] })
    second.addWidget('text', 'option1', 'a', () => {})
    second.addWidget('text', 'option2', 'b', () => {})
    second.addWidget('text', 'option3', 'c', () => {})
    second.addWidget('text', 'option4', 'd', () => {})
    graph.add(first)
    graph.add(second)
    const target = nodeWithNumberWidget(graph, 'Target')
    const id = widgetId(graph.id, target.id, 'steps')
    first.connect(0, target, 0)
    const received = computed(() => widgetLinkedValue(id))
    expect(received.value).toBe(7)

    second.connect(1, target, 0)

    expect(received.value).toBe(3)

    target.disconnectInput(0)

    expect(received.value).toBeUndefined()
    expect(widgetOptions(id).disabled).toBeUndefined()
  })

  it('disables a widget whose input slot is added and linked after it rendered', () => {
    const graph = new LGraph()
    vi.mocked(app).rootGraph = graph
    const source = new LGraphNode('Source')
    source.addOutput('value', 'INT')
    graph.add(source)
    const target = new LGraphNode('Target')
    target.addWidget('number', 'steps', 20, () => {}, { min: 1, max: 100 })
    graph.add(target)
    const id = widgetId(graph.id, target.id, 'steps')
    const disabled = computed(() => widgetOptions(id).disabled)
    expect(disabled.value).toBeUndefined()

    target.addInput('steps', 'INT', { widget: { name: 'steps' } })
    source.connect(0, target, 0)

    expect(disabled.value).toBe(true)
  })

  it('reads and writes the control mode of the linked control widget', () => {
    const graph = new LGraph()
    vi.mocked(app).rootGraph = graph
    const node = nodeWithNumberWidget(graph, 'Sampler')
    const control = node.addWidget(
      'combo',
      'control_after_generate',
      'fixed',
      () => {},
      {
        values: ['fixed', 'increment', 'decrement', 'randomize'],
      },
    )
    Object.assign(control, { [IS_CONTROL_WIDGET]: true })
    const seed = node.widgets?.[0]
    assert.exists(seed)
    seed.linkedWidgets = [control]
    const id = widgetId(graph.id, node.id, 'steps')

    expect(widgetControl(id)?.value).toBe('fixed')

    widgetControl(id)?.update('increment')

    expect(control.value).toBe('increment')
    expect(widgetControl(id)?.value).toBe('increment')
  })

  it('finds the control widget when the node joins the graph after its widgets are linked', () => {
    const graph = new LGraph()
    vi.mocked(app).rootGraph = graph
    const node = new LGraphNode('Sampler')
    const seed = node.addWidget('number', 'seed', 0, () => {}, {})
    const control = node.addWidget(
      'combo',
      'control_after_generate',
      'increment',
      () => {},
      { values: ['fixed', 'increment', 'decrement', 'randomize'] },
    )
    Object.assign(control, { [IS_CONTROL_WIDGET]: true })
    seed.linkedWidgets = [control]
    graph.add(node)

    expect(widgetControl(widgetId(graph.id, node.id, 'seed'))?.value).toBe(
      'increment',
    )
  })

  it('writes a value through to the live widget and its callback', () => {
    const graph = new LGraph()
    vi.mocked(app).rootGraph = graph
    const node = new LGraphNode('Target')
    const callback = vi.fn()
    const steps = node.addWidget('number', 'steps', 20, callback, {
      min: 1,
      max: 100,
    })
    graph.add(node)
    const id = widgetId(graph.id, node.id, 'steps')

    setWidgetValue(id, 42)

    expect(widgetValue(id)).toBe(42)
    expect(steps.value).toBe(42)
    expect(callback).toHaveBeenCalledWith(42, app.canvas, node)
  })

  it('shows combo options a sibling widget callback replaced in place', async () => {
    const graph = new LGraph()
    vi.mocked(app).rootGraph = graph
    const node = new LGraphNode('Sampler')
    const sampler = node.addWidget('combo', 'sampler_name', 'euler', () => {}, {
      values: ['euler'],
    })
    const steps = node.addWidget(
      'number',
      'steps',
      20,
      () => {
        sampler.options.values = ['euler', 'heun']
      },
      { min: 1, max: 100 },
    )
    graph.add(node)
    assert(steps instanceof BaseWidget)
    const samplerOptions = computed(() =>
      widgetOptions(widgetId(graph.id, node.id, 'sampler_name')),
    )
    const rendered: unknown[] = []
    watchEffect(() => rendered.push(samplerOptions.value.values))

    steps.setValue(25)
    await nextTick()

    expect(rendered).toEqual([['euler'], ['euler', 'heun']])
  })

  it('locates a promoted host widget by the interior node it edits', () => {
    const { graph, subgraph, hostNode } = setupComplexPromotionFixture()
    vi.mocked(app).rootGraph = graph
    const id = hostNode.widgets[0]?.widgetId ?? hostNode.inputs[0]?.widgetId
    assert.exists(id)

    expect(widgetNodeLocatorId(id)).toBe(
      createNodeLocatorId(subgraph.id, toNodeId(20)),
    )
  })

  it('returns an empty name instead of throwing for an id that does not parse, reporting once', () => {
    const graph = new LGraph()
    vi.mocked(app).rootGraph = graph
    const node = new LGraphNode('Extension')
    node.addWidget('button', '', '', () => {})
    graph.add(node)

    const id = widgetId(graph.id, node.id, '')

    expect(widgetName(id)).toBe('')
    expect(widgetName(id)).toBe('')
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'invalid_widget_id_in_widget_name',
        sentryMode: 'once_per_page',
      }),
    )
  })

  it('falls back to the name in a parseable id', () => {
    const graph = new LGraph()
    vi.mocked(app).rootGraph = graph

    expect(widgetName(widgetId(graph.id, toNodeId(99), 'seed'))).toBe('seed')
  })
})
