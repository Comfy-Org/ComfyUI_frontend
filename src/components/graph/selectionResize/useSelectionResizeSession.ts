import { tryOnScopeDispose } from '@vueuse/core'
import { noop } from 'es-toolkit'
import { computed, shallowRef, watch } from 'vue'

import { placeBox } from '@comfyorg/graph-model/arrange/arrange'
import type {
  Placement,
  VisualBox
} from '@comfyorg/graph-model/arrange/arrange'
import { selectionResizer } from '@comfyorg/graph-model/arrange/selectionResize'
import type {
  ResizableBox,
  SelectionHandle
} from '@comfyorg/graph-model/arrange/selectionResize'
import type {
  Bounds,
  Point2D,
  Size2D
} from '@comfyorg/shared-frontend-utils/geometry'
import type { LGraphCanvas, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { placementsOf } from '@/lib/litegraph/src/utils/arrange'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import { LayoutSource } from '@/renderer/core/layout/types'
import { mountedNodeResize } from '@/renderer/extensions/vueNodes/interactions/resize/mountedNodeResize'
import { isLGraphNode, isSelectOnly } from '@/utils/litegraphUtil'
import type { UUID } from '@/utils/uuid'

interface ResizeTarget {
  minimum: Size2D
  requestedSize: (drawn: Size2D) => Size2D
}

function isResizable(node: LGraphNode): boolean {
  if (LiteGraph.vueNodesMode) return !!mountedNodeResize(node.id)
  return !node.flags.collapsed && node.resizable !== false
}

function resizeTargetOf(
  node: LGraphNode,
  { width, titleHeight }: VisualBox
): ResizeTarget | undefined {
  if (LiteGraph.vueNodesMode) {
    const view = mountedNodeResize(node.id)
    return (
      view && {
        minimum: view.minimumAt(width),
        requestedSize: view.requestedSize
      }
    )
  }
  if (!isResizable(node)) return
  const [minWidth, minHeight] = node.computeSize()
  return {
    minimum: { width: minWidth, height: minHeight + titleHeight },
    requestedSize: (drawn) => ({
      width: drawn.width,
      height: drawn.height - titleHeight
    })
  }
}

/** The selected nodes a selection resize acts on, or `undefined` when the selection cannot be resized as one. */
export function resizableSelection(
  canvas: LGraphCanvas
): LGraphNode[] | undefined {
  const items = [...canvas.selectedItems]
  if (canvas.read_only || isSelectOnly(canvas)) return
  if (items.length < 2 || !items.every(isLGraphNode)) return
  if (items.some((node) => node.pinned) || !items.some(isResizable)) return
  return items
}

interface ResizeMember {
  node: LGraphNode
  placement: Placement
  stored: Bounds
  requestedSize?: (drawn: Size2D) => Size2D
}

interface ResizeDrag {
  handle: SelectionHandle
  rootGraphId: UUID
  members: ResizeMember[]
  resize: (handle: SelectionHandle, delta: Point2D) => Bounds[]
  finish: () => void
}

function memberOf(
  node: LGraphNode,
  placement: Placement
): { member: ResizeMember; box: ResizableBox } {
  const target = resizeTargetOf(node, placement.box)
  return {
    member: {
      node,
      placement,
      stored: {
        x: node.pos[0],
        y: node.pos[1],
        width: node.size[0],
        height: node.size[1]
      },
      requestedSize: target?.requestedSize
    },
    box: {
      ...placement.box,
      minWidth: target?.minimum.width ?? placement.box.width,
      minHeight: target?.minimum.height ?? placement.box.height,
      fixed: !target
    }
  }
}

function isSameLength(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.01
}

function isStillInGraph(node: LGraphNode): boolean {
  return node.graph?.getNodeById(node.id) === node
}

function writeBounds(
  { rootGraphId, members }: ResizeDrag,
  boundsOf: (member: ResizeMember, index: number) => Bounds
) {
  layoutStore.batchUpdateNodeBounds(
    rootGraphId,
    members.flatMap((member, index) =>
      isStillInGraph(member.node)
        ? [{ nodeId: member.node.id, bounds: boundsOf(member, index) }]
        : []
    ),
    { source: LayoutSource.Vue }
  )
}

/** Drives one drag of a selection resize handle: live previews, then one undo step on commit or a full restore on cancel. */
export function useSelectionResizeSession() {
  const canvasStore = useCanvasStore()
  const workflowStore = useWorkflowStore()
  const drag = shallowRef<ResizeDrag | null>(null)

  function end(action: 'commit' | 'rollback') {
    const current = drag.value
    if (!current) return
    drag.value = null
    if (action === 'rollback') writeBounds(current, ({ stored }) => stored)
    current.finish()
  }

  function cancel() {
    end('rollback')
  }

  function commit() {
    end('commit')
  }

  function start(handle: SelectionHandle): boolean {
    cancel()
    const { canvas, rootGraphId } = canvasStore
    const nodes = canvas && resizableSelection(canvas)
    if (!nodes || !rootGraphId) return false
    const placements = [...placementsOf(nodes).values()]
    const members = nodes.map((node, i) => memberOf(node, placements[i]))
    drag.value = {
      handle,
      rootGraphId,
      members: members.map(({ member }) => member),
      resize: selectionResizer(members.map(({ box }) => box)),
      finish:
        workflowStore.activeWorkflow?.changeTracker.beginPreview(cancel) ?? noop
    }
    return true
  }

  function preview(delta: Point2D) {
    const current = drag.value
    if (!current) return
    const resized = current.resize(current.handle, delta)
    writeBounds(current, ({ placement, stored, requestedSize }, i) => {
      const drawn = resized[i]
      const size = requestedSize?.(drawn) ?? stored
      return {
        ...placeBox(placement, { ...placement.box, ...drawn }).position,
        width: isSameLength(drawn.width, placement.box.width)
          ? stored.width
          : size.width,
        height: isSameLength(drawn.height, placement.box.height)
          ? stored.height
          : size.height
      }
    })
  }

  watch(() => canvasStore.currentGraph, cancel, { flush: 'sync' })
  tryOnScopeDispose(cancel)

  return {
    isResizing: computed(() => drag.value !== null),
    start,
    preview,
    commit,
    cancel
  }
}
