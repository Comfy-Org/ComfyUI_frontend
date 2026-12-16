import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { fromPartial } from '@total-typescript/shoehorn'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi
} from 'vitest'

import {
  LGraph,
  LGraphGroup,
  LGraphNode,
  LiteGraph
} from '@/lib/litegraph/src/litegraph'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import {
  createTestRootGraph,
  createTestSubgraphData,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { createTestExtApiHost } from '@/platform/extApi/__tests__/testing'
import type { GraphScopeId } from '@/platform/extApi/types'
import { createPackIdentities } from '@/platform/nodeApi/packIdentity'
import { createNodeApiRuntime } from '@/platform/nodeApi/runtime'
import {
  beginRestore,
  documentUid,
  endRestore,
  groupIdOf,
  holdDocument,
  idOf,
  provideDocuments,
  retireDocument
} from '@/platform/nodeApi/shared/identities'

import { useApp } from '@/scripts/appInstance'

import { createApi } from './api'

function comfy() {
  const { identify } = createPackIdentities(
    () => 'https://comfy.test/extensions/'
  )
  return createApi(
    createNodeApiRuntime(identify, createTestExtApiHost().runtime)
  )
}

function openWorkflow(root = new LGraph()) {
  const workflow = { graph: root }
  provideDocuments(() => [workflow])
  onTestFinished(() => provideDocuments(() => []))
  return { root, uid: documentUid(workflow) }
}

class ProbeNode extends LGraphNode {
  constructor() {
    super('Probe')
    this.addInput('image', 'IMAGE')
    this.addInput('image', 'IMAGE')
    this.addOutput('', 'LATENT')
    this.addWidget('number', 'steps', 20, () => {})
    this.serialize_widgets = true
  }
}

beforeEach(() => {
  LiteGraph.registerNodeType('Probe', ProbeNode)
  return () => {
    delete LiteGraph.registered_node_types.Probe
  }
})

function probe(graph: LGraph, savedId?: number) {
  const node = LiteGraph.createNode('Probe')
  assert(node)
  if (savedId !== undefined) node.id = toNodeId(savedId)
  node.properties = { note: { text: 'kept' } }
  graph.add(node)
  const id = idOf(node)
  assert(id)
  return { node, id }
}

function undoTo(root: LGraph, state: ReturnType<LGraph['serialize']>) {
  holdDocument(root)
  beginRestore(root, state)
  try {
    root.configure(state)
  } finally {
    endRestore(root)
  }
}

function canvasShowing(graph: LGraph) {
  const app = useApp()
  const previous = app.canvasOrUndefined
  onTestFinished(() => {
    Reflect.set(app, 'canvasInternal', previous)
  })
  const centerOnNode = vi.fn()
  app.canvas = fromPartial<LGraphCanvas>({
    graph,
    ds: { scale: 2, offset: [10, 20] },
    canvas: {
      getBoundingClientRect: () => fromPartial({ left: 100, top: 50 })
    },
    centerOnNode
  })
  return centerOnNode
}

function isDeepFrozen(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return true
  return Object.isFrozen(value) && Object.values(value).every(isDeepFrozen)
}

describe('comfy.nodes', () => {
  it('reads a node as a deep-frozen record with its saved id, which an edit leaves as it was', () => {
    const { root } = openWorkflow()
    const { node, id } = probe(root, 7)
    const api = comfy()

    const record = api.nodes.get(id)
    node.title = 'Edited'

    expect(record).toMatchObject({ id, savedId: '7', title: 'Probe' })
    expect(isDeepFrozen(record)).toBe(true)
    expect(api.nodes.get(id)?.title).toBe('Edited')
  })

  it('gives slot and widget records their ids, node and side', () => {
    const { root } = openWorkflow()
    const { id } = probe(root)
    const record = comfy().nodes.get(id)
    assert(record)

    expect(record.inputs.map(({ nodeId, side }) => [nodeId, side])).toEqual([
      [id, 'input'],
      [id, 'input']
    ])
    expect(record.inputs[0].id).not.toBe(record.inputs[1].id)
    expect(record.outputs[0]).toMatchObject({ nodeId: id, side: 'output' })
    expect(record.widgets[0]).toMatchObject({ nodeId: id, name: 'steps' })
  })

  it('finds a node by its saved id in the root or a subgraph, and by an execution id', () => {
    const { root, uid } = openWorkflow(createTestRootGraph())
    const inner = root.createSubgraph(createTestSubgraphData())
    root.add(createTestSubgraphNode(inner, { id: 12 }))
    const outer = probe(root, 3)
    const nested = probe(inner, 5)
    const api = comfy()

    expect(api.nodes.find(uid, '3')).toBe(outer.id)
    expect(api.nodes.find(uid, '5', inner.id as GraphScopeId)).toBe(nested.id)
    expect(api.nodes.find(uid, '5')).toBeUndefined()
    expect(api.nodes.findByExecutionId('12:5')).toBe(nested.id)
    expect(api.nodes.findByExecutionId('3', uid)).toBe(outer.id)
  })

  it('copies properties frozen, one at a time or all', () => {
    const { root } = openWorkflow()
    const { node, id } = probe(root)
    const api = comfy()

    const note = api.nodes.getProperty(id, 'note')
    const all = api.nodes.getProperties(id)
    node.properties.note = { text: 'changed' }

    expect(note).toEqual({ text: 'kept' })
    expect(all).toEqual({ note: { text: 'kept' } })
    expect(isDeepFrozen(note) && isDeepFrozen(all)).toBe(true)
    expect(api.nodes.getProperty(id, 'missing')).toBeUndefined()
  })

  it('answers nothing for a node a load retired', () => {
    const { root } = openWorkflow()
    const { id } = probe(root)
    const api = comfy()

    retireDocument(root)

    expect(api.nodes.get(id)).toBeUndefined()
    expect(api.nodes.getProperties(id)).toBeUndefined()
  })

  it('reads the screen rect of a node and centers on it only while its graph is the one on the canvas', () => {
    const { root } = openWorkflow()
    const { node, id } = probe(root)
    node.pos = [5, 6]
    node.size = [30, 40]
    const api = comfy()

    const elsewhere = canvasShowing(new LGraph())
    expect(api.nodes.getScreenRect(id)).toBeUndefined()
    expect(api.nodes.centerOn(id)).toBe(false)
    expect(elsewhere).not.toHaveBeenCalled()

    const here = canvasShowing(root)
    expect(api.nodes.getScreenRect(id)).toEqual({
      x: 130,
      y: 102,
      width: 60,
      height: 80
    })
    expect(api.nodes.centerOn(id)).toBe(true)
    expect(here).toHaveBeenCalledWith(node)
  })
})

describe('comfy.widgets and comfy.slots', () => {
  it('finds a widget and reads its record and value, frozen', () => {
    const { root } = openWorkflow()
    const { node, id } = probe(root)
    const api = comfy()
    const widgetId = api.widgets.find(id, 'steps')

    const record = api.widgets.get(widgetId)
    assert(node.widgets)
    node.widgets[0].value = 30

    expect(record).toMatchObject({ id: widgetId, nodeId: id, value: 20 })
    expect(isDeepFrozen(record)).toBe(true)
    expect(api.widgets.getValue(widgetId)).toBe(30)
    expect(api.widgets.find(id, 'missing')).toBeUndefined()
  })

  it('finds a slot by side, name and occurrence, or none', () => {
    const { root } = openWorkflow()
    const { id } = probe(root)
    const api = comfy()
    const record = api.nodes.get(id)
    assert(record)

    expect(api.slots.find(id, 'input', 'image')).toBe(record.inputs[0].id)
    expect(api.slots.find(id, 'input', 'image', 1)).toBe(record.inputs[1].id)
    expect(api.slots.find(id, 'output', 'image')).toBeUndefined()
  })

  it('keeps widget and slot ids across a delete and its undo, and ends them with a load', () => {
    const { root } = openWorkflow()
    const { node, id } = probe(root)
    const api = comfy()
    const widgetId = api.widgets.find(id, 'steps')
    const slotId = api.slots.find(id, 'input', 'image', 1)
    const before = root.serialize()

    root.remove(node)
    expect(api.widgets.get(widgetId)).toBeUndefined()
    undoTo(root, before)

    expect(api.widgets.find(id, 'steps')).toBe(widgetId)
    expect(api.widgets.getValue(widgetId)).toBe(20)
    expect(api.slots.find(id, 'input', 'image', 1)).toBe(slotId)
    retireDocument(root)
    expect(api.widgets.get(widgetId)).toBeUndefined()
  })
})

describe('comfy.groups', () => {
  it('reads a group by the id its record carries, frozen, with its nodes', () => {
    const { root } = openWorkflow()
    const { id } = probe(root)
    const group = new LGraphGroup('Main')
    group.pos = [0, 0]
    group.size = [800, 800]
    root.add(group)
    group.recomputeInsideNodes()

    const listed = comfy().groups.get(groupIdOf(root, group))

    expect(listed).toMatchObject({ title: 'Main', nodeIds: [id] })
    expect(isDeepFrozen(listed)).toBe(true)
  })

  it('reads nothing for a group id a load retired, though the group is still there', () => {
    const { root } = openWorkflow()
    const group = new LGraphGroup('Main')
    root.add(group)
    const id = groupIdOf(root, group)

    retireDocument(root)

    expect(comfy().groups.get(id)).toBeUndefined()
    expect(comfy().groups.get(groupIdOf(root, group))?.title).toBe('Main')
  })
})

describe('comfy reads with bad arguments', () => {
  it.for([
    ['nodes', 'get'],
    ['nodes', 'find'],
    ['nodes', 'findByExecutionId'],
    ['nodes', 'getProperty'],
    ['nodes', 'getProperties'],
    ['nodes', 'getScreenRect'],
    ['widgets', 'find'],
    ['widgets', 'get'],
    ['widgets', 'getValue'],
    ['slots', 'find'],
    ['groups', 'get']
  ] as const)('answers undefined from %s.%s', ([group, member]) => {
    openWorkflow()
    const reads: object = comfy()[group]

    for (const argument of [undefined, 'text', 1, {}]) {
      const read = Reflect.get(reads, member)
      expect(Reflect.apply(read, reads, [argument, argument])).toBeUndefined()
    }
  })

  it('centers on nothing for a bad argument', () => {
    const api = comfy()

    for (const argument of [undefined, 'text', 1, {}]) {
      expect(Reflect.apply(api.nodes.centerOn, api.nodes, [argument])).toBe(
        false
      )
    }
  })
})
