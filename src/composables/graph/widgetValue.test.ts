import { describe, expect, it, vi } from 'vitest'

import { useSetWidgetValue } from '@/composables/graph/widgetValue'
import { promotedInputWidget } from '@/core/graph/subgraph/promotedInputWidget'
import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { beginWidgetEdit } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'

vi.mock(import('@/scripts/app'))
vi.mock(import('@/services/litegraphService'))

describe('useSetWidgetValue', () => {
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

    const commitEdit = beginWidgetEdit(panelWidget())
    setWidgetValue(host, panelWidget(), 'ab')
    setWidgetValue(host, panelWidget(), 'abc')
    expect(onWidgetChanged).not.toHaveBeenCalled()
    commitEdit()

    expect(onWidgetChanged.mock.calls.map((call) => call.slice(0, 3))).toEqual([
      ['text', 'abc', 'a'],
    ])
  })
})
