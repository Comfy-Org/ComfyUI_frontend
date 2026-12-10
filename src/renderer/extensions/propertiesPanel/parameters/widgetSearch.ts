import Fuse from 'fuse.js'
import type { IFuseOptions } from 'fuse.js'

import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import type { NodeId } from '@comfyorg/graph-model/nodeId'

import type { NodeWidgetsListList } from './widgetSections'

interface WidgetSearchText {
  name: string
  label?: string
  type?: string
  value?: string
  nodeTitle?: string
}

function labelWithNodeTitle({
  name,
  label,
  nodeTitle
}: WidgetSearchText): string {
  return nodeTitle ? `${label || name} ${nodeTitle}` : ''
}

const WIDGET_SEARCH_OPTIONS: IFuseOptions<WidgetSearchText> = {
  keys: [
    { name: 'name', weight: 0.4 },
    { name: 'label', weight: 0.3 },
    { name: 'value', weight: 0.3 },
    { name: 'nodeTitle', weight: 0.3 },
    { name: 'labelWithNodeTitle', weight: 0.3, getFn: labelWithNodeTitle },
    { name: 'type', weight: 0.2 }
  ],
  threshold: 0.3,
  ignoreLocation: true
}

/** Returns the entries whose search text fuzzily matches the query, in input order. */
export function searchByWidgetText<T>(
  list: T[],
  query: string,
  textOf: (item: T) => WidgetSearchText
): T[] {
  if (query.trim() === '') return list

  const fuse = new Fuse(list.map(textOf), WIDGET_SEARCH_OPTIONS)
  const matchedIndexes = new Set(
    fuse.search(query.trim()).map((result) => result.refIndex)
  )
  return list.filter((_, index) => matchedIndexes.has(index))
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

type NodeSearchItem = {
  nodeId: NodeId
  searchableTitle: string
}

/** Returns whole nodes whose title matches the query, and other nodes trimmed to their matching widgets, in input order. */
export function searchWidgetsAndNodes(
  list: NodeWidgetsListList,
  query: string
): NodeWidgetsListList {
  if (query.trim() === '') {
    return list
  }

  const searchableList: NodeSearchItem[] = list.map((item) => ({
    nodeId: item.node.id,
    searchableTitle: (item.node.getTitle() ?? item.node.type).toLowerCase()
  }))

  const fuseOptions: IFuseOptions<NodeSearchItem> = {
    keys: [{ name: 'searchableTitle', weight: 1.0 }],
    threshold: 0.3
  }

  const fuse = new Fuse(searchableList, fuseOptions)
  const nodeMatches = fuse.search(query.trim())
  const matchedNodeIds = new Set(
    nodeMatches.map((result) => result.item.nodeId)
  )

  return list.flatMap((item) => {
    if (matchedNodeIds.has(item.node.id)) {
      return [item]
    }

    const widgets = searchWidgets(item.widgets, query)
    return widgets.length > 0 ? [{ ...item, widgets }] : []
  })
}
