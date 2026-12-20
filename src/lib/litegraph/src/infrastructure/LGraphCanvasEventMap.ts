import type {
  LGraph,
  LGraphGroup,
  LGraphNode,
  Subgraph,
  SubgraphNode,
} from '@comfyorg/graph-model/entityRegistry'

import type { LGraphButton } from '@/lib/litegraph/src/LGraphButton'

import type { SerializedNodeId } from '@comfyorg/graph-model/nodeId'
import type { ConnectingLink } from '@comfyorg/graph-model/slots'

import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'

export interface LGraphCanvasEventMap {
  'litegraph:set-graph': {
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

  'litegraph:node-title-button-clicked': {
    node: LGraphNode
    button: LGraphButton
  }

  'litegraph:ghost-placement': {
    active: boolean
    nodeId: SerializedNodeId
  }

  'litegraph:read-only-changed': {
    readOnly: boolean
  }

  'litegraph:dragging-items-changed': {
    dragging: boolean
  }
}
