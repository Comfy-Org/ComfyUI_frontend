import type {
  LGraph,
  LGraphCanvas,
  LGraphNode
} from '@comfyorg/graph-model/entityRegistry'
import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'
import type { IContextMenuValue } from '@/lib/litegraph/src/types/contextMenu'

/** The slot a slot menu opened on. */
export interface SlotMenuTarget {
  node: LGraphNode
  slot: number
  direction: SlotDirection
}

type SlotMenuSource = (
  graph: LGraph,
  target: SlotMenuTarget,
  event: CanvasPointerEvent
) => IContextMenuValue[]

const sources = new WeakMap<LGraphCanvas, SlotMenuSource>()

/** Sets the entries the app puts at the top of a canvas's classic slot menus. */
export function setSlotMenuSource(
  canvas: LGraphCanvas,
  source: SlotMenuSource
): void {
  sources.set(canvas, source)
}

export function getSlotMenuSource(canvas: LGraphCanvas) {
  return sources.get(canvas)
}
