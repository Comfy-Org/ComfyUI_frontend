import type { IBaseWidget } from '@comfyorg/graph-model/widgets'

import { createTermMatcher } from '@/platform/searchRanking/termSearch'

import type { NodeWidgetsListList } from './widgetSections'

function widgetSearchFields(widget: IBaseWidget): string[] {
  return [
    widget.name,
    widget.label ?? '',
    typeof widget.type === 'string' ? widget.type : '',
    widget.value?.toString() ?? '',
  ]
}

export function searchWidgets<T extends { widget: IBaseWidget }>(
  list: T[],
  query: string,
): T[] {
  const matches = createTermMatcher(query)
  if (!matches) return list
  return list.filter((item) => matches(widgetSearchFields(item.widget)))
}

export function searchWidgetsAndNodes(
  list: NodeWidgetsListList,
  query: string,
): NodeWidgetsListList {
  const matches = createTermMatcher(query)
  if (!matches) return list

  return list.flatMap((item) => {
    if (matches([item.node.getTitle() ?? item.node.type])) return [item]
    const widgets = searchWidgets(item.widgets, query)
    return widgets.length > 0 ? [{ ...item, widgets }] : []
  })
}
