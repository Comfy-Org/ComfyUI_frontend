import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'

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

/** Submenu entries as design-system menu items. */
export function toMenuItems(entries: readonly SubMenuOption[]): MenuItem[] {
  return entries.map(({ label, detail, action, submenu, disabled }) =>
    submenu
      ? { label, detail, disabled, items: toMenuItems(submenu) }
      : { label, detail, disabled, command: action }
  )
}

/** Menu options as design-system menu items, keeping their icons. */
export function optionsToMenuItems(options: readonly MenuOption[]): MenuItem[] {
  return options.map(({ label, icon, action, submenu, disabled }) =>
    submenu
      ? { label, icon, disabled, items: toMenuItems(submenu) }
      : { label, icon, disabled, command: action }
  )
}

export enum BadgeVariant {
  NEW = 'new'
}
