import type { LGraph, LGraphCanvas } from '@comfyorg/graph-model/entityRegistry'

import type {
  SourceNode,
  TargetNode,
} from '@/lib/litegraph/src/subgraph/linkEndNodes'
import type { IContextMenuValue } from '@/lib/litegraph/src/types/contextMenu'

/** The slot a slot menu opened on: an output of a node or a subgraph input, or an input of a node or a subgraph output. */
export type SlotMenuTarget =
  | { node: SourceNode; slot: number; direction: 'output' }
  | { node: TargetNode; slot: number; direction: 'input' }

/** App entries for a classic slot menu, placed above and below the slot's own Rename and Remove entries. */
export interface SlotMenuSections {
  leading: IContextMenuValue[]
  trailing: IContextMenuValue[]
}

type SlotMenuSource = (
  graph: LGraph,
  target: SlotMenuTarget,
) => SlotMenuSections

const sources = new WeakMap<LGraphCanvas, SlotMenuSource>()

/** Sets the entries the app puts in a canvas's classic slot menus. */
export function setSlotMenuSource(
  canvas: LGraphCanvas,
  source: SlotMenuSource,
): void {
  sources.set(canvas, source)
}

export function getSlotMenuSource(canvas: LGraphCanvas) {
  return sources.get(canvas)
}
