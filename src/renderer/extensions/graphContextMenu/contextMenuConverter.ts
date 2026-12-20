import {
  NODE_MENU_SECTIONS,
  isWidgetItems,
} from '@/renderer/extensions/graphContextMenu/nodeMenu'
import type {
  NodeMenuItemId,
  NodeMenuLayout,
} from '@/renderer/extensions/graphContextMenu/nodeMenu'

import type { MenuOption } from './menuOption'

export function buildStructuredMenu(
  options: MenuOption[],
  extensionsLabel: string,
  layout: NodeMenuLayout = NODE_MENU_SECTIONS,
): MenuOption[] {
  const core = new Map<NodeMenuItemId, MenuOption>()
  const extensions: MenuOption[] = []
  for (const option of options) {
    if (option.type === 'divider' || option.type === 'category') continue
    if (option.id) core.set(option.id, option)
    else extensions.push(option)
  }

  const { delete: deleteIds, ...sections } = layout
  const widgetItems = [...core.values()].filter((option) =>
    option.id?.startsWith('widget:'),
  )
  const itemsFor = (entries: NodeMenuLayout[string]) =>
    entries.flatMap((entry) => {
      if (isWidgetItems(entry)) return widgetItems
      const option = core.get(entry)
      return option ? [option] : []
    })
  const groups = [
    ...Object.values(sections).map(itemsFor),
    extensions.length
      ? [
          {
            label: extensionsLabel,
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
