import type { LinkDirection } from '@comfyorg/graph-model/globalEnums'
import type { SlotLayout } from '@comfyorg/graph-model/layout'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { Point2D as Point } from '@comfyorg/shared-frontend-utils/geometry'
import { reactive, readonly } from 'vue'

/**
 * Slot link drag UI state
 *
 * Reactive, shared state for a single drag interaction that UI components subscribe to.
 * Tracks pointer position, source slot, and resolved drop candidate. Also exposes
 * a compatibility map used to dim incompatible slots during drag.
 */

type SlotDragType = 'input' | 'output'

interface SlotDragSource {
  nodeId: NodeId
  slotIndex: number
  type: SlotDragType
  direction: LinkDirection
  position: Readonly<Point>
  linkId?: number
  movingExistingOutput?: boolean
}

export interface SlotDropCandidate {
  layout: SlotLayout
  compatible: boolean
}

interface PointerPosition {
  client: Point
  canvas: Point
}

interface SlotDragState {
  active: boolean
  pointerId: number | null
  pointerType: string | null
  source: SlotDragSource | null
  pointer: PointerPosition
  candidate: SlotDropCandidate | null
  compatible: Map<string, boolean>
}

const state = reactive<SlotDragState>({
  active: false,
  pointerId: null,
  pointerType: null,
  source: null,
  pointer: {
    client: { x: 0, y: 0 },
    canvas: { x: 0, y: 0 },
  },
  candidate: null,
  compatible: new Map<string, boolean>(),
})

function updatePointerPosition(
  clientX: number,
  clientY: number,
  canvasX: number,
  canvasY: number,
) {
  state.pointer.client.x = clientX
  state.pointer.client.y = clientY
  state.pointer.canvas.x = canvasX
  state.pointer.canvas.y = canvasY
}

function setCandidate(candidate: SlotDropCandidate | null) {
  state.candidate = candidate
}

function beginDrag(
  source: SlotDragSource,
  pointerId: number,
  pointerType: string,
) {
  state.active = true
  state.source = source
  state.pointerId = pointerId
  state.pointerType = pointerType
  state.candidate = null
  state.compatible.clear()
}

function endDrag() {
  state.active = false
  state.pointerId = null
  state.pointerType = null
  state.source = null
  state.pointer.client.x = 0
  state.pointer.client.y = 0
  state.pointer.canvas.x = 0
  state.pointer.canvas.y = 0
  state.candidate = null
  state.compatible.clear()
}

export function useSlotLinkDragUIState() {
  return {
    state: readonly(state),
    beginDrag,
    endDrag,
    updatePointerPosition,
    setCandidate,
    setCompatibleMap: (entries: Iterable<[string, boolean]>) => {
      state.compatible.clear()
      for (const [key, value] of entries) state.compatible.set(key, value)
    },
    setCompatibleForKey: (key: string, value: boolean) => {
      state.compatible.set(key, value)
    },
    clearCompatible: () => state.compatible.clear(),
  }
}
