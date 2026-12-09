import { sortBy } from 'es-toolkit'

import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'

import { createTermSearch } from '@/base/common/termSearch'
import { st, t } from '@/i18n'
import { getAddNodeMenuContext } from '@/lib/litegraph/src/canvas/addNodeMenu'
import type { IContextMenuValue } from '@/lib/litegraph/src/litegraph'
import { useSearchBoxStore } from '@/stores/workspace/searchBoxStore'

import { setLegacyMenuFilter } from './nodeMenuBoundary'

type MenuValues = readonly (IContextMenuValue | string | null)[]
type AddNodeMenuContext = NonNullable<ReturnType<typeof getAddNodeMenuContext>>

function searchNodeTypes({
  types,
  addNode
}: AddNodeMenuContext): (query: string) => MenuItem[] {
  const search = createTermSearch(
    sortBy(types, [(type) => type.title ?? type.type]),
    (type) => `${type.title}\n${type.type}\n${type.category}`
  )
  return (query) =>
    search(query).map((type) => ({
      key: type.type,
      label: type.title ?? type.type,
      description: type.category,
      command: () => {
        if (type.type) addNode(type.type)
      }
    }))
}

function isCanvasPointerEvent(event: MouseEvent): event is CanvasPointerEvent {
  return 'canvasX' in event
}

function searchEntries(
  context: AddNodeMenuContext,
  event: MouseEvent
): (IContextMenuValue | null)[] {
  if (context.connectsNewNode || !isCanvasPointerEvent(event)) return []
  return [
    {
      content: st('contextMenu.Search Nodes', 'Search Nodes'),
      callback: () => useSearchBoxStore().showAt(event)
    },
    null
  ]
}

function withSearch(
  item: IContextMenuValue,
  context: AddNodeMenuContext,
  event: MouseEvent
): IContextMenuValue {
  const searchable: IContextMenuValue = {
    ...item,
    submenu: {
      ...item.submenu,
      options: [
        ...searchEntries(context, event),
        ...(item.submenu?.options ?? [])
      ]
    }
  }
  setLegacyMenuFilter(searchable, {
    placeholder: t('g.searchNodes'),
    emptyLabel: t('g.noResults'),
    search: searchNodeTypes(context)
  })
  return searchable
}

/** Gives each Add Node item of a litegraph menu the Vue menu's node search: a filter field, and a Search Nodes entry when the added node stands alone. */
export function withAddNodeSearch(
  values: MenuValues,
  event: MouseEvent
): MenuValues {
  return values.map((value) => {
    if (!value || typeof value === 'string') return value
    const context = getAddNodeMenuContext(value)
    return context ? withSearch(value, context, event) : value
  })
}
