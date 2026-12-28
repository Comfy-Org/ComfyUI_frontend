import { LGraphNode } from '@comfyorg/litegraph/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@comfyorg/litegraph/subgraph/__fixtures__/subgraphHelpers'
import {
  promotedInputWidget,
  promotedInputWidgets,
} from '@comfyorg/litegraph/subgraph/promotion/promotedInputWidget'
import { assert, describe, expect, it, vi } from 'vitest'

import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'

vi.mock(import('@/services/litegraphService'))

describe('promoted subgraph widget options reassignment', () => {
  // https://comfy-org.sentry.io/issues/FRONTEND-80
  it('replaces options through the app-layer projection', () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)

    const interior = new LGraphNode('SourceNode')
    subgraph.add(interior)
    const input = interior.addInput('text', 'STRING')
    const interiorWidget = interior.addWidget('text', 'text', 'hello', () => {})
    input.widget = { name: interiorWidget.name }

    expect(
      promoteValueWidgetViaSubgraphInput(host, interior, interiorWidget).ok,
    ).toBe(true)

    const promotedWidget = promotedInputWidget(host.inputs[0])
    expect(promotedWidget?.name).toBe('text')
    assert.exists(promotedWidget, 'Expected promoted widget')

    promotedWidget.options = { min: 0 }
    promotedWidget.options = { multiline: true }

    expect(promotedWidget.options).toEqual({ multiline: true })
  })
})

describe('promotedInputWidgets', () => {
  it('keeps promoted widgets that are hidden from the properties panel', () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)

    const interior = new LGraphNode('Painter')
    subgraph.add(interior)
    const input = interior.addInput('mask', 'PAINTER')
    const painter = interior.addWidget('painter', 'mask', '', null, {
      hideInPanel: true,
    })
    input.widget = { name: painter.name }
    expect(promoteValueWidgetViaSubgraphInput(host, interior, painter).ok).toBe(
      true,
    )

    expect(promotedInputWidgets(host).map(({ name }) => name)).toEqual(['mask'])
  })
})
