import {
  NODE_MENU_SECTIONS,
  isExtensionItems,
  isWidgetItems,
} from '@/renderer/extensions/graphContextMenu/nodeMenu'
import type {
  NodeMenuItemId,
  NodeMenuLayout,
  NodeMenuProfile,
} from '@/renderer/extensions/graphContextMenu/nodeMenu'

import type { MenuOption, SubMenuOption } from './menuOption'

export function buildStructuredMenu(
  options: MenuOption[],
  translate: (key: string) => string,
  { layout, labels = {}, iconsAndShortcuts = true }: NodeMenuProfile = {
    layout: NODE_MENU_SECTIONS,
  },
): MenuOption[] {
  const core = new Map<NodeMenuItemId, MenuOption>()
  const extensions: MenuOption[] = []
  for (const entry of options) {
    if (entry.type === 'divider' || entry.type === 'category') continue
    const option = iconsAndShortcuts ? entry : withoutIconsAndShortcuts(entry)
    if (option.id) core.set(option.id, relabel(option, labels, translate))
    else extensions.push(option)
  }

  const { delete: deleteIds, ...sections } = layout
  const placesExtensions = Object.values(layout).some((entries) =>
    entries.some(isExtensionItems),
  )
  const widgetItems = [...core.values()].filter((option) =>
    option.id?.startsWith('widget:'),
  )
  const itemsFor = (entries: NodeMenuLayout[string]) =>
    entries.flatMap((entry) => {
      if (isWidgetItems(entry)) return widgetItems
      if (isExtensionItems(entry)) return extensions
      const option = core.get(entry)
      return option ? [option] : []
    })
  const groups = [
    ...Object.values(sections).map(itemsFor),
    extensions.length && !placesExtensions
      ? [
          {
            label: translate('contextMenu.Extensions'),
            type: 'category',
            disabled: true,
          } satisfies MenuOption,
          ...extensions,
        ]
      : [],
    itemsFor(deleteIds),
  ].filter((group) => group.length)

  return groups.flatMap((group, index) =>
    index ? [{ type: 'divider' }, ...group] : group,
  )
}

function relabel(
  option: MenuOption,
  labels: NonNullable<NodeMenuProfile['labels']>,
  translate: (key: string) => string,
): MenuOption {
  const label = option.id && labels[option.id]
  if (!label) return option
  const key =
    typeof label === 'string' ? label : option.toggled ? label.on : label.off
  return { ...option, label: translate(key) }
}

function withoutIconsAndShortcuts(option: MenuOption): MenuOption {
  return {
    ...option,
    icon: undefined,
    shortcut: undefined,
    submenu: option.submenu?.map(withoutIcon),
  }
}

function withoutIcon(option: SubMenuOption): SubMenuOption {
  return {
    ...option,
    icon: undefined,
    submenu: option.submenu?.map(withoutIcon),
  }
}
