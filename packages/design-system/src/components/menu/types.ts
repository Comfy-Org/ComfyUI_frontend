import type { OverlayIconProps } from '@comfyorg/design-system/common/OverlayIcon.vue'

export interface MenuItemCommandEvent {
  originalEvent: Event
  item: MenuItem
}

interface MenuItemMetadata {
  label?: string | (() => string)
  ariaLabel?: string | (() => string)
  description?: string | (() => string)
  icon?: string
  /** A CSS color shown as a swatch in place of the icon. */
  swatch?: string
  disabled?: boolean | (() => boolean)
  visible?: boolean | (() => boolean)
  key?: string
  class?: string | (() => string)
  tooltip?: string
  shortcut?: string | (() => string | undefined)
  detail?: string
  badge?: string
  overlayIcon?: OverlayIconProps
  trailingIcon?: string
  presentation?: 'switch'
}

export interface MenuItemSeparator extends MenuItemMetadata {
  separator: true
  command?: never
  items?: never
  checked?: never
  radioGroup?: never
}

export interface MenuItemFilter {
  placeholder: string
  emptyLabel: string
  /** The items shown in place of the submenu's items while the query is not blank. */
  search: (query: string) => MenuItem[]
}

export interface MenuItemSubmenu extends MenuItemMetadata {
  separator?: false
  items: MenuItem[]
  filter?: MenuItemFilter
  command?: never
  checked?: never
  radioGroup?: never
}

export interface MenuItemRadioGroup extends MenuItemMetadata {
  separator?: false
  items?: never
  command?: never
  checked?: never
  radioGroup: {
    value: string | (() => string)
    options: {
      value: string
      label: string
      icon?: string
      command: () => unknown
    }[]
  }
}

export interface MenuItemAction extends MenuItemMetadata {
  separator?: false
  items?: never
  radioGroup?: never
  command?: (event: MenuItemCommandEvent) => unknown
  checked?: boolean | (() => boolean)
  pressAndHoldInterval?: number
  variant?: 'destructive'
  /** Keeps a disabled item in keyboard focus order, marked `aria-disabled`, so its tooltip stays reachable. */
  focusableWhenDisabled?: boolean
}

export interface MenuRadioOption<T extends string = string> {
  label: string
  value: T
  command?: () => unknown
  icon?: string
  tooltip?: string
}

export type MenuItem =
  | MenuItemSeparator
  | MenuItemSubmenu
  | MenuItemRadioGroup
  | MenuItemAction

export interface MenuItemSlotProps {
  item: MenuItem
  hasSubmenu: boolean
}
