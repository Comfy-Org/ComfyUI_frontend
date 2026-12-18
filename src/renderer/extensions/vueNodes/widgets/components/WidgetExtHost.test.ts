import { fromPartial } from '@total-typescript/shoehorn'
import { render } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'

import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { WidgetBinding } from '@/platform/extApi/types'
import { getExtWidgetType } from '@/platform/extApi/registryAccess'
import { idOf } from '@/platform/nodeApi/shared/identities'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { widgetType } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'

import WidgetExtHost from './WidgetExtHost.vue'

vi.mock(import('@/platform/extApi/registryAccess'), { spy: true })
vi.mock(import('@/renderer/extensions/vueNodes/widgets/widgetEntity'), {
  spy: true
})

function graphWithNode() {
  const graph = new LGraph()
  const node = new LGraphNode('Host')
  graph.add(node)
  useCanvasStore().currentGraph = graph
  const renderWidget = vi.fn()
  vi.mocked(widgetType).mockReturnValue('PackWidget')
  vi.mocked(getExtWidgetType).mockReturnValue(
    fromPartial({ packId: 'pack', definition: { render: renderWidget } })
  )
  return { graph, node, renderWidget }
}

describe('the pack widget host', () => {
  it('binds the widget to the node id from the identity table', () => {
    const { graph, node, renderWidget } = graphWithNode()

    render(WidgetExtHost, {
      props: {
        widgetId: widgetId(graph.id, node.id, 'packWidget'),
        nodeId: node.id
      }
    })

    const binding: WidgetBinding = renderWidget.mock.calls[0][1]
    expect(binding.nodeId).toBe(idOf(node))
  })

  it('mounts nothing for a node the graph on screen does not hold', () => {
    const { graph, renderWidget } = graphWithNode()

    render(WidgetExtHost, {
      props: {
        widgetId: widgetId(graph.id, toNodeId(99), 'packWidget'),
        nodeId: toNodeId(99)
      }
    })

    expect(renderWidget).not.toHaveBeenCalled()
  })
})
