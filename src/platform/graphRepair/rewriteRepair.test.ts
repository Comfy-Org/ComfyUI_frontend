import { fromPartial } from '@total-typescript/shoehorn'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import type { LGraphCanvas, Positionable } from '@/lib/litegraph/src/litegraph'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useApp } from '@/scripts/appInstance'

import { getCanvasRepairItems, getNodeRepairItems } from './repairMenu'

vi.mock(import('@/scripts/app'))

beforeEach(() => {
  LiteGraph.registerNodeType(
    'PrimitiveBoolean',
    class extends LGraphNode {
      constructor() {
        super('Boolean')
        this.addOutput('BOOLEAN', 'BOOLEAN')
        this.addWidget('toggle', 'value', false, () => {})
      }
    },
  )
})

function addPrimitive(graph: LGraph) {
  const target = new LGraphNode('Target')
  target.addWidget('toggle', 'value', false, () => {})
  target.addInput('value', 'BOOLEAN', { widget: { name: 'value' } })
  graph.add(target)
  const primitive = new LGraphNode('Primitive', 'PrimitiveNode')
  primitive.addOutput('BOOLEAN', 'BOOLEAN')
  primitive.addWidget('toggle', 'value', true, () => {})
  primitive.properties['Run widget replace on values'] = false
  graph.add(primitive)
  primitive.connect(0, target, 0)
  return { primitive, target }
}

function commandCanvas(graph: LGraph, selected: Positionable[] = []) {
  const selectedItems = new Set(selected)
  const canvas = fromPartial<LGraphCanvas>({
    graph,
    state: { readOnly: false },
    selectedItems,
    deselect: (item) => {
      selectedItems.delete(item)
    },
    selectItems: (items = []) => {
      for (const item of items) selectedItems.add(item)
    },
  })
  vi.spyOn(useApp(), 'canvas', 'get').mockReturnValue(canvas)
  return canvas
}

describe('rewrite repair commands', () => {
  it('reports same-ID source counts and keeps unsuccessful selected sources', () => {
    const graph = new LGraph()
    const first = addPrimitive(graph)
    const second = addPrimitive(graph)
    const skipped = new LGraphNode('Floating', 'PrimitiveNode')
    graph.add(skipped)
    const canvas = commandCanvas(graph, [
      first.primitive,
      second.primitive,
      skipped,
    ])
    const changeTracker = { beforeChange: vi.fn(), afterChange: vi.fn() }
    useWorkflowStore().activeWorkflow = fromPartial({ changeTracker })
    const item = getNodeRepairItems(canvas, first.primitive).find(
      ({ id }) => id === 'convertPrimitiveNodes',
    )
    assert.exists(item)
    expect(item.label).toContain('2')
    second.target.onConnectInput = () => false

    item.action()

    const replacement = graph.getNodeById(first.primitive.id)
    assert.exists(replacement)
    expect(replacement).not.toBe(first.primitive)
    expect(replacement.widgets?.[0].value).toBe(true)
    expect(replacement.properties).not.toHaveProperty(
      'Run widget replace on values',
    )
    expect(canvas.selectedItems).toEqual(
      new Set([replacement, second.primitive, skipped]),
    )
    expect(changeTracker.beforeChange).toHaveBeenCalledOnce()
    expect(changeTracker.afterChange).toHaveBeenCalledOnce()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'success',
        title: 'Converted 1 Primitive node to a core primitive',
        description: expect.stringContaining('2'),
      }),
    ])
  })

  it('replans canvas eligibility at invocation instead of executing the menu plan', () => {
    const graph = new LGraph()
    const { primitive } = addPrimitive(graph)
    const canvas = commandCanvas(graph)
    const item = getCanvasRepairItems(canvas).find(
      ({ id }) => id === 'convertAllPrimitiveNodes',
    )
    assert.exists(item)
    primitive.removable = false

    item.action()

    expect(graph.getNodeById(primitive.id)).toBe(primitive)
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ kind: 'warning' }),
    ])
  })
})
