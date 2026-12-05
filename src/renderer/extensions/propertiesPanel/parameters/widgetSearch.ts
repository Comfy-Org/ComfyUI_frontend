import { createTermMatcher } from '@/base/common/termSearch'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'

import type { NodeWidgetsListList } from './widgetSections'

interface WidgetSearchText {
  name: string
  label?: string
  type?: string
  value?: string
  nodeTitle?: string
}

/** Returns the entries whose search text fuzzily matches the query, in input order. */
export function searchByWidgetText<T>(
  list: T[],
  query: string,
  textOf: (item: T) => WidgetSearchText
): T[] {
  const matches = createTermMatcher(query)
  if (!matches) return list
  return list.filter((item) =>
    matches(Object.values(textOf(item)).map((value) => value ?? ''))
  )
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
  return searchByWidgetText(list, query, (item) => ({
    name: item.widget.name,
    label: item.widget.label,
    type: typeof item.widget.type === 'string' ? item.widget.type : undefined,
    value: item.widget.value?.toString(),
    nodeTitle: nodeTitleOf?.(item)
  }))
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
