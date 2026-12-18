import { describe, expect, it, onTestFinished } from 'vitest'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { createTestExtApiHost } from '@/platform/extApi/__tests__/testing'

import {
  checkedSerializeChoice,
  chooseSerializeWidgets,
  holdsUserContent,
  userContentRefusal
} from './serializeWidgets'

class PlainProbe extends LGraphNode {}

class UserContentProbe extends LGraphNode {
  static widgetsHoldUserContent = true
}

function registered(type: string, nodeClass: typeof LGraphNode) {
  LiteGraph.registerNodeType(type, nodeClass)
  onTestFinished(() => {
    delete LiteGraph.registered_node_types[type]
  })
}

function addedTo(graph: LGraph, type: string) {
  const node = LiteGraph.createNode(type)
  if (!node) throw new Error(`${type} is not registered`)
  graph.add(node)
  return node
}

describe('holdsUserContent', () => {
  it('reads the static a node class sets, and nothing else', () => {
    expect(holdsUserContent(UserContentProbe)).toBe(true)
    expect(holdsUserContent(PlainProbe)).toBe(false)
  })
})

describe('checkedSerializeChoice', () => {
  it('gives the types of a name or a list', () => {
    expect(checkedSerializeChoice('m', 'A', true)).toEqual(['A'])
    expect(checkedSerializeChoice('m', ['A', 'B'], false)).toEqual(['A', 'B'])
  })

  it.for([undefined, 1, {}, [], [''], ['A', 2]])(
    'refuses %j as the node types',
    (nodeTypes) => {
      expect(() => checkedSerializeChoice('m', nodeTypes, true)).toThrow(
        'm needs a node type name or a non-empty list of them'
      )
    }
  )

  it.for([undefined, 'text', 1, {}])(
    'refuses %j as the choice',
    (serialize) => {
      expect(() => checkedSerializeChoice('m', 'A', serialize)).toThrow(
        'm needs a boolean'
      )
    }
  )
})

describe('userContentRefusal', () => {
  it('refuses to stop saving a registered type whose widget values are the user’s content, and lets it be saved', () => {
    registered('UserContentProbe', UserContentProbe)

    expect(
      userContentRefusal('m', ['A', 'UserContentProbe'], {
        serialize: false
      })?.message
    ).toContain('not the user’s content')
    expect(
      userContentRefusal('m', ['UserContentProbe'], { serialize: true })
    ).toBeUndefined()
    expect(userContentRefusal('m', ['A'], { serialize: false })).toBeUndefined()
  })
})

describe('chooseSerializeWidgets', () => {
  it('sets each added node of a chosen type, the latest choice winning, and a removal leaves the nodes it set', () => {
    registered('PlainProbe', PlainProbe)
    const graph = new LGraph()
    const stopSaving = chooseSerializeWidgets(['PlainProbe'], {
      serialize: false
    })
    onTestFinished(stopSaving)
    const first = addedTo(graph, 'PlainProbe')
    const keepSaving = chooseSerializeWidgets(['PlainProbe'], {
      serialize: true
    })
    const second = addedTo(graph, 'PlainProbe')

    keepSaving()
    keepSaving()
    const third = addedTo(graph, 'PlainProbe')
    stopSaving()
    const fourth = addedTo(graph, 'PlainProbe')

    expect(
      [first, second, third, fourth].map((node) => node.serialize_widgets)
    ).toEqual([false, true, false, undefined])
  })

  it('never stops saving a node whose class holds the user’s content', () => {
    registered('UserContentProbe', UserContentProbe)
    onTestFinished(
      chooseSerializeWidgets(['UserContentProbe'], { serialize: false })
    )

    expect(
      addedTo(new LGraph(), 'UserContentProbe').serialize_widgets
    ).toBeUndefined()
  })

  it('sets the nodes a configure adds', () => {
    registered('PlainProbe', PlainProbe)
    const saved = new LGraph()
    addedTo(saved, 'PlainProbe')
    onTestFinished(chooseSerializeWidgets(['PlainProbe'], { serialize: false }))
    const loaded = new LGraph()

    loaded.configure(saved.serialize())

    expect(loaded.nodes[0].serialize_widgets).toBe(false)
  })
})

describe('ctx.defs.setSerializeWidgets', () => {
  it('stops setting added nodes once the pack’s signal ends', () => {
    registered('PlainProbe', PlainProbe)
    const { runtime } = createTestExtApiHost()
    const graph = new LGraph()
    runtime
      .packContext('serialize-pack')
      .defs.setSerializeWidgets('PlainProbe', false)
    const before = addedTo(graph, 'PlainProbe')

    runtime.deactivatePack('serialize-pack')

    expect(before.serialize_widgets).toBe(false)
    expect(addedTo(graph, 'PlainProbe').serialize_widgets).toBeUndefined()
  })
})
