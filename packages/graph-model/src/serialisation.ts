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

/**
 * An object that implements custom pre-serialization logic via {@link Serializable.asSerializable}.
 */
export interface Serializable<SerializableObject> {
  /**
   * Prepares this object for serialization.
   * Creates a partial shallow copy of itself, with only the properties that should be serialized.
   * @returns An object that can immediately be serialized to JSON.
   */
  asSerialisable(): SerializableObject
}

interface BaseExportedGraph {
  /** Unique graph ID.  Automatically generated if not provided. */
  id: UUID
  /** The revision number of this graph. Not automatically incremented; intended for use by a downstream save function. */
  revision: number
  config?: LGraphConfig
  /** Details of the appearance and location of subgraphs shown in this graph. Similar to */
  subgraphs?: ExportedSubgraphInstance[]
  /** Definitions of re-usable objects that are referenced elsewhere in this exported graph. */
  definitions?: {
    /** The base definition of subgraphs used in this workflow. That is, what you see when you open / edit a subgraph. */
    subgraphs?: ExportedSubgraph[]
  }
  extensions?: ExtensionPayload
}

interface SerializableGraphState {
  /** Counter, not an id — brand at the point a group is constructed. */
  lastGroupId: number
  lastNodeId: number
  lastLinkId: number
  lastRerouteId: number
}

export interface SerializableGraph extends BaseExportedGraph {
  /** Schema version.  @remarks Version bump should add to const union, which is used to narrow type during deserialize. */
  version: 0 | 1
  state: SerializableGraphState
  groups?: ISerializedGroup[]
  nodes?: ISerializedNode[]
  links?: SerializableLLink[]
  floatingLinks?: SerializableLLink[]
  reroutes?: SerializableReroute[]
  extra?: LGraphExtra
}

type ExtensionPayload = Record<string, unknown>

export type ISerializableNodeInput = Omit<
  INodeInputSlot,
  'boundingRect' | 'widget' | 'link'
> & {
  link?: number | null
  widget?: { name: string }
}
export type ISerializableNodeOutput = Omit<
  INodeOutputSlot,
  'boundingRect' | '_data' | 'links'
> & {
  links?: number[] | null
  widget?: { name: string }
}

/** Serialized LGraphNode */
export interface ISerializedNode {
  title?: string
  id: SerializedNodeId
  type: string
  pos: Point
  size: Size
  flags: INodeFlags
  order: number
  mode: number
  outputs?: ISerializableNodeOutput[]
  inputs?: ISerializableNodeInput[]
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
   * See example in https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite/blob/8629188458dc6cb832f871ece3bd273507e8a766/web/js/VHS.core.js#L59-L84
   */
  widgets_values?: TWidgetValue[]
  widgets_values_named?: Record<string, TWidgetValue>
  extensions?: ExtensionPayload
}

/** Properties of nodes that are used by subgraph instances. */
type NodeSubgraphSharedProps = Omit<
  ISerializedNode,
  'properties' | 'showAdvanced'
>

/** A single instance of a subgraph; where it is used on a graph, any customization to shape / color etc. */
export interface ExportedSubgraphInstance extends NodeSubgraphSharedProps {
  /**
   * The ID of the actual subgraph definition.
   * @see {@link ExportedSubgraph.subgraphs}
   */
  type: SubgraphId
  /** Custom properties for this subgraph instance */
  properties?: Dictionary<NodeProperty | undefined>
}

/**
 * Original implementation from static litegraph.d.ts
 * Maintained for backwards compat
 */
export interface ISerializedGraph extends BaseExportedGraph {
  last_node_id: SerializedNodeId
  last_link_id: number
  nodes: ISerializedNode[]
  links: SerializedLLinkArray[]
  floatingLinks?: SerializableLLink[]
  groups: ISerializedGroup[]
  version: LiteGraphGlobal['VERSION']
  extra?: LGraphExtra
}

/**
 * Defines a subgraph and its contents.
 * Can be referenced multiple times in a schema.
 */
export interface ExportedSubgraph extends SerializableGraph {
  /** The display name of the subgraph. */
  name: string
  /** Optional category for organizing subgraph blueprints in the node library. */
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

/** Properties shared by subgraph and node I/O slots. */
type SubgraphIOShared = Omit<
  INodeSlot,
  'boundingRect' | 'nameLocked' | 'locked' | 'removable'
>

/** Subgraph I/O slots */
export interface SubgraphIO extends SubgraphIOShared {
  /** Slot ID (internal; never changes once instantiated). */
  id: UUID
  /** The data type this slot uses. Unlike nodes, this does not support legacy numeric types. */
  type: string
  /** Links connected to this slot, or `undefined` if not connected. An output slot should only ever have one link. */
  linkIds?: number[]
}

/** A reference to a node widget shown in the parent graph */
export interface ExposedWidget {
  /** The ID of the node (inside the subgraph) that the widget belongs to. */
  id: SerializedNodeId
  /** The name of the widget to show in the parent graph. */
  name: string
}

/** Serialized LGraphGroup */
export interface ISerializedGroup {
  id: number
  title: string
  bounding: number[]
  color?: string
  font_size?: number
  flags?: IGraphGroupFlags
}

/** Items copied from the canvas */
export interface ClipboardItems {
  nodes?: ISerializedNode[]
  groups?: ISerializedGroup[]
  reroutes?: SerializableReroute[]
  links?: SerializableLLink[]
  subgraphs?: ExportedSubgraph[]
}

export interface SerializableReroute {
  id: number
  parentId?: number
  pos: Point
  linkIds: number[]
  floating?: FloatingRerouteSlot
}

export interface SerializableLLink extends LinkPresentation {
  /** Link ID */
  id: number
  /** Output node ID */
  origin_id: SerializedNodeId
  /** Output slot index */
  origin_slot: number
  /** Input node ID */
  target_id: SerializedNodeId
  /** Input slot index */
  target_slot: number
  /** Data type of the link */
  type: ISlotType
  /** ID of the last reroute (from input to output) that this link passes through, otherwise `undefined` */
  parentId?: number
}

export interface ExportedSubgraphIONode {
  id: SerializedNodeId
  bounding: [number, number, number, number]
  pinned?: boolean
}

/** @deprecated Use {@link ISerializableNodeInput}. */
export type ISerialisableNodeInput = ISerializableNodeInput

/** @deprecated Use {@link ISerializableNodeOutput}. */
export type ISerialisableNodeOutput = ISerializableNodeOutput

/** @deprecated Use {@link ISerializedGraph}. */
export type ISerialisedGraph = ISerializedGraph

/** @deprecated Use {@link ISerializedGroup}. */
export type ISerialisedGroup = ISerializedGroup

/** @deprecated Use {@link ISerializedNode}. */
export type ISerialisedNode = ISerializedNode

/** @deprecated Use {@link SerializableGraph}. */
export type SerialisableGraph = SerializableGraph

/** @deprecated Use {@link SerializableLLink}. */
export type SerialisableLLink = SerializableLLink

/** @deprecated Use {@link SerializableReroute}. */
export type SerialisableReroute = SerializableReroute
