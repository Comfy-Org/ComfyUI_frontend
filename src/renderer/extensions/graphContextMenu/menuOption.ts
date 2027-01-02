import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'

import type { NodeMenuItemId } from '@/renderer/extensions/graphContextMenu/nodeMenu'

export interface MenuOption {
  id?: NodeMenuItemId
  label?: string
  toggled?: boolean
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

type MenuEntry = Pick<
  SubMenuOption,
  'detail' | 'icon' | 'action' | 'disabled'
> & { label?: string; submenu?: readonly MenuEntry[] }

/** Menu options or submenu entries as design-system menu items. */
export function toMenuItems(entries: readonly MenuEntry[]): MenuItem[] {
  return entries.map(({ label, detail, icon, action, submenu, disabled }) =>
    submenu
      ? { label, detail, icon, disabled, items: toMenuItems(submenu) }
      : { label, detail, icon, disabled, command: action },
  )
}

export enum BadgeVariant {
  NEW = 'new',
}
