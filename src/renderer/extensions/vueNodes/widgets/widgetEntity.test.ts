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
import { registerLiveWidget } from '@/renderer/extensions/vueNodes/widgets/components/widgetTestUtils'
import {
  beginWidgetValueEdit,
  setWidgetValue,
  widgetControl,
  widgetLinkedUpstream,
  widgetLive,
  widgetNodeLocatorId,
  widgetOptions,
  widgetValue,
} from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { app } from '@/scripts/app'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

vi.mock(import('@/scripts/app'))

const BOX = {
  x: 0,
  y: 0,
  width: 8,
  height: 8,
  metadata: { type: 'obj' as const, text: '', desc: '', palette: [] },
}

type LiveWidget = ReturnType<typeof registerLiveWidget>

function nodeWithNumberWidget(graph: LGraph, title: string) {
  const node = new LGraphNode(title)
  node.addInput('steps', 'INT', { widget: { name: 'steps' } })
  node.addWidget('number', 'steps', 20, () => {}, { min: 1, max: 100 })
  graph.add(node)
  return node
}

describe('widgetEntity', () => {
  it('renders a widget whose input is linked as disabled, naming its upstream node', () => {
    const graph = new LGraph()
    vi.mocked(app).rootGraph = graph
    const source = new LGraphNode('Source')
    source.addOutput('value', 'INT')
    graph.add(source)
    const target = nodeWithNumberWidget(graph, 'Target')
    source.connect(0, target, 0)

    const id = widgetId(graph.id, target.id, 'steps')

    expect(widgetOptions(id)).toMatchObject({
      min: 1,
      max: 100,
      disabled: true,
    })
    expect(widgetLinkedUpstream(id)).toEqual({
      nodeId: source.id,
      outputName: 'value',
    })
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
    expect(widgetLinkedUpstream(otherGraphWidget)).toBeUndefined()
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

  it('follows the upstream node when the widget input is relinked', () => {
    const graph = new LGraph()
    vi.mocked(app).rootGraph = graph
    const first = new LGraphNode('First')
    first.addOutput('seed', 'INT')
    const second = new LGraphNode('Second')
    second.addOutput('ignored', 'FLOAT')
    second.addOutput('count', 'INT')
    graph.add(first)
    graph.add(second)
    const target = nodeWithNumberWidget(graph, 'Target')
    const id = widgetId(graph.id, target.id, 'steps')
    first.connect(0, target, 0)
    const upstream = computed(() => widgetLinkedUpstream(id))
    expect(upstream.value).toEqual({ nodeId: first.id, outputName: 'seed' })

    second.connect(1, target, 0)

    expect(upstream.value).toEqual({ nodeId: second.id, outputName: 'count' })

    target.disconnectInput(0)

    expect(upstream.value).toBeUndefined()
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
    const onWidgetChanged = vi.fn()
    node.onWidgetChanged = onWidgetChanged
    const id = widgetId(graph.id, node.id, 'steps')

    expect(widgetControl(id)?.value).toBe('fixed')

    widgetControl(id)?.update('increment')

    expect(control.value).toBe('increment')
    expect(widgetControl(id)?.value).toBe('increment')
    expect(onWidgetChanged).toHaveBeenCalledExactlyOnceWith(
      'control_after_generate',
      'increment',
      'fixed',
      control,
    )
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
    expect(callback).toHaveBeenCalledWith(
      42,
      app.canvas,
      node,
      undefined,
      undefined,
    )
  })

  it('calls the callback on every write but reports only a changed value to the node', () => {
    const callback = vi.fn()
    const { id, reported } = registerLiveWidget(app, (node) =>
      node.addWidget('boundingboxes', 'boxes', [BOX], callback),
    )

    setWidgetValue(id, [{ ...BOX }])
    setWidgetValue(id, [{ ...BOX, width: 16 }])

    expect(callback).toHaveBeenCalledTimes(2)
    expect(reported()).toEqual([['boxes', [{ ...BOX, width: 16 }], [BOX]]])
  })

  it('contains failing extension hooks on writes, edits and commits, reporting each hook once per node', () => {
    const { node, id, onWidgetChanged } = registerLiveWidget(app, (node) => {
      node.properties.bound = 'a'
      return node.addWidget(
        'text',
        'prompt',
        'a',
        () => {
          throw new Error('callback')
        },
        { property: 'bound' },
      )
    })
    node.onPropertyChanged = () => {
      throw new Error('setProperty')
    }
    onWidgetChanged.mockImplementation(() => {
      throw new Error('onWidgetChanged')
    })

    setWidgetValue(id, 'b')
    const commitEdit = beginWidgetValueEdit(id)
    setWidgetValue(id, 'c')
    commitEdit()
    setWidgetValue(id, 'd')

    expect(onWidgetChanged).toHaveBeenCalledTimes(3)
    expect(console.error).toHaveBeenCalledTimes(6)
    expect(
      vi
        .mocked(reportError)
        .mock.calls.map(([, options]) => options.context?.hook),
    ).toEqual(['setProperty', 'callback', 'onWidgetChanged'])
  })

  it('holds a text edit’s report until each commit of each editor, then reports writes directly', () => {
    const callback = vi.fn()
    const { graph, id, reported } = registerLiveWidget(app, (node) =>
      node.addWidget('text', 'prompt', 'a', callback),
    )
    const versionBefore = graph._version

    const commitInline = beginWidgetValueEdit(id)
    const commitDialog = beginWidgetValueEdit(id)
    setWidgetValue(id, 'ab')
    setWidgetValue(id, 'a')
    commitDialog()
    commitDialog()
    expect(graph._version).toBe(versionBefore)
    setWidgetValue(id, 'ab')
    setWidgetValue(id, 'abc')
    commitInline({ keepEditing: true })
    setWidgetValue(id, 'abcd')
    setWidgetValue(id, 'abcde')
    commitInline()
    setWidgetValue(id, 'x')

    expect(callback).toHaveBeenCalledTimes(7)
    expect(reported()).toEqual([
      ['prompt', 'abc', 'a'],
      ['prompt', 'abcde', 'abc'],
      ['prompt', 'x', 'abcde'],
    ])
  })

  it.for([
    {
      edit: 'outlives its node',
      during: ({ id, graph, node }: LiveWidget) => {
        setWidgetValue(id, 'ab')
        graph.remove(node)
      },
    },
    {
      edit: 'had its value replaced by another writer',
      during: ({ id, widget }: LiveWidget) => {
        setWidgetValue(id, 'ab')
        widget.value = 'remote'
      },
    },
  ])('reports nothing when a committed text edit $edit', ({ during }) => {
    const live = registerLiveWidget(app)

    const commitEdit = beginWidgetValueEdit(live.id)
    during(live)
    commitEdit()

    expect(live.onWidgetChanged).not.toHaveBeenCalled()
  })

  it('reports an edit to the widget that took its latest write when the node is replaced mid-edit', () => {
    const { graph, node, id } = registerLiveWidget(app)

    const commitEdit = beginWidgetValueEdit(id)
    setWidgetValue(id, 'ab')
    graph.remove(node)
    const replacement = new LGraphNode('Target')
    replacement.id = node.id
    const after = replacement.addWidget('text', 'prompt', 'ab', () => {})
    replacement.onWidgetChanged = vi.fn()
    graph.add(replacement)
    setWidgetValue(id, 'abc')
    commitEdit()

    expect(replacement.onWidgetChanged).toHaveBeenCalledExactlyOnceWith(
      'prompt',
      'abc',
      'a',
      after,
    )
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
})
