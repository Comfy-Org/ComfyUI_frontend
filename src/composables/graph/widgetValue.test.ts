import { describe, expect, it, vi } from 'vitest'

import { useSetWidgetValue } from '@/composables/graph/widgetValue'
import { promotedInputWidget } from '@/core/graph/subgraph/promotedInputWidget'
import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { beginWidgetEdit } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { app } from '@/scripts/app'

vi.mock(import('@/scripts/app'))
vi.mock(import('@/services/litegraphService'))

describe('useSetWidgetValue', () => {
  it('reports a panel write to the node as an inline edit does', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Target')
    node.properties.bound = 20
    const callback = vi.fn()
    const steps = node.addWidget('number', 'steps', 20, callback, {
      property: 'bound',
    })
    const onWidgetChanged = vi.fn()
    node.onWidgetChanged = onWidgetChanged
    graph.add(node)
    const versionBefore = graph._version

    useSetWidgetValue()(node, steps, 30)

    expect(steps.value).toBe(30)
    expect(callback).toHaveBeenCalledExactlyOnceWith(
      30,
      app.canvas,
      node,
      undefined,
      undefined,
    )
    expect(onWidgetChanged).toHaveBeenCalledExactlyOnceWith(
      'steps',
      30,
      20,
      steps,
    )
    expect(graph._version).toBeGreaterThan(versionBefore)
    expect(node.properties.bound).toBe(30)
  })

  it('reports prompt editor typing to the node once, when the edit is committed', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Prompt')
    const prompt = node.addWidget('text', 'prompt', 'a', () => {})
    const onWidgetChanged = vi.fn()
    node.onWidgetChanged = onWidgetChanged
    graph.add(node)
    const setWidgetValue = useSetWidgetValue()

    const commitEdit = beginWidgetEdit(node, prompt)
    setWidgetValue(node, prompt, 'ab')
    setWidgetValue(node, prompt, 'abc')
    expect(onWidgetChanged).not.toHaveBeenCalled()
    commitEdit()

    expect(onWidgetChanged).toHaveBeenCalledExactlyOnceWith(
      'prompt',
      'abc',
      'a',
      prompt,
    )
  })

  it('holds an edit of a promoted subgraph input across the panel’s fresh widget objects', () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    const interior = new LGraphNode('Prompt')
    subgraph.add(interior)
    const input = interior.addInput('text', 'STRING')
    const interiorWidget = interior.addWidget('text', 'text', 'a', () => {})
    input.widget = { name: interiorWidget.name }
    promoteValueWidgetViaSubgraphInput(host, interior, interiorWidget)
    const onWidgetChanged = vi.fn()
    host.onWidgetChanged = onWidgetChanged
    const panelWidget = () => {
      const widget = promotedInputWidget(host.inputs[0])
      if (!widget) throw new Error('Expected a promoted widget')
      return widget
    }
    const setWidgetValue = useSetWidgetValue()

    const commitEdit = beginWidgetEdit(host, panelWidget())
    setWidgetValue(host, panelWidget(), 'ab')
    setWidgetValue(host, panelWidget(), 'abc')
    expect(onWidgetChanged).not.toHaveBeenCalled()
    commitEdit()

    expect(onWidgetChanged).toHaveBeenCalledOnce()
    expect(onWidgetChanged.mock.calls[0].slice(0, 3)).toEqual([
      'text',
      'abc',
      'a',
    ])
  })

  it('reports an edit to the widget that took its writes when the graph is reconfigured mid-edit', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Prompt')
    const before = node.addWidget('text', 'prompt', 'a', () => {})
    graph.add(node)
    const setWidgetValue = useSetWidgetValue()

    const commitEdit = beginWidgetEdit(node, before)
    setWidgetValue(node, before, 'ab')
    graph.remove(node)
    const replacement = new LGraphNode('Prompt')
    replacement.id = node.id
    const after = replacement.addWidget('text', 'prompt', 'ab', () => {})
    const onWidgetChanged = vi.fn()
    replacement.onWidgetChanged = onWidgetChanged
    graph.add(replacement)
    setWidgetValue(replacement, after, 'abc')
    expect(onWidgetChanged).not.toHaveBeenCalled()
    commitEdit()

    expect(onWidgetChanged).toHaveBeenCalledExactlyOnceWith(
      'prompt',
      'abc',
      'a',
      after,
    )
  })

  it('leaves a bound property the node never set unset', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Target')
    const steps = node.addWidget('number', 'steps', 20, () => {}, {
      property: 'bound',
    })
    graph.add(node)

    useSetWidgetValue()(node, steps, 30)

    expect(node.properties).not.toHaveProperty('bound')
  })
})
