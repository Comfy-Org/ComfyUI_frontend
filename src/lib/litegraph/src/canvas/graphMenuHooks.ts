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
  canvasMenuItems?(canvas: LGraphCanvas): IContextMenuValue[]
  nodeMenuItems?(node: LGraphNode): IContextMenuValue[]
  /** Opens the node menu for a right-click on a node's body. */
  openNodeMenu?(
    canvas: LGraphCanvas,
    node: LGraphNode,
    event: CanvasPointerEvent
  ): void
  openContextMenu?(
    canvas: LGraphCanvas,
    node: LGraphNode | undefined,
    event: CanvasPointerEvent
  ): boolean
  prepareMenu?(values: MenuValues, options: IContextMenuOptions): void
  /** Shows a litegraph-built menu in the app's menu; false when the app cannot show it. */
  showMenu?(values: MenuValues, options: IContextMenuOptions): boolean
}

type MenuValues = readonly (IContextMenuValue | string | null)[]

/** The app's menu hooks; litegraph calls each one when it is set. */
export const graphMenuHooks: GraphMenuHooks = {}

/** A node menu followed by the items the app adds to every node menu. */
export function withNodeMenuHookItems<T>(
  node: LGraphNode,
  items: T[]
): (T | IContextMenuValue)[] {
  return [...items, ...(graphMenuHooks.nodeMenuItems?.(node) ?? [])]
}

/** Shows a litegraph-built menu in the app's menu; false leaves it to the native `ContextMenu`. */
export function showAppMenu(
  values: MenuValues,
  options: IContextMenuOptions
): boolean {
  const { prepareMenu, showMenu } = graphMenuHooks
  if (!showMenu) return false
  prepareMenu?.(values, options)
  return showMenu(values, options)
}
