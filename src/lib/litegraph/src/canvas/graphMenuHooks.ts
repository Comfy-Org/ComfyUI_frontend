import type {
  LGraphCanvas,
  LGraphNode
} from '@comfyorg/graph-model/entityRegistry'
import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'

import type {
  IContextMenuOptions,
  IContextMenuValue
} from '@/lib/litegraph/src/types/contextMenu'

/** Points where the app shapes litegraph's context menus without patching its classes. */
interface GraphMenuHooks {
  canvasMenuItems?(canvas: LGraphCanvas): (IContextMenuValue | null)[]
  nodeMenuItems?(node: LGraphNode): (IContextMenuValue | null)[]
  openContextMenu?(
    canvas: LGraphCanvas,
    node: LGraphNode | undefined,
    event: CanvasPointerEvent
  ): boolean
  prepareMenu?(
    values: readonly (IContextMenuValue | string | null)[],
    options: IContextMenuOptions
  ): void
}

/** The app's menu hooks; litegraph calls each one when it is set. */
export const graphMenuHooks: GraphMenuHooks = {}

/** A node menu followed by the items the app adds to every node menu. */
export function withNodeMenuHookItems<T>(
  node: LGraphNode,
  items: T[]
): (T | IContextMenuValue | null)[] {
  return [...items, ...(graphMenuHooks.nodeMenuItems?.(node) ?? [])]
}
