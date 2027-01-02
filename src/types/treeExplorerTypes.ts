import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import type { InjectionKey, ModelRef, Ref } from 'vue'

import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'

export interface TreeNode<T = unknown> {
  key: string
  label: string
  children?: this[]
  data?: T
  icon?: string
  leaf?: boolean
}

export interface TreeExplorerNode<T = unknown> extends TreeNode<T> {
  contextMenuItems?:
    | MenuItem[]
    | ((targetNode: RenderedTreeExplorerNode<T>) => MenuItem[])
  draggable?: boolean
  droppable?: boolean
  getBadgeText?: (this: TreeExplorerNode<T>) => string | undefined
  getIcon?: (this: TreeExplorerNode<T>) => string | undefined
  getIconColor?: (this: TreeExplorerNode<T>) => string | undefined
  getIconImage?: (this: TreeExplorerNode<T>) => string | undefined
  handleAddFolder?: (
    this: TreeExplorerNode<T>,
    folderName: string,
  ) => void | Promise<void>
  handleClick?: (
    this: TreeExplorerNode<T>,
    event: MouseEvent,
  ) => void | Promise<void>
  handleDelete?: (this: TreeExplorerNode<T>) => void | Promise<void>
  handleDrop?: (
    this: TreeExplorerNode<T>,
    data: TreeExplorerDragAndDropData<T>,
  ) => void | Promise<void>
  handleError?: (this: TreeExplorerNode<T>, error: unknown) => void
  handleRename?: (
    this: TreeExplorerNode<T>,
    newName: string,
  ) => void | Promise<void>
  renderDragPreview?: (
    this: TreeExplorerNode<T>,
    container: HTMLElement,
  ) => void | (() => void)
}

export interface RenderedTreeExplorerNode<
  T = unknown,
> extends TreeExplorerNode<T> {
  icon: string
  totalLeaves: number
  type: 'folder' | 'node'
  badgeText?: string
  iconColor?: string
  iconImage?: string
  isEditingLabel?: boolean
}

export type TreeExplorerDragAndDropData<T = unknown> = {
  type: 'tree-explorer-node'
  data: RenderedTreeExplorerNode<T>
}

export const InjectKeyHandleEditLabelFunction: InjectionKey<
  (node: RenderedTreeExplorerNode, newName: string) => void
> = Symbol()

export const InjectKeyExpandedKeys: InjectionKey<
  ModelRef<Record<string, boolean>>
> = Symbol()

export const InjectKeyContextMenuNode: InjectionKey<
  Ref<RenderedTreeExplorerNode<ComfyNodeDefImpl> | null>
> = Symbol()
