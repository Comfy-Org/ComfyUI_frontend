import {
  NODE_MENU_SECTIONS,
  isWidgetItems
} from '@/renderer/extensions/graphContextMenu/nodeMenu'
import type {
  NodeMenuItemId,
  NodeMenuLayout
} from '@/renderer/extensions/graphContextMenu/nodeMenu'

import type { MenuOption } from './menuOption'

function labelledGroup(label: string, items: MenuOption[]): MenuOption[] {
  if (!items.length) return []
  return [
    { label, type: 'category', disabled: true } satisfies MenuOption,
    ...items
  ]
}

export function buildStructuredMenu(
  options: MenuOption[],
  labels: { extensions: string; repair: string },
  layout: NodeMenuLayout = NODE_MENU_SECTIONS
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
    option.id?.startsWith('widget:')
  )
  const itemsFor = (entries: NodeMenuLayout[string]) =>
    entries.flatMap((entry) => {
      if (isWidgetItems(entry)) return widgetItems
      const option = core.get(entry)
      return option ? [option] : []
    })
  const withIdPrefix = (prefix: string) =>
    [...core.values()].filter((option) => option.id?.startsWith(prefix))
  const groups = [
    ...Object.values(sections).map(itemsFor),
    labelledGroup(labels.repair, withIdPrefix('repair:')),
    labelledGroup(labels.extensions, extensions),
    itemsFor(deleteIds)
  ].filter((group) => group.length)

  return groups.flatMap((group, index) =>
    index ? [{ type: 'divider' }, ...group] : group
  )
}
