import { isString, partition, sortBy } from 'es-toolkit'

import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'

import type { CategoryMenuEntry } from '@/base/common/categoryMenu'
import { buildCategoryMenu } from '@/base/common/categoryMenu'
import { createTermSearch } from '@/base/common/termSearch'
import { t } from '@/i18n'
import type {
  IContextMenuValue,
  LGraphNode
} from '@/lib/litegraph/src/litegraph'
import { LGraphCanvas, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'

import { setLegacyMenuFilter } from './nodeMenuBoundary'

type NodeClass = typeof LGraphNode
type AddNodeEntry = IContextMenuValue<string> | null

function listedNodeTypes(canvas: LGraphCanvas): NodeClass[] {
  const filter = canvas.filter || canvas.graph?.filter
  return Object.values(LiteGraph.registered_node_types).filter(
    (type) => type.filter == filter && !type.skip_list
  )
}

function addNodeAt(
  type: string,
  event: CanvasPointerEvent,
  onCreated?: (node: LGraphNode) => void
) {
  const { graph } = LGraphCanvas.active_canvas
  if (!graph) return
  graph.beforeChange()
  try {
    const node = LiteGraph.createNode(type, undefined, { targetGraph: graph })
    if (node) {
      node.pos = [event.canvasX, event.canvasY]
      graph.add(node)
      onCreated?.(node)
    } else {
      console.warn('Failed to create node of type:', type)
    }
  } finally {
    graph.afterChange()
  }
}

function toEntries(
  entries: CategoryMenuEntry<NodeClass>[],
  event: CanvasPointerEvent,
  onCreated?: (node: LGraphNode) => void
): AddNodeEntry[] {
  return entries.map((entry) =>
    entry.kind === 'category'
      ? {
          content: entry.label,
          has_submenu: true,
          submenu: { options: toEntries(entry.children, event, onCreated) }
        }
      : {
          content: entry.label,
          value: entry.item.type,
          callback: () => {
            if (entry.item.type) addNodeAt(entry.item.type, event, onCreated)
          }
        }
  )
}

function categoryEntries(
  types: NodeClass[],
  event: CanvasPointerEvent,
  onCreated?: (node: LGraphNode) => void
): AddNodeEntry[] {
  return toEntries(
    buildCategoryMenu(
      types,
      (type) => type.category,
      (type) => type.title ?? ''
    ),
    event,
    onCreated
  )
}

function searchNodeTypes(
  types: NodeClass[],
  event: CanvasPointerEvent,
  onCreated?: (node: LGraphNode) => void
): (query: string) => MenuItem[] {
  const search = createTermSearch(
    sortBy(types, [(type) => type.title ?? type.type]),
    (type) => [type.title, type.type, type.category].filter(isString)
  )
  return (query) =>
    search(query).map((type) => ({
      key: type.type,
      label: type.title ?? type.type,
      description: type.category,
      command: () => {
        if (type.type) addNodeAt(type.type, event, onCreated)
      }
    }))
}

/**
 * An "Add Node" item whose submenu lists node categories declaratively,
 * led by a search item when `openSearch` is given. The Vue menu also filters
 * every listed node type from a field at the top of the submenu.
 */
export function createAddNodeMenuItem(
  event: CanvasPointerEvent,
  {
    onCreated,
    openSearch
  }: {
    onCreated?: (node: LGraphNode) => void
    openSearch?: (event: CanvasPointerEvent) => void
  } = {}
): IContextMenuValue<string> {
  const types = listedNodeTypes(LGraphCanvas.active_canvas)
  const [coreTypes, customTypes] = partition(
    types,
    (type) => type.nodeData?.isCoreNode === true
  )
  const core = categoryEntries(coreTypes, event, onCreated)
  const custom = categoryEntries(customTypes, event, onCreated)
  const search: AddNodeEntry[] = openSearch
    ? [{ content: 'Search Nodes', callback: () => openSearch(event) }, null]
    : []
  const item: IContextMenuValue<string> = {
    content: 'Add Node',
    has_submenu: true,
    submenu: {
      options: [
        ...search,
        ...core,
        ...(core.length && custom.length ? [null] : []),
        ...custom
      ]
    }
  }
  setLegacyMenuFilter(item, {
    placeholder: t('g.searchNodes'),
    emptyLabel: t('g.noResults'),
    search: searchNodeTypes(types, event, onCreated)
  })
  return item
}
