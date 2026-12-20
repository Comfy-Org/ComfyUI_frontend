import { partition, sortBy } from 'es-toolkit'

import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'

import { createTermMatcher } from '@/platform/searchRanking/termSearch'
import { st, t } from '@/i18n'
import { getAddNodeMenuContext } from '@/lib/litegraph/src/canvas/addNodeMenu'
import type { IContextMenuValue } from '@/lib/litegraph/src/litegraph'
import { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { useSearchBoxStore } from '@/stores/workspace/searchBoxStore'
import { RankedSearch } from '@/platform/searchRanking/rankedSearch'

import {
  setLegacyMenuFilter,
  setLegacyMenuTrailingIcon,
} from './nodeMenuBoundary'

type MenuValue = IContextMenuValue | string | null
type MenuValues = readonly MenuValue[]
type AddNodeMenuContext = NonNullable<ReturnType<typeof getAddNodeMenuContext>>

function searchNodeTypes({
  types,
  addNode,
}: AddNodeMenuContext): (query: string) => MenuItem[] {
  const nodes = new RankedSearch(
    sortBy(types, [(type) => type.title ?? type.type]).map(
      ({ title, type, category }) => ({ title, type, category }),
    ),
    { keys: ['title', 'type', 'category'], advancedScoring: true },
  )
  return (query) => {
    const titleMatches = createTermMatcher(query)
    const [inTitle, elsewhere] = partition(nodes.search(query), ({ title }) =>
      Boolean(title && titleMatches?.([title])),
    )
    return [...inTitle, ...elsewhere].map(({ title, type, category }) => ({
      key: type,
      label: title ?? type,
      description: category,
      command: () => {
        if (type) addNode(type)
      },
    }))
  }
}

function isCanvasPointerEvent(event: MouseEvent): event is CanvasPointerEvent {
  return 'canvasX' in event
}

function contextOf(value: MenuValue): AddNodeMenuContext | undefined {
  return value && typeof value !== 'string'
    ? getAddNodeMenuContext(value)
    : undefined
}

function withSearch(
  item: IContextMenuValue,
  context: AddNodeMenuContext,
): IContextMenuValue {
  const searchable = { ...item }
  setLegacyMenuFilter(searchable, {
    placeholder: t('g.searchNodes'),
    emptyLabel: t('g.noResults'),
    search: searchNodeTypes(context),
  })
  return searchable
}

function advancedNodeSearch(event: CanvasPointerEvent): IContextMenuValue {
  const item: IContextMenuValue = {
    content: st('contextMenu.Advanced Node Search', 'Advanced Node Search'),
    callback: () => useSearchBoxStore().showAt(event),
  }
  setLegacyMenuTrailingIcon(item, 'icon-[lucide--scan-search]')
  return item
}

function isAddGroup(value: MenuValue): boolean {
  return (
    !!value &&
    typeof value !== 'string' &&
    value.callback === LGraphCanvas.onGroupAdd
  )
}

function insertAfter(
  values: MenuValues,
  index: number,
  value: MenuValue,
): MenuValues {
  return [...values.slice(0, index + 1), value, ...values.slice(index + 1)]
}

/** Gives each Add Node item of a litegraph menu a node filter in the Vue menu, and puts Advanced Node Search under Add Group when the added node stands alone. */
export function withAddNodeSearch(
  values: MenuValues,
  event: MouseEvent,
): MenuValues {
  const searchable = values.map((value) => {
    const context = contextOf(value)
    return context && value && typeof value !== 'string'
      ? withSearch(value, context)
      : value
  })
  const standaloneAddNode = values.findIndex(
    (value) => contextOf(value)?.connectsNewNode === false,
  )
  if (standaloneAddNode < 0 || !isCanvasPointerEvent(event)) return searchable
  const addGroup = values.findIndex(isAddGroup)
  return insertAfter(
    searchable,
    addGroup < 0 ? standaloneAddNode : addGroup,
    advancedNodeSearch(event),
  )
}
