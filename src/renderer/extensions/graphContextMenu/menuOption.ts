import type { NodeMenuItemId } from '@/renderer/extensions/graphContextMenu/nodeMenu'

export interface MenuOption {
  id?: NodeMenuItemId
  label?: string
  icon?: string
  shortcut?: string
  hasSubmenu?: boolean
  type?: 'divider' | 'category'
  action?: () => void
  submenu?: SubMenuOption[]
  badge?: BadgeVariant
  disabled?: boolean
  isColorPicker?: boolean
  isShapePicker?: boolean
}

export interface SubMenuOption {
  label: string
  detail?: string
  icon?: string
  action?: () => void
  submenu?: SubMenuOption[]
  color?: string
  disabled?: boolean
}

export enum BadgeVariant {
  NEW = 'new'
}
