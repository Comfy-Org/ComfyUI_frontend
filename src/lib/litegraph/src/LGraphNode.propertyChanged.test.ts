import { beforeEach, describe, expect, it } from 'vitest'

import type { LGraphEventMap } from '@comfyorg/graph-model/LGraphEventMap'
import { LGraph, LGraphNode, LiteGraph } from './litegraph'
import { LGraphEventMode, RenderShape } from '@comfyorg/graph-model/globalEnums'

type PropertyChange = LGraphEventMap['node:property:changed']

/**
 * Subscribes to the events the node itself produces. Nothing here fabricates a
 * `node:property:changed` event — the assertions only see what `LGraphNode`
 * dispatches through its graph.
 */
function observe(graph: LGraph) {
  const changes: PropertyChange[] = []
  graph.events.addEventListener('node:property:changed', (e) => {
    changes.push(e.detail)
  })
  return changes
}

function attachedNode() {
  const graph = new LGraph()
  const node = new LGraphNode('Test Node')
  graph.add(node)
  return { graph, node }
}

describe('LGraphNode shell-state change events', () => {
  it('announces every tracked shell field with its before and after value', () => {
    const { graph, node } = attachedNode()
    const changes = observe(graph)

    node.title = 'New Title'
    node.mode = LGraphEventMode.NEVER
    node.color = '#123456'
    node.bgcolor = '#654321'
    node.shape = 'round'
    node.showAdvanced = true

    expect(changes).toEqual([
      {
        nodeId: node.id,
        property: 'title',
        oldValue: 'Test Node',
        newValue: 'New Title'
      },
      {
        nodeId: node.id,
        property: 'mode',
        oldValue: LGraphEventMode.ALWAYS,
        newValue: LGraphEventMode.NEVER
      },
      {
        nodeId: node.id,
        property: 'color',
        oldValue: undefined,
        newValue: '#123456'
      },
      {
        nodeId: node.id,
        property: 'bgcolor',
        oldValue: undefined,
        newValue: '#654321'
      },
      {
        nodeId: node.id,
        property: 'shape',
        oldValue: undefined,
        newValue: RenderShape.ROUND
      },
      {
        nodeId: node.id,
        property: 'showAdvanced',
        oldValue: undefined,
        newValue: true
      }
    ])
  })

  it('stays silent when a write does not change the value', () => {
    const { graph, node } = attachedNode()
    const changes = observe(graph)

    node.title = 'Renamed'
    node.title = 'Renamed'

    expect(changes).toHaveLength(1)
  })

  it('still writes through when the node has no graph to announce on', () => {
    const detached = new LGraphNode('Orphan')

    expect(() => {
      detached.title = 'Renamed'
    }).not.toThrow()
    expect(detached.title).toBe('Renamed')
  })

  it('does not announce flag changes, including collapse', () => {
    // Characterizes a deliberate ECS migration divergence from main.
    const { graph, node } = attachedNode()
    const changes = observe(graph)

    node.flags.collapsed = true
    node.collapse(true)
    node.flags.pinned = true

    expect(node.collapsed).toBe(false)
    expect(changes).toEqual([])
  })
})

describe('LGraphNode flag serialization', () => {
  it('serializes a set flag, including false, and omits an unset one', () => {
    const { node } = attachedNode()

    expect(node.serialize().flags).toEqual({})

    node.flags.collapsed = true
    expect(node.serialize().flags).toEqual({ collapsed: true })

    node.flags.collapsed = false
    expect(node.serialize().flags).toEqual({ collapsed: false })

    node.flags.collapsed = undefined
    expect(Object.keys(node.serialize().flags)).toEqual([])
  })

  it('keeps a cleared flag as an enumerable own key on the live node', () => {
    // Characterizes a deliberate ECS migration divergence from main.
    const { node } = attachedNode()

    node.flags.collapsed = true
    node.flags.collapsed = undefined

    expect(Object.keys(node.flags)).toEqual(['collapsed'])
  })
})

const CONFIGURE_NODE_TYPE = 'test/propertyChangedConfigure'

class ConfigureTestNode extends LGraphNode {
  constructor() {
    super('Configure Test Node')
  }
}

interface SavedFields {
  title: string
  mode: LGraphEventMode
  color: string
  bgcolor: string
}

const SAVED: SavedFields = {
  title: 'Saved Title',
  mode: LGraphEventMode.BYPASS,
  color: '#223344',
  bgcolor: '#445566'
}

const OTHER_SAVED: SavedFields = {
  title: 'Other Title',
  mode: LGraphEventMode.NEVER,
  color: '#778899',
  bgcolor: '#99aabb'
}

function applySavedFields(node: LGraphNode, fields: SavedFields) {
  node.title = fields.title
  node.mode = fields.mode
  node.color = fields.color
  node.bgcolor = fields.bgcolor
  node.shape = RenderShape.BOX
  node.showAdvanced = true
}

function savedGraphData(fields: SavedFields) {
  const source = new LGraph()
  const node = LiteGraph.createNode(CONFIGURE_NODE_TYPE)
  if (!node) throw new Error('node type is not registered')
  source.add(node)
  applySavedFields(node, fields)
  return source.serialize()
}

function expectSavedFields(node: LGraphNode, fields: SavedFields) {
  expect(node.title).toBe(fields.title)
  expect(node.mode).toBe(fields.mode)
  expect(node.color).toBe(fields.color)
  expect(node.bgcolor).toBe(fields.bgcolor)
  expect(node.shape).toBe(RenderShape.BOX)
  expect(node.showAdvanced).toBe(true)
}

describe('LGraphNode configure', () => {
  beforeEach(() => {
    LiteGraph.registerNodeType(CONFIGURE_NODE_TYPE, ConfigureTestNode)
  })

  it('restores saved fields into an empty graph without announcing them', () => {
    const graph = new LGraph()
    const changes = observe(graph)

    graph.configure(savedGraphData(SAVED))

    expect(changes).toEqual([])
    expect(graph.nodes).toHaveLength(1)
    expectSavedFields(graph.nodes[0], SAVED)
  })

  it('stays silent when a graph is configured again with the same data', () => {
    const data = savedGraphData(SAVED)
    const graph = new LGraph()
    graph.configure(data)
    const changes = observe(graph)

    graph.configure(data)

    expect(changes).toEqual([])
    expectSavedFields(graph.nodes[0], SAVED)
  })

  it('stays silent when a graph is configured again with other data', () => {
    const graph = new LGraph()
    graph.configure(savedGraphData(SAVED))
    const changes = observe(graph)

    graph.configure(savedGraphData(OTHER_SAVED))

    expect(changes).toEqual([])
    expectSavedFields(graph.nodes[0], OTHER_SAVED)
  })

  it('restores a node in a graph without announcing the restored fields', () => {
    const source = new LGraphNode('Source')
    applySavedFields(source, SAVED)
    const info = source.serialize()
    const { graph, node } = attachedNode()
    const changes = observe(graph)

    node.configure(info)

    expect(changes).toEqual([])
    expectSavedFields(node, SAVED)
  })

  it('announces writes made after configuring', () => {
    const graph = new LGraph()
    graph.configure(savedGraphData(SAVED))
    const node = graph.nodes[0]
    const changes = observe(graph)

    node.mode = LGraphEventMode.ALWAYS
    node.title = 'After Configure'
    node.color = '#abcdef'

    expect(changes).toEqual([
      {
        nodeId: node.id,
        property: 'mode',
        oldValue: SAVED.mode,
        newValue: LGraphEventMode.ALWAYS
      },
      {
        nodeId: node.id,
        property: 'title',
        oldValue: SAVED.title,
        newValue: 'After Configure'
      },
      {
        nodeId: node.id,
        property: 'color',
        oldValue: SAVED.color,
        newValue: '#abcdef'
      }
    ])
  })

  it('stays silent for unchanged writes after configuring', () => {
    const graph = new LGraph()
    graph.configure(savedGraphData(SAVED))
    const node = graph.nodes[0]
    const changes = observe(graph)

    node.mode = SAVED.mode
    node.title = SAVED.title
    node.color = SAVED.color
    node.bgcolor = SAVED.bgcolor
    node.shape = RenderShape.BOX
    node.showAdvanced = true

    expect(changes).toEqual([])
  })
})
