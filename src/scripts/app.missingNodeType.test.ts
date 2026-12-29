import { fromPartial } from '@total-typescript/shoehorn'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { ref } from 'vue'

import type { useExtensionService } from '@/platform/extensions/services/extensionService'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { ChangeTracker } from '@/scripts/changeTracker'
import { createNode } from '@/utils/createNode'

import { ComfyApp, sanitizeNodeName } from './app'

vi.mock(import('@vueuse/router'), () => ({ useRouteHash: () => ref('') }))
vi.mock(import('@/utils/createNode'), { spy: true })
vi.mock(import('@/platform/workflow/core/services/workflowService'), {
  spy: true,
})

const { mockExtensionService } = vi.hoisted(() => ({
  mockExtensionService: {
    invokeExtensions: vi.fn(),
    invokeExtensionsAsync: vi.fn(),
    invokeNodeCreated: vi.fn(),
  },
}))

const mockWorkflowService = {
  beforeLoadNewGraph: vi.fn(),
  afterLoadNewGraph: vi.fn(),
  showPendingWarnings: vi.fn(),
  restoreRetainedWorkflow: vi.fn(),
}

vi.mock(import('@/platform/extensions/services/extensionService'), () => ({
  isGraphLoadHookOrigin: vi.fn(() => false),
  useExtensionService: vi.fn(() =>
    fromPartial<ReturnType<typeof useExtensionService>>(mockExtensionService),
  ),
}))

import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'

import { LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { LGraph, LGraphCanvas } from '@/lib/litegraph/src/litegraph'

type WorkflowService = ReturnType<typeof useWorkflowService>

function createWorkflowGraphData(): ComfyWorkflowJSON {
  return {
    last_node_id: 0,
    last_link_id: 0,
    nodes: [],
    links: [],
    groups: [],
    config: {},
    extra: {},
    version: 0.4,
  }
}

function savedNode(id: number, type: string, extra: object = {}) {
  return {
    id,
    type,
    pos: [0, 0] as [number, number],
    size: [200, 100] as [number, number],
    flags: {},
    order: 0,
    mode: 0,
    properties: {},
    ...extra,
  }
}

describe('missing node types during load', () => {
  let app: ComfyApp

  beforeEach(() => {
    vi.mocked(createNode).mockResolvedValue(null)
    vi.mocked(useWorkflowService).mockReturnValue(
      fromPartial<WorkflowService>(mockWorkflowService),
    )
    mockWorkflowService.beforeLoadNewGraph.mockReturnValue(vi.fn())
    mockWorkflowService.afterLoadNewGraph.mockResolvedValue(undefined)
    mockExtensionService.invokeExtensions.mockReturnValue([])
    mockExtensionService.invokeExtensionsAsync.mockResolvedValue(undefined)
    app = new ComfyApp()
    app.canvas = fromPartial<LGraphCanvas>({
      graph: fromPartial<LGraph>({ change: vi.fn() }),
      draw: vi.fn(),
      selectItems: vi.fn(),
      setDirty: vi.fn(),
      setGraph: vi.fn(),
      finalizeGhostPlacement: vi.fn(),
    })
    ChangeTracker.resetCanvasTrackerForTest()
    useWorkflowStore().activeWorkflow = null
  })

  it('r3-repro-r5066355269: node onConfigure serializing the root graph sees the original missing type', async () => {
    const observerType = 'TestNodeConfigureObserver'
    const missingType = 'A&B'
    let snapshot: ReturnType<LGraph['serialize']> | undefined
    let placeholderLiveType: string | undefined

    class ObserverNode extends LGraphNode {
      override onConfigure(): void {
        const root = this.graph?.rootGraph
        if (!root) return
        snapshot = root.serialize()
        placeholderLiveType = root.getNodeById(toNodeId(2))?.type
      }
    }

    LiteGraph.registerNodeType(observerType, ObserverNode)
    onTestFinished(() => {
      delete LiteGraph.registered_node_types[observerType]
    })

    app.canvasElRef.value = document.createElement('canvas')
    Reflect.set(app, 'rootGraphInternal', app.createRootGraph())
    const workflow = {
      ...createWorkflowGraphData(),
      last_node_id: 2,
      nodes: [savedNode(1, observerType), savedNode(2, missingType)],
    } satisfies ComfyWorkflowJSON

    await app.loadGraphData(workflow, false, true, null)

    const captured = snapshot?.nodes.find((node) => node.id === 2)
    expect(captured?.type).toBe(missingType)
    expect(JSON.stringify(snapshot)).not.toContain('comfyOriginalMissingType')
    expect(placeholderLiveType).toBe(sanitizeNodeName(missingType))
    expect(app.rootGraph.getNodeById(toNodeId(2))?.type).toBe(
      sanitizeNodeName(missingType),
    )
  })

  it('r3-extensions-note: keeps an extension-owned extensions.comfyOriginalMissingType on a missing placeholder', async () => {
    const missingType = 'A&B'
    app.canvasElRef.value = document.createElement('canvas')
    Reflect.set(app, 'rootGraphInternal', app.createRootGraph())
    const workflow = {
      ...createWorkflowGraphData(),
      last_node_id: 1,
      nodes: [
        savedNode(1, missingType, {
          extensions: { comfyOriginalMissingType: 'owned-by-extension' },
        }),
      ],
    } satisfies ComfyWorkflowJSON

    await app.loadGraphData(workflow, false, true, null)

    const live = app.rootGraph.getNodeById(toNodeId(1))
    expect(live?.constructor).toBe(LGraphNode)
    expect(live?.type).toBe(sanitizeNodeName(missingType))
    const saved = app.rootGraph.serialize()
    expect(saved.nodes[0]?.type).toBe(missingType)
    expect(Reflect.get(saved.nodes[0] ?? {}, 'extensions')).toEqual({
      comfyOriginalMissingType: 'owned-by-extension',
    })
  })

  it('r3-repro-r5066355269: node onConfigure sees the original missing type when its stripped form is registered', async () => {
    const observerType = 'TestNodeConfigureObserver'
    const registered = 'AB'
    const missingType = 'A&B'
    let snapshot: ReturnType<LGraph['serialize']> | undefined

    class ObserverNode extends LGraphNode {
      override onConfigure(): void {
        const root = this.graph?.rootGraph
        if (root) snapshot = root.serialize()
      }
    }

    LiteGraph.registerNodeType(observerType, ObserverNode)
    LiteGraph.registerNodeType(registered, class extends LGraphNode {})
    onTestFinished(() => {
      delete LiteGraph.registered_node_types[observerType]
      delete LiteGraph.registered_node_types[registered]
    })

    app.canvasElRef.value = document.createElement('canvas')
    Reflect.set(app, 'rootGraphInternal', app.createRootGraph())
    const workflow = {
      ...createWorkflowGraphData(),
      last_node_id: 2,
      nodes: [savedNode(1, observerType), savedNode(2, missingType)],
    } satisfies ComfyWorkflowJSON

    await app.loadGraphData(workflow, false, true, null)

    const captured = snapshot?.nodes.find((node) => node.id === 2)
    expect(captured?.type).toBe(missingType)
    expect(JSON.stringify(snapshot)).not.toContain('comfyOriginalMissingType')
    const live = app.rootGraph.getNodeById(toNodeId(2))
    expect(live?.constructor).toBe(LGraphNode)
    expect(live?.type).toBe(registered)
    expect(workflow.nodes.map((node) => node.type)).toEqual([
      observerType,
      missingType,
    ])
  })

  it('r3-repro-r5066355269: node onConfigure inside a subgraph serializing the root graph sees the original missing subgraph node type', async () => {
    const observerType = 'TestSubgraphNodeConfigureObserver'
    const missingType = 'Shared: Brightness & Contrast'
    const subgraphId = '11111111-1111-4111-8111-111111111111'
    const subgraphSnapshots: ReturnType<LGraph['serialize']>[] = []
    const rootSnapshots: ReturnType<LGraph['serialize']>[] = []
    const placeholderLiveTypes: (string | undefined)[] = []

    class ObserverNode extends LGraphNode {
      override onConfigure(): void {
        const subgraph = this.graph
        if (!subgraph) return
        subgraphSnapshots.push(subgraph.serialize())
        placeholderLiveTypes.push(subgraph.getNodeById(toNodeId(7))?.type)
      }
    }

    const rootObserverType = 'TestRootNodeConfigureSubgraphObserver'
    class RootObserverNode extends LGraphNode {
      override onConfigure(): void {
        const root = this.graph?.rootGraph
        if (!root) return
        rootSnapshots.push(root.serialize())
      }
    }

    LiteGraph.registerNodeType(observerType, ObserverNode)
    LiteGraph.registerNodeType(rootObserverType, RootObserverNode)
    onTestFinished(() => {
      delete LiteGraph.registered_node_types[observerType]
      delete LiteGraph.registered_node_types[rootObserverType]
      delete LiteGraph.registered_node_types[subgraphId]
    })
    const workflow = zComfyWorkflow.parse({
      ...createWorkflowGraphData(),
      last_node_id: 7,
      nodes: [
        savedNode(1, subgraphId, { size: [200, 100] }),
        savedNode(2, subgraphId, { size: [200, 100] }),
        savedNode(3, rootObserverType),
      ],
      definitions: {
        subgraphs: [
          {
            id: subgraphId,
            version: 1,
            revision: 0,
            name: 'Shared',
            state: {
              lastNodeId: 7,
              lastLinkId: 0,
              lastGroupId: 0,
              lastRerouteId: 0,
            },
            inputNode: { id: -10, bounding: [0, 0, 120, 60] },
            outputNode: { id: -20, bounding: [200, 0, 120, 60] },
            nodes: [
              savedNode(6, observerType),
              savedNode(7, missingType, { widgets_values: ['marker'] }),
            ],
          },
        ],
      },
    })

    app.canvasElRef.value = document.createElement('canvas')
    Reflect.set(app, 'rootGraphInternal', app.createRootGraph())
    await app.loadGraphData(workflow, false, true, null)

    expect(subgraphSnapshots.length).toBeGreaterThan(0)
    expect(
      subgraphSnapshots.map(
        (snapshot) => snapshot.nodes.find((node) => node.id === 7)?.type,
      ),
    ).toEqual(subgraphSnapshots.map(() => missingType))
    expect(
      subgraphSnapshots.filter((snapshot) =>
        JSON.stringify(snapshot).includes('comfyOriginalMissingType'),
      ),
    ).toEqual([])
    expect(rootSnapshots.length).toBeGreaterThan(0)
    expect(
      rootSnapshots.map(
        (snapshot) =>
          (snapshot.definitions?.subgraphs ?? [])
            .flatMap((definition) => definition.nodes)
            .find((node) => node?.id === 7)?.type,
      ),
    ).toEqual(rootSnapshots.map(() => missingType))
    expect(
      rootSnapshots.filter((snapshot) =>
        JSON.stringify(snapshot).includes('comfyOriginalMissingType'),
      ),
    ).toEqual([])
    expect(placeholderLiveTypes).toEqual(
      subgraphSnapshots.map(() => sanitizeNodeName(missingType)),
    )
  })

  it('r3-extensions-note: keeps extensions.comfyOriginalMissingType on a missing subgraph placeholder', async () => {
    const missingType = 'Shared: Brightness & Contrast'
    const subgraphId = '11111111-1111-4111-8111-111111111111'
    onTestFinished(() => {
      delete LiteGraph.registered_node_types[subgraphId]
    })
    const workflow = zComfyWorkflow.parse({
      ...createWorkflowGraphData(),
      last_node_id: 7,
      nodes: [savedNode(1, subgraphId, { size: [200, 100] })],
      definitions: {
        subgraphs: [
          {
            id: subgraphId,
            version: 1,
            revision: 0,
            name: 'Shared',
            state: {
              lastNodeId: 7,
              lastLinkId: 0,
              lastGroupId: 0,
              lastRerouteId: 0,
            },
            inputNode: { id: -10, bounding: [0, 0, 120, 60] },
            outputNode: { id: -20, bounding: [200, 0, 120, 60] },
            nodes: [
              savedNode(7, missingType, {
                extensions: { comfyOriginalMissingType: 'owned-by-extension' },
              }),
            ],
          },
        ],
      },
    })

    app.canvasElRef.value = document.createElement('canvas')
    Reflect.set(app, 'rootGraphInternal', app.createRootGraph())
    await app.loadGraphData(workflow, false, true, null)

    const saved = app.rootGraph.serialize()
    const savedInner = (saved.definitions?.subgraphs ?? [])
      .flatMap((definition) => definition.nodes)
      .find((node) => node?.id === 7)
    assert(savedInner)
    expect(savedInner.type).toBe(missingType)
    expect(Reflect.get(savedInner, 'extensions')).toEqual({
      comfyOriginalMissingType: 'owned-by-extension',
    })
  })

  it('r4-repro-6534117116: synchronous onAdded, onNodeAdded, and node:added listeners see sanitized missing placeholder type while serialization keeps original', async () => {
    const missingRootType = 'Missing: Brightness & Contrast'
    const missingSubgraphType = 'Shared: Brightness & Contrast'
    const subgraphId = '22222222-2222-4222-8222-222222222222'
    const onAddedTypes: Record<string, string | undefined> = {}
    const onNodeAddedTypes: Record<string, string | undefined> = {}
    const nodeAddedEventTypes: Record<string, string | undefined> = {}
    let serializedDuringAdd: ReturnType<LGraph['serialize']> | undefined

    const originalProtoOnAdded = LGraphNode.prototype.onAdded
    LGraphNode.prototype.onAdded = function (this: LGraphNode, graph: LGraph) {
      if (this.id === toNodeId(1) || this.id === toNodeId(7))
        onAddedTypes[String(this.id)] = this.type
      return originalProtoOnAdded?.call(this, graph)
    }
    onTestFinished(() => {
      LGraphNode.prototype.onAdded = originalProtoOnAdded
      delete LiteGraph.registered_node_types[subgraphId]
    })

    app.canvasElRef.value = document.createElement('canvas')
    const rootGraph = app.createRootGraph()
    rootGraph.onNodeAdded = (node) => {
      if (node.id === toNodeId(1)) {
        onNodeAddedTypes['1'] = node.type
        serializedDuringAdd = rootGraph.serialize()
      }
    }
    rootGraph.events.addEventListener('node:added', (event) => {
      if (event.detail.node.id === toNodeId(1))
        nodeAddedEventTypes['1'] = event.detail.node.type
    })
    Reflect.set(app, 'rootGraphInternal', rootGraph)

    const workflow = zComfyWorkflow.parse({
      ...createWorkflowGraphData(),
      last_node_id: 7,
      nodes: [
        savedNode(1, missingRootType),
        savedNode(2, subgraphId, { size: [200, 100] }),
      ],
      definitions: {
        subgraphs: [
          {
            id: subgraphId,
            version: 1,
            revision: 0,
            name: 'Shared',
            state: {
              lastNodeId: 7,
              lastLinkId: 0,
              lastGroupId: 0,
              lastRerouteId: 0,
            },
            inputNode: { id: -10, bounding: [0, 0, 120, 60] },
            outputNode: { id: -20, bounding: [200, 0, 120, 60] },
            nodes: [savedNode(7, missingSubgraphType)],
          },
        ],
      },
    })

    await app.loadGraphData(workflow, false, true, null)

    expect(onNodeAddedTypes['1']).toBe(sanitizeNodeName(missingRootType))
    expect(nodeAddedEventTypes['1']).toBe(sanitizeNodeName(missingRootType))
    expect(onAddedTypes['1']).toBe(sanitizeNodeName(missingRootType))
    expect(onAddedTypes['7']).toBe(sanitizeNodeName(missingSubgraphType))
    expect(serializedDuringAdd?.nodes.find((node) => node.id === 1)?.type).toBe(
      missingRootType,
    )
    expect(JSON.stringify(serializedDuringAdd)).not.toContain(
      'comfyOriginalMissingType',
    )
  })
})
