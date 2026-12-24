import { placeBox } from '@comfyorg/graph-model/arrange/arrange'
import type { Placement } from '@comfyorg/graph-model/arrange/arrange'
import { selectionResizer } from '@comfyorg/graph-model/arrange/selectionResize'
import type {
  SelectionBox,
  SelectionResizeEdges,
} from '@comfyorg/graph-model/arrange/selectionResize'
import type { UUID } from '@comfyorg/graph-model/uuid'
import { layoutStore } from '@comfyorg/graph-state/layout/layoutStore'
import { readMountedNodeResize } from '@comfyorg/graph-state/layout/mountedNodeSizes'
import type { NodeResizeContract } from '@comfyorg/graph-state/layout/mountedNodeSizes'
import { LayoutSource } from '@comfyorg/graph-state/layout/types'
import type { LGraphCanvas, LGraphNode } from '@comfyorg/litegraph/litegraph'
import { LiteGraph } from '@comfyorg/litegraph/litegraph'
import { isResizable, nodeBox } from '@comfyorg/litegraph/utils/arrange'
import type {
  Bounds,
  Point2D,
  Size2D,
} from '@comfyorg/shared-frontend-utils/geometry'
import { tryOnScopeDispose } from '@vueuse/core'
import { noop } from 'es-toolkit'
import { computed, shallowRef, watch } from 'vue'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { isLGraphNode, isSelectOnly } from '@/utils/litegraphUtil'

function classicResizeContractOf(
  node: LGraphNode,
): NodeResizeContract | undefined {
  if (!isResizable(node)) return
  const box = nodeBox(node)
  const outside = {
    width: box.width - node.size[0],
    height: box.height - node.size[1],
  }
  return {
    minAt: () => {
      const [width, height] = node.computeSize()
      return { width: width + outside.width, height: height + outside.height }
    },
    requestedSize: ({ width, height }) => ({
      width: width - outside.width,
      height: height - outside.height,
    }),
  }
}

function resizeContractOf(node: LGraphNode): NodeResizeContract | undefined {
  if (!LiteGraph.vueNodesMode) return classicResizeContractOf(node)
  return node.graph ? readMountedNodeResize(node.graph, node.id) : undefined
}

function acceptsResize(canvas: LGraphCanvas, nodes: LGraphNode[]): boolean {
  return (
    !canvas.read_only &&
    !isSelectOnly(canvas) &&
    !nodes.some((node) => node.pinned)
  )
}

export function resizableSelection(
  canvas: LGraphCanvas,
): LGraphNode[] | undefined {
  const items = [...canvas.selectedItems]
  if (items.length < 2 || !items.every(isLGraphNode)) return
  if (!acceptsResize(canvas, items)) return
  return items.some(resizeContractOf) ? items : undefined
}

interface ResizeMember {
  node: LGraphNode
  placement: Placement
  size: Size2D
  contract?: NodeResizeContract
}

function memberOf(node: LGraphNode): ResizeMember {
  return {
    node,
    placement: {
      position: { x: node.pos[0], y: node.pos[1] },
      box: nodeBox(node),
    },
    size: { width: node.size[0], height: node.size[1] },
    contract: resizeContractOf(node),
  }
}

function isFiniteSize({ width, height }: Size2D): boolean {
  return Number.isFinite(width) && Number.isFinite(height)
}

function selectionBoxOf({
  placement: { box },
  contract,
}: ResizeMember): SelectionBox {
  const minimum = contract?.minAt(box.width)
  return minimum && isFiniteSize(minimum)
    ? { ...box, minWidth: minimum.width, minHeight: minimum.height }
    : { ...box, moveOnly: true }
}

function isSameLength(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.01
}

function boundsAt(
  { placement, size, contract }: ResizeMember,
  drawn: Bounds,
): Bounds {
  const requested = contract?.requestedSize(drawn) ?? size
  return {
    ...placeBox(placement, { ...placement.box, ...drawn }).position,
    width: isSameLength(drawn.width, placement.box.width)
      ? size.width
      : requested.width,
    height: isSameLength(drawn.height, placement.box.height)
      ? size.height
      : requested.height,
  }
}

function isStillInGraph(node: LGraphNode): boolean {
  return node.graph?.getNodeById(node.id) === node
}

interface ResizeDrag {
  rootGraphId: UUID
  edges: SelectionResizeEdges
  members: ResizeMember[]
  resize: (delta: Point2D) => Bounds[]
  finish: () => void
}

function writeBounds(
  { rootGraphId, members }: ResizeDrag,
  boundsOf: (member: ResizeMember, index: number) => Bounds,
) {
  layoutStore.batchUpdateNodeBounds(
    rootGraphId,
    members.flatMap((member, index) =>
      isStillInGraph(member.node)
        ? [{ nodeId: member.node.id, bounds: boundsOf(member, index) }]
        : [],
    ),
    { source: LayoutSource.Vue },
  )
}

export function useSelectionResizeSession() {
  const canvasStore = useCanvasStore()
  const workflowStore = useWorkflowStore()
  const drag = shallowRef<ResizeDrag | null>(null)

  function end(action: 'commit' | 'rollback') {
    const current = drag.value
    if (!current) return
    drag.value = null
    if (action === 'rollback')
      writeBounds(current, ({ placement, size }) => ({
        ...placement.position,
        ...size,
      }))
    current.finish()
  }

  function cancel() {
    end('rollback')
  }

  function commit() {
    end('commit')
  }

  function start(edges: SelectionResizeEdges): boolean {
    const { canvas, rootGraphId } = canvasStore
    const nodes = canvas && resizableSelection(canvas)
    if (drag.value || !nodes || !rootGraphId) return false
    const members = nodes.map(memberOf)
    drag.value = {
      rootGraphId,
      edges,
      members,
      resize: selectionResizer(members.map(selectionBoxOf), edges),
      finish:
        workflowStore.activeWorkflow?.changeTracker.beginPreview(cancel) ??
        noop,
    }
    return true
  }

  function preview(delta: Point2D) {
    const current = drag.value
    if (!current) return
    const { canvas } = canvasStore
    const nodes = current.members.map(({ node }) => node)
    if (!canvas || !acceptsResize(canvas, nodes)) return cancel()
    const resized = current.resize(delta)
    writeBounds(current, (member, i) => boundsAt(member, resized[i]))
  }

  watch(() => canvasStore.currentGraph, cancel, { flush: 'sync' })
  tryOnScopeDispose(cancel)

  return {
    isResizing: computed(() => drag.value !== null),
    draggedEdges: computed(() => drag.value?.edges),
    start,
    preview,
    commit,
    cancel,
  }
}
