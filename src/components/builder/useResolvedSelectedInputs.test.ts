import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import { app } from '@/scripts/app'
import { useAppModeStore } from '@/stores/appModeStore'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { widgetId } from '@comfyorg/graph-model/widgetId'

import { useResolvedSelectedInputs } from './useResolvedSelectedInputs'

const { rootGraphRef } = await vi.hoisted(async () => {
  const { shallowRef } = await import('vue')
  return {
    rootGraphRef: shallowRef({
      id: '11111111-1111-4111-8111-111111111111',
      nodes: [] as LGraphNode[],
      events: new EventTarget(),
      getNodeById: vi.fn() as (id: number) => LGraphNode | null
    })
  }
})

vi.mock<unknown>(import('@/scripts/app'), () => ({
  app: {
    get rootGraph() {
      return rootGraphRef.value
    },
    get rootGraphOrUndefined() {
      return rootGraphRef.value
    }
  }
}))

const rootGraphId = '11111111-1111-4111-8111-111111111111'
const entitySeed = `${rootGraphId}:1:seed` as WidgetId

function makeRootGraph(nodes: LGraphNode[]): typeof rootGraphRef.value {
  return fromAny<typeof rootGraphRef.value, unknown>({
    id: '22222222-2222-4222-8222-222222222222',
    nodes,
    events: new EventTarget(),
    getNodeById: (id: number) =>
      nodes.find((n) => String(n.id) === String(id)) ?? null
  })
}

function makeNode(id: number, widgetNames: string[]): LGraphNode {
  return fromAny<LGraphNode, unknown>({
    id,
    inputs: [],
    isSubgraphNode: () => false,
    widgets: widgetNames.map((name) => ({
      name,
      widgetId: `${rootGraphId}:${id}:${name}` as WidgetId
    }))
  })
}

function makeSubgraphNode(id: number, inputs: INodeInputSlot[]): LGraphNode {
  return fromAny<LGraphNode, unknown>({
    id,
    inputs,
    isSubgraphNode: () => true,
    widgets: []
  })
}

function setRootGraphNodes(nodes: LGraphNode[]) {
  vi.mocked(app.rootGraph).nodes = nodes
  vi.mocked(app.rootGraph).getNodeById = vi.fn(
    (id) => nodes.find((n) => String(n.id) === String(id)) ?? null
  )
}

function dispatchRootGraphEvent(type: string) {
  ;(app.rootGraph.events as unknown as EventTarget).dispatchEvent(
    new Event(type)
  )
}

describe('useResolvedSelectedInputs', () => {
  const initialRootGraph = rootGraphRef.value

  beforeEach(() => {
    setRootGraphNodes([])
  })

  afterEach(() => {
    rootGraphRef.value = initialRootGraph
  })

  it('re-resolves selections after a convert-to-subgraph event removes nodes from the root graph', () => {
    const node = makeNode(1, ['seed'])
    setRootGraphNodes([node])

    const appModeStore = useAppModeStore()
    appModeStore.selectedInputs = [[entitySeed, 'seed']]

    const resolved = useResolvedSelectedInputs()
    expect(resolved.value[0]?.status).toBe('resolved')

    setRootGraphNodes([])
    dispatchRootGraphEvent('convert-to-subgraph')

    expect(resolved.value[0]?.status).toBe('unknown')
  })

  it('re-resolves selections after a subgraph-created event removes nodes from the root graph', () => {
    const node = makeNode(1, ['seed'])
    setRootGraphNodes([node])

    const appModeStore = useAppModeStore()
    appModeStore.selectedInputs = [[entitySeed, 'seed']]

    const resolved = useResolvedSelectedInputs()
    expect(resolved.value[0]?.status).toBe('resolved')

    setRootGraphNodes([])
    dispatchRootGraphEvent('subgraph-created')

    expect(resolved.value[0]?.status).toBe('unknown')
  })

  it('re-resolves selections against the new root after the active root graph changes', async () => {
    setRootGraphNodes([])
    useAppModeStore().selectedInputs = [[entitySeed, 'seed']]

    const resolved = useResolvedSelectedInputs()
    expect(resolved.value[0]?.status).toBe('unknown')

    rootGraphRef.value = makeRootGraph([makeNode(1, ['seed'])])
    await nextTick()

    expect(resolved.value[0]?.status).toBe('resolved')

    setRootGraphNodes([])
    dispatchRootGraphEvent('configured')

    expect(resolved.value[0]?.status).toBe('unknown')
  })

  it('resolves promoted subgraph inputs from their host input widgetId', () => {
    const node = makeSubgraphNode(1, [
      fromPartial<INodeInputSlot>({
        name: 'seed',
        label: 'renamed_seed',
        widgetId: entitySeed
      })
    ])
    setRootGraphNodes([node])

    const appModeStore = useAppModeStore()
    appModeStore.selectedInputs = [[entitySeed, 'seed']]

    const resolved = useResolvedSelectedInputs()

    expect(resolved.value[0]).toMatchObject({
      status: 'resolved',
      node,
      displayName: 'seed',
      widget: { name: 'seed', label: 'renamed_seed', widgetId: entitySeed }
    })
  })

  it('resolves duplicate names by exact widget id', () => {
    const firstId = widgetId(rootGraphId, toNodeId(1), 'duplicate')
    const secondId = widgetId(rootGraphId, toNodeId(1), 'duplicate#1')
    const node = fromAny<LGraphNode, unknown>({
      id: 1,
      inputs: [],
      isSubgraphNode: () => false,
      widgets: [
        { name: 'duplicate', widgetId: firstId },
        { name: 'duplicate', widgetId: secondId }
      ]
    })
    setRootGraphNodes([node])
    useAppModeStore().selectedInputs = [[secondId, 'second']]

    const resolved = useResolvedSelectedInputs()

    expect(resolved.value[0]).toMatchObject({
      status: 'resolved',
      widget: { widgetId: secondId }
    })
  })

  it("resolves the inputs it is given instead of the author's selection", () => {
    const node = makeNode(1, ['seed', 'steps'])
    setRootGraphNodes([node])
    useAppModeStore().selectedInputs = [[entitySeed, 'seed']]
    const steps = `${rootGraphId}:1:steps` as WidgetId

    const resolved = useResolvedSelectedInputs(() => [[steps, 'steps']])

    expect(resolved.value).toEqual([
      expect.objectContaining({ status: 'resolved', widgetId: steps })
    ])
  })
})
