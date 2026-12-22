import { describe, expect, it } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { proveWidgetForm } from '@/lib/litegraph/src/widgets/widgetFormProof'

function nodeInGraph(): LGraphNode {
  const graph = new LGraph()
  const node = new LGraphNode('test')
  node.serialize_widgets = true
  graph.add(node)
  return node
}

function coreIsLastWriter(node: LGraphNode): boolean {
  return (
    node.serialize === LGraphNode.prototype.serialize &&
    node.serializeFromStoreState ===
      LGraphNode.prototype.serializeFromStoreState
  )
}

function proveRealSerialization(node: LGraphNode) {
  const serialized = node.serialize()
  return {
    serialised: serialized,
    proof: proveWidgetForm(
      node.widgets,
      serialized,
      serialized.widgets_values,
      {
        serializeWidgets: node.serialize_widgets,
        replayed: node.last_serialization !== undefined,
        coreIsLastWriter: coreIsLastWriter(node),
      },
    ),
  }
}

describe('proveWidgetForm, driven through LGraphNode.serialize', () => {
  it('counts a widget flagged only in its options bag, because widgets_values does', () => {
    const node = nodeInGraph()
    node.addWidget('number', 'seed', 1, () => undefined, {})
    node.addWidget(
      'combo',
      'control_after_generate',
      'randomize',
      () => undefined,
      { serialize: false, values: ['randomize', 'fixed'] },
    )

    const { serialised: serialized, proof } = proveRealSerialization(node)

    expect(serialized.widgets_values).toEqual([1, 'randomize'])
    expect(proof.provable).toBe(true)
    expect(proof.order).toEqual(['seed', 'control_after_generate'])
    expect(proof.refusal).toBeNull()
  })

  it('excludes a widget flagged on the widget itself, because widgets_values does too', () => {
    const node = nodeInGraph()
    node.addWidget('text', 'audio', 'clip.mp3', () => undefined, {})
    const widgetFlagged = node.addWidget(
      'button',
      'audioUI',
      '',
      () => undefined,
      {},
    )
    widgetFlagged.serialize = false

    const { serialised: serialized, proof } = proveRealSerialization(node)

    expect(serialized.widgets_values).toEqual(['clip.mp3'])
    expect(proof.provable).toBe(true)
    expect(proof.order).toEqual(['audio'])
  })
})
