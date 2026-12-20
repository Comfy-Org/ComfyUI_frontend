import type {
  LGraphConfig,
  LGraphExtra,
  SubgraphId,
  IGraphGroupFlags,
  LiteGraphGlobal,
} from './entityRegistry'
import type { UUID } from './uuid'
import type { LinkPresentation } from './linkPresentation'

import type { NodeProperty } from './nodeProperty'
import type { SerializedNodeId } from './nodeId'

import type { FloatingRerouteSlot } from './rerouteChain'
import type { Dictionary, INodeFlags, INodeSlot, ISlotType } from './interfaces'
import type {
  PointTuple as Point,
  SizeTuple as Size,
} from '@comfyorg/shared-frontend-utils/geometry'
import type { INodeInputSlot, INodeOutputSlot } from './slots'
import type { RenderShape } from './globalEnums'
import type { SerializedLLinkArray } from './serialisedLinkTuple'
import type { TWidgetValue } from './widgets'

export type RendererType = 'LG' | 'Vue' | 'Vue-corrected'

export interface Serializable<SerializableObject> {
  /**
   * Creates a partial shallow copy of itself, with only the properties that should be serialized.
   * @returns An object that can immediately be serialized to JSON.
   */
  asSerialisable(): SerializableObject
}

interface BaseExportedGraph {
  id: UUID
  revision: number
  config?: LGraphConfig
  subgraphs?: ExportedSubgraphInstance[]
  definitions?: {
    subgraphs?: ExportedSubgraph[]
  }
  extensions?: ExtensionPayload
}

interface SerializableGraphState {
  lastGroupId: number
  lastNodeId: number
  lastLinkId: number
  lastRerouteId: number
}

export interface SerialisableGraph extends BaseExportedGraph {
  version: 0 | 1
  state: SerializableGraphState
  groups?: ISerialisedGroup[]
  nodes?: ISerialisedNode[]
  links?: SerialisableLLink[]
  floatingLinks?: SerialisableLLink[]
  reroutes?: SerialisableReroute[]
  extra?: LGraphExtra
}

type ExtensionPayload = Record<string, unknown>

export type ISerialisableNodeInput = Omit<
  INodeInputSlot,
  'boundingRect' | 'widget' | 'link'
> & {
  link?: number | null
  widget?: { name: string }
}
export type ISerialisableNodeOutput = Omit<
  INodeOutputSlot,
  'boundingRect' | '_data' | 'links'
> & {
  links?: number[] | null
  widget?: { name: string }
}

export interface ISerialisedNode {
  title?: string
  id: SerializedNodeId
  type: string
  pos: Point
  size: Size
  flags: INodeFlags
  order: number
  mode: number
  outputs?: ISerialisableNodeOutput[]
  inputs?: ISerialisableNodeInput[]
  properties?: Dictionary<NodeProperty | undefined>
  shape?: RenderShape
  boxcolor?: string
  color?: string
  bgcolor?: string
  showAdvanced?: boolean
  /**
   * Note: Some custom nodes overrides the `widgets_values` property to an
   * object that has `length` property and index access. It is not safe to call
   * any array methods on it.
   */
  widgets_values?: TWidgetValue[]
  widgets_values_named?: Record<string, TWidgetValue>
  extensions?: ExtensionPayload
}

type NodeSubgraphSharedProps = Omit<
  ISerialisedNode,
  'properties' | 'showAdvanced'
>

export interface ExportedSubgraphInstance extends NodeSubgraphSharedProps {
  type: SubgraphId
  properties?: Dictionary<NodeProperty | undefined>
}

export interface ISerialisedGraph extends BaseExportedGraph {
  last_node_id: SerializedNodeId
  last_link_id: number
  nodes: ISerialisedNode[]
  links: SerializedLLinkArray[]
  floatingLinks?: SerialisableLLink[]
  groups: ISerialisedGroup[]
  version: LiteGraphGlobal['VERSION']
  extra?: LGraphExtra
}

export interface ExportedSubgraph extends SerialisableGraph {
  name: string
  category?: string
  /** Optional description shown as tooltip when hovering over the subgraph node. */
  description?: string
  inputNode: ExportedSubgraphIONode
  outputNode: ExportedSubgraphIONode
  /** Ordered list of inputs to the subgraph itself. Similar to a reroute, with the input side in the graph, and the output side in the subgraph. */
  inputs?: SubgraphIO[]
  /** Ordered list of outputs from the subgraph itself. Similar to a reroute, with the input side in the subgraph, and the output side in the graph. */
  outputs?: SubgraphIO[]
  /** A list of node widgets displayed in the parent graph, on the subgraph object. */
  widgets?: ExposedWidget[]
}

type SubgraphIOShared = Omit<
  INodeSlot,
  'boundingRect' | 'nameLocked' | 'locked' | 'removable'
>

export interface SubgraphIO extends SubgraphIOShared {
  /** Slot ID (internal; never changes once instantiated). */
  id: UUID
  type: string
  /** Links connected to this slot, or `undefined` if not connected. An output slot should only ever have one link. */
  linkIds?: number[]
}

/** A reference to a node widget shown in the parent graph */
export interface ExposedWidget {
  /** The ID of the node (inside the subgraph) that the widget belongs to. */
  id: SerializedNodeId
  name: string
}

export interface ISerialisedGroup {
  id: number
  title: string
  bounding: number[]
  color?: string
  font_size?: number
  flags?: IGraphGroupFlags
}

export interface ClipboardItems {
  nodes?: ISerialisedNode[]
  groups?: ISerialisedGroup[]
  reroutes?: SerialisableReroute[]
  links?: SerialisableLLink[]
  subgraphs?: ExportedSubgraph[]
}

export interface SerialisableReroute {
  id: number
  parentId?: number
  pos: Point
  linkIds: number[]
  floating?: FloatingRerouteSlot
}

export interface SerialisableLLink extends LinkPresentation {
  id: number
  origin_id: SerializedNodeId
  origin_slot: number
  target_id: SerializedNodeId
  target_slot: number
  type: ISlotType
  /** ID of the last reroute (from input to output) that this link passes through, otherwise `undefined` */
  parentId?: number
}

export interface ExportedSubgraphIONode {
  id: SerializedNodeId
  bounding: [number, number, number, number]
  pinned?: boolean
}
