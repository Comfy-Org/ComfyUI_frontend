import { nodesMap } from '@comfyorg/comfy-multi-player'
import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, beforeEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { InputSpec } from '@comfyorg/object-info-parser'
import { ComfyWidgets } from '@/scripts/widgets'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

import { followedDoc } from './__fixtures__/followedDoc'
import { LiveGraphApplier } from './liveGraphApplier'

const PRIMITIVE_INT_VALUE_AS_OBJECT_INFO_SERVES_IT: InputSpec = [
  'INT',
  { default: 0, min: 0, max: 2147483647, control_after_generate: 'fixed' },
]

class PrimitiveInt extends LGraphNode {
  constructor() {
    super('PrimitiveInt')
    this.comfyClass = 'PrimitiveInt'
    this.serialize_widgets = true
    ComfyWidgets.INT(
      this,
      'value',
      PRIMITIVE_INT_VALUE_AS_OBJECT_INFO_SERVES_IT,
      fromPartial({}),
    )
    this.addOutput('INT', 'INT')
  }
}

const CONTROL_OTHER_THAN_CONSTRUCTOR_DEFAULT = 'increment'

const CATALOG: WidgetCatalog = {
  types: {
    PrimitiveInt: { widget_order: ['value', 'control_after_generate'] },
  },
}
const CONTEXT = { actor: 'agent:test', opIds: ['op-1'] }

const WORKFLOW: WorkflowJSON = {
  nodes: [
    {
      id: 143,
      type: 'PrimitiveInt',
      pos: [0, 0],
      size: [210, 82],
      outputs: [{ name: 'INT', type: 'INT', links: [] }],
      widgets_values: [5, CONTROL_OTHER_THAN_CONSTRUCTOR_DEFAULT],
    },
  ],
  links: [],
}

function setup() {
  const graph = new LGraph()
  const { doc, collector } = followedDoc(WORKFLOW, CATALOG)
  const applier = new LiveGraphApplier({ getGraph: () => graph })
  const applyCollected = () =>
    applier.applyChanges(doc, collector.take(), CONTEXT)
  const applyEdit = (edit: () => void) => {
    doc.transact(edit)
    return applyCollected()
  }
  const docWidgets = (): Y.Map<unknown> => {
    const widgets = nodesMap(doc).get('143')?.get('widgets')
    if (!(widgets instanceof Y.Map)) throw new Error('not named storage')
    return widgets
  }
  return { graph, doc, applyCollected, applyEdit, docWidgets }
}

function liveWidgets(graph: LGraph): Record<string, unknown> {
  const node = graph.getNodeById(toNodeId(143))
  if (!node) throw new Error('node 143 was not created')
  return Object.fromEntries(
    (node.widgets ?? []).map((widget) => [widget.name, widget.value]),
  )
}

beforeEach(() => {
  LiteGraph.registerNodeType('PrimitiveInt', PrimitiveInt)
})

describe('PrimitiveInt control_after_generate projection through the named widget branch', () => {
  it('applies the catch-up frame to the control widget, not to a default', () => {
    const { graph, applyCollected, docWidgets } = setup()
    expect(Object.fromEntries(docWidgets().entries())).toEqual({
      value: 5,
      control_after_generate: CONTROL_OTHER_THAN_CONSTRUCTOR_DEFAULT,
    })

    applyCollected()

    const widgets = liveWidgets(graph)
    expect(widgets.value).toBe(5)
    expect(
      widgets.control_after_generate,
      'keyed by a mismatched live widget name, the constructor default would stay with no telemetry',
    ).toBe(CONTROL_OTHER_THAN_CONSTRUCTOR_DEFAULT)
    expect(reportError).not.toHaveBeenCalled()
  })

  it('applies a later named control_after_generate change to the live widget', () => {
    const { graph, applyCollected, applyEdit, docWidgets } = setup()
    applyCollected()

    applyEdit(() => {
      docWidgets().set('control_after_generate', 'decrement')
    })

    expect(liveWidgets(graph).control_after_generate).toBe('decrement')
    expect(reportError).not.toHaveBeenCalled()
  })

  it('serialises back into the catalog slot order', () => {
    const { graph, applyCollected, applyEdit, docWidgets } = setup()
    applyCollected()
    const node = graph.getNodeById(toNodeId(143))
    assert.exists(node, 'node 143 was not created')

    applyEdit(() => {
      docWidgets().set('control_after_generate', 'randomize')
    })
    expect(node.serialize().widgets_values).toEqual([5, 'randomize'])
    expect(node.serialize().widgets_values_named).toEqual({
      value: 5,
      control_after_generate: 'randomize',
    })
  })

  it('positive control: a widget the live node really lacks is still reported', () => {
    const { applyCollected, applyEdit, docWidgets } = setup()
    applyCollected()

    applyEdit(() => {
      docWidgets().set('cfg', 8)
    })

    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Node 143 (PrimitiveInt) has no widget 'cfg'",
      }),
      expect.objectContaining({
        errorType: 'agent_graph_widget_missing',
        context: expect.objectContaining({
          nodeId: '143',
          type: 'PrimitiveInt',
          name: 'cfg',
        }),
        tags: expect.objectContaining({
          layer: 'graph-api',
          subsystem: 'agent-crdt',
          outcome: 'degraded',
        }),
      }),
    )
  })
})
