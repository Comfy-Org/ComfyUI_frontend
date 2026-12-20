import type { LGraph } from '@comfyorg/graph-model/entityRegistry'

import {
  clearGraphSelection,
  updateGraphSelection,
} from '@/renderer/core/canvas/litegraph/selectionAdapter'

import type { Positionable } from '@comfyorg/graph-model/interfaces'

/**
 * Snapshot of the selection store. `add`, `delete` and `clear` dispatch
 * selection commands without editing the snapshot; read
 * `canvas.selectedItems` again to see the result.
 */
export class SelectedItemsView extends Set<Positionable> {
  constructor(
    items: Iterable<Positionable>,
    private readonly graph: LGraph | null,
  ) {
    super()
    for (const item of items) super.add(item)
  }

  override add(item: Positionable): this {
    if (this.graph) updateGraphSelection(this.graph, item, true)
    return this
  }

  override delete(item: Positionable): boolean {
    return this.graph ? updateGraphSelection(this.graph, item, false) : false
  }

  override clear(): void {
    clearGraphSelection(this.graph)
  }
}
