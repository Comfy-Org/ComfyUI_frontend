import { reportError } from '@comfyorg/telemetry/reportError'
import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { createTestSubgraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas,
} from '@/utils/__tests__/canvasTestUtils'

import { insertItems } from './graphTransfer'

vi.mock(import('@/services/litegraphService'))
vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })

describe('insertItems legacy group detection', () => {
  it('refuses legacy nodes in nested subgraph definitions before callbacks', () => {
    const graph = new LGraph()
    const retained = new LGraphNode('Retained')
    graph.add(retained)
    const canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
    onTestFinished(() => canvas.unbindEvents())
    canvas.selectItems([retained])
    const before = graph.serialize()
    const beforeChange = vi.spyOn(graph, 'beforeChange')
    const finalizeNode = vi.fn()
    const outer = createTestSubgraph().asSerialisable()
    const inner = createTestSubgraph().asSerialisable()
    const legacy = new LGraphNode('Missing')
    legacy.type = 'workflow>Missing'
    inner.nodes = [legacy.serialize()]
    outer.definitions = { subgraphs: [inner] }

    expect(
      insertItems(canvas, { subgraphs: [outer] }, { finalizeNode }),
    ).toBeUndefined()

    expect(graph.serialize()).toEqual(before)
    expect([...canvas.selectedItems]).toEqual([retained])
    expect(beforeChange).not.toHaveBeenCalled()
    expect(finalizeNode).not.toHaveBeenCalled()
    expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      surface: 'graph',
      errorType: 'failure_pasting_legacy_group',
    })
  })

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
      arrange: () =>
        LiteGraph.registerNodeType(
          'workflow>Registered legacy group',
          class extends LGraphNode {},
        ),
    },
    {
      type: 'workflow/Unavailable legacy group',
      arrange: () => {},
    },
  ])('refuses $type before changing the graph', ({ type, arrange }) => {
    arrange()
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
      errorType: 'failure_pasting_legacy_group',
    })
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ kind: 'warning' }),
    ])
  })
})
