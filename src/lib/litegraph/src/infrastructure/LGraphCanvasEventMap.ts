import type {
  LGraph,
  LGraphGroup,
  LGraphNode,
  Subgraph,
  SubgraphNode
} from '@comfyorg/graph-model/entityRegistry'

import type { LGraphButton } from '@/lib/litegraph/src/LGraphButton'

import type { NodeId, SerializedNodeId } from '@comfyorg/graph-model/nodeId'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'
import type { Point2D } from '@comfyorg/shared-frontend-utils/geometry'
import type { ConnectingLink } from '@comfyorg/graph-model/slots'

import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'

export interface LGraphCanvasEventMap {
  /** The active graph has changed. */
  'litegraph:set-graph': {
    /** The new active graph. */
    newGraph: LGraph | Subgraph
    /** The old active graph, or `null` if there was no active graph. */
    oldGraph: LGraph | Subgraph | null | undefined
  }
  'subgraph-opened': {
    subgraph: Subgraph
    closingGraph: LGraph
    fromNode: SubgraphNode
  }

  /** Dispatched after a group of items has been converted to a subgraph*/
  'subgraph-converted': {
    subgraphNode: SubgraphNode
  }

  'litegraph:canvas':
    | { subType: 'before-change' | 'after-change' }
    | {
        subType: 'empty-release'
        originalEvent?: CanvasPointerEvent
        linkReleaseContext?: { links: ConnectingLink[] }
      }
    | {
        subType: 'group-double-click'
        originalEvent?: CanvasPointerEvent
        group: LGraphGroup
      }
    | {
        subType: 'empty-double-click'
        originalEvent?: CanvasPointerEvent
      }
    | {
        subType: 'node-double-click'
        originalEvent?: CanvasPointerEvent
        node: LGraphNode
      }

  /** A title button on a node was clicked. */
  'litegraph:node-title-button-clicked': {
    node: LGraphNode
    button: LGraphButton
  }

  /** Ghost placement mode has started or ended. */
  'litegraph:ghost-placement': {
    active: boolean
    nodeId: SerializedNodeId
  }

  /** The canvas read-only state has changed. */
  'litegraph:read-only-changed': {
    readOnly: boolean
  }

  /** A subgraph input or output slot asked to have its label renamed. */
  'litegraph:rename-io-slot': {
    subgraph: Subgraph
    socket: { nodeId: NodeId; slot: number; direction: SlotDirection }
    position: Point2D
  }

  /** Item dragging has started or ended. */
  'litegraph:dragging-items-changed': {
    dragging: boolean
  }
}
