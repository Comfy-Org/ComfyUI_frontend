import { createTermMatcher } from '@/platform/searchRanking/termSearch'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'

import type { NodeWidgetsListList } from './widgetSections'

function widgetSearchFields(widget: IBaseWidget): string[] {
  return [
    widget.name,
    widget.label ?? '',
    typeof widget.type === 'string' ? widget.type : '',
    widget.value?.toString() ?? ''
  ]
}

/**
 * Returns the entries whose widget name, label, type, or value matches the
 * query, in input order. Also matches the node title when `nodeTitleOf` is given.
 */
export function searchWidgets<T extends { widget: IBaseWidget }>(
  list: T[],
  query: string,
  nodeTitleOf?: (item: T) => string
): T[] {
  const matches = createTermMatcher(query)
  if (!matches) return list
  return list.filter((item) =>
    matches([...widgetSearchFields(item.widget), nodeTitleOf?.(item) ?? ''])
  )
}

/** Returns whole nodes whose title matches the query, and other nodes trimmed to their matching widgets, in input order. */
export function searchWidgetsAndNodes(
  list: NodeWidgetsListList,
  query: string
): NodeWidgetsListList {
  const matches = createTermMatcher(query)
  if (!matches) return list

  return list.flatMap((item) => {
    if (matches([item.node.getTitle() ?? item.node.type])) return [item]
    const widgets = searchWidgets(item.widgets, query)
    return widgets.length > 0 ? [{ ...item, widgets }] : []
  })
}
