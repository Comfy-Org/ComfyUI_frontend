import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'
import { reportError } from '@comfyorg/telemetry/reportError'

import { useToast } from '@/components/ui/toast/toastStore'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas
} from '@/utils/__tests__/canvasTestUtils'

import { insertItems } from './graphTransfer'

vi.mock(import('@/services/litegraphService'))
vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })

describe('insertItems legacy group detection', () => {
  it('pastes a registered workflow/Export extension node', () => {
    class ExportNode extends LGraphNode {}
    LiteGraph.registerNodeType('workflow/Export', ExportNode)
    const graph = new LGraph()
    const canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
    onTestFinished(() => canvas.unbindEvents())
    const source = new ExportNode('Export')
    source.type = 'workflow/Export'

    const result = insertItems(canvas, { nodes: [source.serialize()] })

    assert.isDefined(result)
    expect(graph.nodes).toHaveLength(1)
    expect(graph.nodes[0]).toBeInstanceOf(ExportNode)
    expect([...canvas.selectedItems]).toEqual(graph.nodes)
    expect(reportError).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([])
  })

  it.for([
    {
      type: 'workflow>Registered legacy group',
      registeredType: 'workflow>Registered legacy group'
    },
    {
      type: 'workflow/Unavailable legacy group',
      registeredType: 'workflow/Export'
    }
  ])('refuses $type before changing the graph', ({ type, registeredType }) => {
    LiteGraph.registerNodeType(registeredType, class extends LGraphNode {})
    const graph = new LGraph()
    const retained = new LGraphNode('Retained')
    graph.add(retained)
    const canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
    onTestFinished(() => canvas.unbindEvents())
    canvas.selectItems([retained])
    const before = graph.serialize()
    const source = new LGraphNode('Legacy group')
    source.type = type

    expect(insertItems(canvas, { nodes: [source.serialize()] })).toBeUndefined()

    expect(graph.serialize()).toEqual(before)
    expect([...canvas.selectedItems]).toEqual([retained])
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'graph',
      errorType: 'failure_pasting_legacy_group'
    })
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ kind: 'warning' })
    ])
  })
})
