import type {
  MenuItem,
  MenuItemCommandEvent,
  MenuItemFilter,
  MenuItemRadioGroup,
  MenuItemSubmenu
} from '@comfyorg/design-system/lib/menu/types'
import { reportError } from '@comfyorg/telemetry/reportError'

import { isHtmlMenuLabel, menuLabelText } from '@/base/dom/menuLabel'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type {
  ContextMenuDivElement,
  IContextMenuOptions,
  IContextMenuValue
} from '@/lib/litegraph/src/types/contextMenu'

import type { NodeMenuItemId } from './nodeMenu'

import type { MenuOption } from './menuOption'

type LegacyItems = readonly (IContextMenuValue | string | null)[]
interface Presentation {
  icon?: string
  trailingIcon?: string
  shortcut?: string
  detail?: string
  swatch?: string
  shape?: string
}

const presentation = new WeakMap<IContextMenuValue, Presentation>()
const coreIds = new WeakMap<IContextMenuValue, NodeMenuItemId>()

/** The host action a legacy node menu item was made from, if `toLegacyNodeMenu` made it. */
export function legacyNodeMenuItemId(
  item: IContextMenuValue
): NodeMenuItemId | undefined {
  return coreIds.get(item)
}

const filters = new WeakMap<IContextMenuValue, MenuItemFilter>()

/** Gives a legacy item a trailing icon in the Vue menu; the native menu ignores it. */
export function setLegacyMenuTrailingIcon(
  item: IContextMenuValue,
  trailingIcon: string
) {
  presentation.set(item, { trailingIcon })
}

/** Gives a legacy submenu a filter in the Vue menu; the native menu ignores it. */
export function setLegacyMenuFilter(
  item: IContextMenuValue,
  filter: MenuItemFilter
) {
  filters.set(item, filter)
}

export function toLegacyNodeMenu<TValue = unknown>(
  options: MenuOption[],
  currentShape: string
): (IContextMenuValue<TValue> | null)[] {
  return options.map((option) => {
    if (option.type === 'divider') return null
    const item: IContextMenuValue<TValue> = {
      content: option.label,
      disabled: option.disabled
    }
    if (option.id) coreIds.set(item, option.id)
    const metadata: Presentation = {
      icon: option.icon,
      shortcut: option.shortcut
    }
    if ('detail' in option && typeof option.detail === 'string')
      metadata.detail = option.detail
    if ('color' in option && typeof option.color === 'string')
      metadata.swatch = option.color
    if (option.submenu) {
      item.has_submenu = true
      item.submenu = {
        options: toLegacyNodeMenu<TValue>(option.submenu, currentShape)
      }
      if (option.isShapePicker)
        presentation.set(item, {
          ...metadata,
          shape: currentShape
        })
      else presentation.set(item, metadata)
    } else {
      const { action } = option
      if (action)
        item.callback = () => {
          action()
        }
      presentation.set(item, metadata)
    }
    return item
  })
}

/** Projects a final legacy node menu into Vue items; callbacks run only when chosen. */
export function projectNodeMenu(
  items: LegacyItems,
  node: LGraphNode | undefined
): MenuItem[] {
  return projectLegacyMenu(items, { extra: node })
}

/** Projects any litegraph-built menu into Vue items; callbacks run only when chosen. */
export function projectLegacyMenu(
  items: LegacyItems,
  menuOptions: IContextMenuOptions
): MenuItem[] {
  return items.map((item) => projectItem(item, menuOptions))
}

function projectItem(
  item: LegacyItems[number],
  menuOptions: IContextMenuOptions
): MenuItem {
  if (item === null) return { separator: true }
  if (typeof item === 'string')
    return {
      label: item,
      command: menuOptions.callback
        ? (event) => runLegacyCallbacks(item, menuOptions, event)
        : undefined
    }
  const metadata = presentation.get(item)
  const base = {
    ...metadata,
    label: legacyLabel(item),
    disabled: item.disabled,
    class: item.className
  }
  if (item.submenu)
    return {
      ...base,
      ...projectSubmenu(item.submenu, metadata, filters.get(item))
    }
  return {
    ...base,
    command:
      item.callback || menuOptions.callback
        ? (event) => runLegacyCallbacks(item, menuOptions, event)
        : undefined
  }
}

function legacyLabel(item: IContextMenuValue): string {
  if (item.content && isHtmlMenuLabel(item.content))
    return menuLabelText(item.content)
  return item.title ?? item.content ?? ''
}

function projectSubmenu(
  submenu: NonNullable<IContextMenuValue['submenu']>,
  metadata: Presentation | undefined,
  filter: MenuItemFilter | undefined
): MenuItemSubmenu | MenuItemRadioGroup {
  const children = projectLegacyMenu(submenu.options, submenu)
  const shape = metadata?.shape
  if (
    shape === undefined ||
    children.some((child) => child.disabled || child.separator || child.items)
  )
    return { items: children, submenuLabel: submenu.title, filter }
  return {
    radioGroup: {
      value: shape,
      options: children.map((child) => ({
        label: String(child.label ?? ''),
        value: String(child.label ?? ''),
        command: () =>
          child.command?.({
            originalEvent: new MouseEvent('click'),
            item: child
          })
      }))
    }
  }
}

function runLegacyCallbacks(
  item: IContextMenuValue | string,
  menuOptions: IContextMenuOptions,
  { originalEvent }: MenuItemCommandEvent
) {
  const receiver: ContextMenuDivElement = Object.assign(
    document.createElement('div'),
    { value: item }
  )
  const event = legacyPointerEvent(originalEvent)
  const calls: (() => unknown)[] = []
  if (menuOptions.callback) {
    const { callback } = menuOptions
    calls.push(() =>
      Reflect.apply(callback, receiver, [
        item,
        menuOptions,
        event,
        undefined,
        menuOptions.node
      ])
    )
  }
  if (
    typeof item === 'object' &&
    item.callback &&
    !menuOptions.ignore_item_callbacks
  ) {
    const { callback } = item
    calls.push(() =>
      Reflect.apply(callback, receiver, [
        item,
        menuOptions,
        event,
        undefined,
        menuOptions.extra
      ])
    )
  }
  const keepOpen = calls
    .map((call) => runExtensionCallback(call))
    .some((result) => result === true)
  if (keepOpen) originalEvent.preventDefault()
}

function runExtensionCallback(call: () => unknown): unknown {
  try {
    const result = call()
    if (result instanceof Promise) result.catch(reportCallbackError)
    return result
  } catch (error) {
    reportCallbackError(error)
  }
}

function reportCallbackError(error: unknown) {
  reportError(error, {
    surface: 'graph',
    errorType: 'error_running_node_menu_callback'
  })
}

function legacyPointerEvent(event: Event): MouseEvent {
  if (event instanceof MouseEvent) return event
  const row = document.activeElement?.getBoundingClientRect()
  return new MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    clientX: row?.right ?? 0,
    clientY: row?.top ?? 0
  })
}
