import type { Positionable } from '@comfyorg/graph-model/interfaces'
import type {
  INodeInputSlot,
  INodeOutputSlot
} from '@comfyorg/graph-model/slots'
import { CustomEventTarget } from '@/lib/litegraph/src/infrastructure/CustomEventTarget'
import type { LGraphEventMap } from '@comfyorg/graph-model/LGraphEventMap'
import { Rectangle } from '@/lib/litegraph/src/infrastructure/Rectangle'
import type {
  ISerialisedGraph,
  LGraph,
  LGraphGroup,
  LinkNetwork,
  SerialisableGraph
} from '@/lib/litegraph/src/litegraph'
import {
  LGraphEventMode,
  LGraphNode,
  LLink
} from '@/lib/litegraph/src/litegraph'
import { fromPartial } from '@total-typescript/shoehorn'
import { vi } from 'vitest'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import type { ChangeTracker } from '@/scripts/changeTracker'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import { toGroupId } from '@comfyorg/graph-model/groupId'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import { usePreviewExposureStore } from '@/stores/previewExposureStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { zeroUuid } from '@comfyorg/graph-model/uuid'

export function createNodeState(overrides: Partial<NodeState> = {}): NodeState {
  return {
    flags: {},
    graphId: zeroUuid,
    id: toNodeId(1),
    inputs: [],
    mode: LGraphEventMode.ALWAYS,
    outputs: [],
    title: 'Test Node',
    type: 'TestNode',
    ...overrides,
    properties: overrides.properties ?? {}
  }
}

export function createMockLGraphNode(
  overrides: Partial<LGraphNode> | Record<string, unknown> = {}
): LGraphNode {
  const nodeOverrides = overrides as Partial<LGraphNode>
  const size = nodeOverrides.size ?? [100, 100]
  return fromPartial<LGraphNode>({
    id: toNodeId(1),
    pos: [0, 0],
    size,
    renderingSize: size,
    title: 'Test Node',
    mode: LGraphEventMode.ALWAYS,
    flags: {},
    title_buttons: [],
    ...nodeOverrides
  })
}

export function createMockPositionable(
  overrides: Partial<Positionable> = {}
): Positionable {
  const partial: Partial<Positionable> = {
    id: toGroupId(1),
    pos: [0, 0],
    ...overrides
  }
  return partial as Positionable
}

export function createMockLGraphGroup(
  overrides: Partial<LGraphGroup> = {}
): LGraphGroup {
  const partial: Partial<LGraphGroup> = {
    id: toGroupId(1),
    pos: [0, 0],
    boundingRect: new Rectangle(0, 0, 100, 100),
    ...overrides
  }
  return partial as LGraphGroup
}

export function createMockSubgraphNode(
  subNodes: LGraphNode[],
  overrides: Partial<LGraphNode> | Record<string, unknown> = {}
): LGraphNode {
  const baseNode = createMockLGraphNode(overrides)
  return Object.assign(baseNode, {
    isSubgraphNode: () => true,
    subgraph: {
      nodes: subNodes
    }
  })
}

export function createMockLGraph(overrides: Partial<LGraph> = {}): LGraph {
  const nodes = overrides._nodes ?? []
  const byId = new Map(nodes.map((node) => [String(node.id), node]))
  const graph = fromPartial<LGraph>({
    trigger: vi.fn(),
    events: new CustomEventTarget<LGraphEventMap>(),
    _nodes: nodes,
    _groups: [],
    links: createMockLinks([]),
    getNodeById: (id: NodeId) => byId.get(String(id)) ?? null,
    ...overrides
  })
  return Object.assign(graph, { rootGraph: overrides.rootGraph ?? graph })
}

export function createMockLinkNetwork(
  overrides: Partial<LinkNetwork> = {}
): LinkNetwork {
  return {
    ...overrides
  } as LinkNetwork
}

export function createMockNodeInputSlot(
  overrides: Partial<INodeInputSlot> = {}
): INodeInputSlot {
  return {
    name: 'input',
    type: '*',
    boundingRect: [0, 0, 0, 0],
    link: null,
    ...overrides
  }
}

export function createMockNodeOutputSlot(
  overrides: Partial<INodeOutputSlot> = {}
): INodeOutputSlot {
  return {
    name: 'output',
    type: '*',
    boundingRect: [0, 0, 0, 0],
    links: null,
    ...overrides
  }
}

export function createMockLGraphNodeWithArrayBoundingRect(
  name: string
): LGraphNode {
  const node = new LGraphNode(name)
  return node
}

export function createMockFileList(files: File[]): FileList {
  const fileList = Object.assign(
    {
      length: files.length,
      item: (index: number) => files[index] ?? null,
      [Symbol.iterator]: function* () {
        yield* files
      }
    },
    files
  )
  return fileList
}

export function createMockChangeTracker(
  overrides: Partial<ChangeTracker> = {}
): ChangeTracker {
  const partial = {
    initialState: {
      last_node_id: 0,
      last_link_id: 0,
      nodes: [],
      links: [],
      groups: [],
      config: {},
      version: 0.4
    },
    activeState: {
      last_node_id: 0,
      last_link_id: 0,
      nodes: [],
      links: [],
      groups: [],
      config: {},
      version: 0.4
    },
    undoQueue: [],
    redoQueue: [],
    changeCount: 0,
    beforeChange: vi.fn(),
    afterChange: vi.fn(),
    captureCanvasState: vi.fn(),
    checkState: vi.fn(),
    deactivate: vi.fn(),
    prepareForSave: vi.fn(),
    reset: vi.fn(),
    restore: vi.fn(),
    store: vi.fn(),
    ...overrides
  }
  return partial as Partial<ChangeTracker> as ChangeTracker
}

export function createMockLoadedWorkflow(
  overrides: Partial<LoadedComfyWorkflow> | Record<string, unknown> = {}
): LoadedComfyWorkflow {
  return fromPartial<LoadedComfyWorkflow>({
    changeTracker: createMockChangeTracker(),
    graph: null,
    adoptGraph: vi.fn(),
    releaseGraph: vi.fn(),
    ...overrides
  })
}

export function createMockLLink(overrides: Partial<LLink> = {}): LLink {
  const partial: Partial<LLink> = {
    id: toLinkId(1),
    type: '*',
    origin_id: toNodeId(1),
    origin_slot: 0,
    target_id: toNodeId(2),
    target_slot: 0,
    _pos: [0, 0],
    ...overrides
  }
  return partial as LLink
}

export function createMockLinks(links: LLink[]): LGraph['links'] {
  const map = new Map<LinkId, LLink>()
  const record: Record<number, LLink> = {}
  for (const link of links) {
    map.set(link.id, link)
    record[link.id] = link
  }
  return Object.assign(map, record)
}
export function reloadSerializedGraph(
  serialized: ISerialisedGraph | SerialisableGraph,
  graphFactory: () => LGraph
): LGraph {
  const payload = JSON.parse(JSON.stringify(serialized)) as typeof serialized
  const reloaded = graphFactory()
  payload.id = reloaded.id
  useWidgetValueStore().clearGraph(payload.id)
  usePreviewExposureStore().clearGraph(payload.id)
  reloaded.configure(payload)
  return reloaded
}

export function createTestLink(
  graph: LGraph,
  sourceNode: LGraphNode,
  outputSlot: number,
  targetNode: LGraphNode,
  inputSlot: number
): LLink {
  const linkId = toLinkId(Number(graph.state.lastLinkId) + 1)
  graph.state.lastLinkId = linkId
  const link = new LLink(
    linkId,
    sourceNode.outputs[outputSlot].type,
    sourceNode.id,
    outputSlot,
    targetNode.id,
    inputSlot
  )
  if (!graph._addLink(link)) {
    throw new Error('Failed to add test link')
  }
  return link
}
