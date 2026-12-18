import type {
  LGraphCanvas,
  LGraphNode,
  LLink
} from '@comfyorg/graph-model/entityRegistry'
import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'

import type {
  IContextMenuOptions,
  IContextMenuValue
} from '@/lib/litegraph/src/types/contextMenu'

/** Points where the app shapes litegraph's context menus without patching its classes. */
interface GraphMenuHooks {
  canvasMenuItems?(canvas: LGraphCanvas): (IContextMenuValue | null)[]
  linkMenuItems?(
    canvas: LGraphCanvas,
    link: LLink
  ): (IContextMenuValue<string> | null)[]
  nodeMenuItems?(
    node: LGraphNode,
    items: (IContextMenuValue | null)[]
  ): (IContextMenuValue | null)[]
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
  showMenu?(values: MenuValues, options: IContextMenuOptions): boolean
}

type MenuValues = readonly (IContextMenuValue | string | null)[]

/** The app's menu hooks; litegraph calls each one when it is set. */
export const graphMenuHooks: GraphMenuHooks = {}

/** A node menu followed by the items the app adds to every node menu. */
export function withNodeMenuHookItems(
  node: LGraphNode,
  items: (IContextMenuValue | null)[]
): (IContextMenuValue | null)[] {
  const result = [...items]
  const extra = graphMenuHooks.nodeMenuItems?.(node, result) ?? []
  return [...result, ...extra]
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
