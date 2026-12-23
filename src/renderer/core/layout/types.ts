import type { GroupId } from '@comfyorg/graph-model/groupId'
import type { NodeLayout, GroupLayout } from '@comfyorg/graph-model/layout'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { RerouteId } from '@comfyorg/graph-model/rerouteId'
import type {
  Size2D,
  Point2D as Point,
  Size2D as Size,
  Bounds,
} from '@comfyorg/shared-frontend-utils/geometry'

import type { UUID } from '@/utils/uuid'

export enum LayoutSource {
  Canvas = 'canvas',
  Vue = 'vue',
}

export type { NodeId } from '@comfyorg/graph-model/nodeId'

export interface LinkLayout {
  id: LinkId
  path: Path2D
  bounds: Bounds
  centerPos: Point
  sourceNodeId: NodeId
  targetNodeId: NodeId
  sourceSlot: number
  targetSlot: number
}

export interface LinkSegmentLayout {
  linkId: LinkId
  rerouteId: RerouteId | null
  path: Path2D
  bounds: Bounds
  centerPos: Point
}

interface OperationMeta {
  timestamp: number
  actor?: string
  opId?: string
  source: LayoutSource
  graphId: UUID
  type: OperationType
}

type NodeOpBase = OperationMeta & { nodeId: NodeId }
type RerouteOpBase = OperationMeta & { rerouteId: RerouteId }

type OperationType =
  | 'moveNode'
  | 'resizeNode'
  | 'setNodeZIndex'
  | 'createNode'
  | 'deleteNode'
  | 'batchUpdateBounds'
  | 'createReroute'
  | 'deleteReroute'
  | 'moveReroute'
  | 'createGroup'
  | 'setGroupBounds'
  | 'deleteGroup'
  | 'clearGraph'

export interface MoveNodeOperation extends NodeOpBase {
  type: 'moveNode'
  position: Point
}

export interface ResizeNodeOperation extends NodeOpBase {
  type: 'resizeNode'
  size: Size2D
}

export interface SetNodeZIndexOperation extends NodeOpBase {
  type: 'setNodeZIndex'
  zIndex: number
}

export interface CreateNodeOperation extends NodeOpBase {
  type: 'createNode'
  layout: NodeLayout
}

export interface DeleteNodeOperation extends NodeOpBase {
  type: 'deleteNode'
}

export interface BatchUpdateBoundsOperation extends OperationMeta {
  type: 'batchUpdateBounds'
  nodeIds: NodeId[]
  bounds: Record<NodeId, Bounds>
}

export interface CreateRerouteOperation extends RerouteOpBase {
  type: 'createReroute'
  position: Point
}

export interface DeleteRerouteOperation extends RerouteOpBase {
  type: 'deleteReroute'
}

export interface MoveRerouteOperation extends RerouteOpBase {
  type: 'moveReroute'
  position: Point
}

type GroupOpBase = OperationMeta & {
  groupId: GroupId
}

interface CreateGroupOperation extends GroupOpBase {
  type: 'createGroup'
  layout: GroupLayout
}

export interface SetGroupBoundsOperation extends GroupOpBase {
  type: 'setGroupBounds'
  position: Point
  size: Size
}

interface DeleteGroupOperation extends GroupOpBase {
  type: 'deleteGroup'
}

interface ClearGraphOperation extends OperationMeta {
  type: 'clearGraph'
}

export type LayoutOperation =
  | MoveNodeOperation
  | ResizeNodeOperation
  | SetNodeZIndexOperation
  | CreateNodeOperation
  | DeleteNodeOperation
  | BatchUpdateBoundsOperation
  | CreateRerouteOperation
  | DeleteRerouteOperation
  | MoveRerouteOperation
  | CreateGroupOperation
  | SetGroupBoundsOperation
  | DeleteGroupOperation
  | ClearGraphOperation

export interface LayoutChange {
  type: 'create' | 'update' | 'delete'
  nodeIds: NodeId[]
  sizeChangedNodeIds: NodeId[]
  timestamp: number
  source: LayoutSource
  operation: LayoutOperation
}
