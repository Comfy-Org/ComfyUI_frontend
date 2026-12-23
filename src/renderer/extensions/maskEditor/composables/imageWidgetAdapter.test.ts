import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { useWidgetValueStore } from '@comfyorg/graph-state/widgetValueStore'
import { LGraph, LGraphNode } from '@comfyorg/litegraph/litegraph'
import { fromAny } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'

import { writeImageWidgetValue } from './imageWidgetAdapter'

const GRAPH_ID = 'image-widget-adapter-test'

function makeNode({
  registered = true,
  widgetValue = 'original.png [input]',
  hasWidget = true,
} = {}): LGraphNode {
  const nodeId = toNodeId(1)
  if (registered) {
    const graph = new LGraph()
    const node = new LGraphNode('Test')
    graph.add(node)
    if (hasWidget) {
      node.addWidget('string', 'image', widgetValue, () => undefined)
    }
    return node
  }
  return fromAny<LGraphNode, unknown>({
    id: nodeId,
    graph: { rootGraph: { id: GRAPH_ID } },
    widgets: hasWidget ? [{ name: 'image', value: widgetValue }] : [],
    properties: {},
  })
}

function registeredWidgetId(node: LGraphNode) {
  const id = node.widgets?.[0].widgetId
  if (!id) throw new Error('Expected a registered image widget')
  return id
}

function storedValue(node: LGraphNode): unknown {
  return useWidgetValueStore().getWidget(registeredWidgetId(node))?.value
}

describe('writeImageWidgetValue', () => {
  it('writes the store value and mirrors it into properties.image', () => {
    const node = makeNode()

    writeImageWidgetValue(node, 'masked.png [input]')

    expect(storedValue(node)).toBe('masked.png [input]')
    expect(node.widgets?.[0].value).toBe('masked.png [input]')
    expect(node.properties['image']).toBe('masked.png [input]')
  })

  it('falls back to the widget object when the store has no entry', () => {
    const node = makeNode({ registered: false })

    writeImageWidgetValue(node, 'masked.png [input]')

    expect(node.widgets?.[0].value).toBe('masked.png [input]')
    expect(node.properties['image']).toBe('masked.png [input]')
  })

  it('leaves properties untouched when the widget exists nowhere', () => {
    const node = makeNode({ registered: false, hasWidget: false })

    writeImageWidgetValue(node, 'masked.png [input]')

    expect(node.properties['image']).toBeUndefined()
  })
})
