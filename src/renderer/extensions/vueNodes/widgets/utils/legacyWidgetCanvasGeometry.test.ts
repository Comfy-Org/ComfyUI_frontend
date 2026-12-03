import { describe, expect, it } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { widgetId } from '@comfyorg/graph-model/widgetId'

import {
  restoreGeometryBeforeVueNodes,
  writeLegacyWidgetRowTops
} from './legacyWidgetCanvasGeometry'

function nodeWithWidgets(...names: string[]) {
  const graph = new LGraph()
  const node = new LGraphNode('test')
  graph.add(node)
  for (const name of names) node.addWidget('number', name, 0, () => {})
  const idOf = (name: string) => widgetId(graph.id, node.id, name)
  const widget = (name: string) => node.widgets!.find((w) => w.name === name)!
  return { node, idOf, widget }
}

describe('writeLegacyWidgetRowTops', () => {
  it('sets last_y to the top of each rendered row relative to node.pos', () => {
    const { node, idOf, widget } = nodeWithWidgets('steps', 'cfg')
    const rows = new Map([
      ['steps:number', { y: 30, height: 24 }],
      ['cfg:number', { y: 58, height: 24 }]
    ])

    writeLegacyWidgetRowTops(
      node,
      [
        { renderKey: 'steps:number', widgetId: idOf('steps') },
        { renderKey: 'cfg:number', widgetId: idOf('cfg') }
      ],
      rows,
      -2
    )

    expect(widget('steps').last_y).toBe(28)
    expect(widget('cfg').last_y).toBe(56)
  })

  it('leaves last_y alone for a widget whose row is not laid out', () => {
    const { node, idOf, widget } = nodeWithWidgets('seed')
    widget('seed').last_y = 7

    writeLegacyWidgetRowTops(
      node,
      [{ renderKey: 'seed:number', widgetId: idOf('seed') }],
      new Map(),
      0
    )

    expect(widget('seed').last_y).toBe(7)
  })

  it('leaves last_y alone for a row that no widget owns', () => {
    const { node, widget } = nodeWithWidgets('seed')
    widget('seed').last_y = 7

    writeLegacyWidgetRowTops(
      node,
      [{ renderKey: 'input:latent' }],
      new Map([['input:latent', { y: 4, height: 20 }]]),
      0
    )

    expect(widget('seed').last_y).toBe(7)
  })

  it('gives back the canvas last_y when the renderer switches back to LiteGraph', () => {
    const { node, idOf, widget } = nodeWithWidgets('seed')
    widget('seed').last_y = 7

    writeLegacyWidgetRowTops(
      node,
      [{ renderKey: 'seed:number', widgetId: idOf('seed') }],
      new Map([['seed:number', { y: 30, height: 24 }]]),
      0
    )
    restoreGeometryBeforeVueNodes(node)

    expect(widget('seed').last_y).toBe(7)
  })
})
