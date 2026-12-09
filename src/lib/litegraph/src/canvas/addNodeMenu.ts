import type {
  LGraphCanvas,
  LGraphNode
} from '@comfyorg/graph-model/entityRegistry'
import { partition } from 'es-toolkit'

import type { CategoryMenuEntry } from '@/base/common/categoryMenu'
import { buildCategoryMenu } from '@/base/common/categoryMenu'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'

import { LiteGraph } from '@/lib/litegraph/src/litegraphInstance'
import type { IContextMenuValue } from '@/lib/litegraph/src/types/contextMenu'

type NodeClass = (typeof LiteGraph.registered_node_types)[string]
type AddNodeEntry = IContextMenuValue<string> | null

/** What an Add Node item lists and how it adds a node, for renderers that extend the item. */
interface AddNodeMenuContext {
  types: NodeClass[]
  addNode(type: string): void
  /** True when each added node connects to the link the menu opened on. */
  connectsNewNode: boolean
}

const contexts = new WeakMap<IContextMenuValue, AddNodeMenuContext>()

function listedNodeTypes(canvas: LGraphCanvas): NodeClass[] {
  const filter = canvas.filter || canvas.graph?.filter
  return Object.values(LiteGraph.registered_node_types).filter(
    (type) => type.filter == filter && !type.skip_list
  )
}

function addNodeAt(
  canvas: LGraphCanvas,
  type: string,
  position: Point,
  onCreated?: (node: LGraphNode) => void
) {
  const { graph } = canvas
  if (!graph) return
  graph.beforeChange()
  try {
    const node = LiteGraph.createNode(type, undefined, { targetGraph: graph })
    if (!node) {
      console.warn('Failed to create node of type:', type)
      return
    }
    node.pos = [position[0], position[1]]
    graph.add(node)
    onCreated?.(node)
  } finally {
    graph.afterChange()
  }
}

function toEntries(
  entries: CategoryMenuEntry<NodeClass>[],
  addNode: (type: string) => void
): AddNodeEntry[] {
  return entries.map((entry) =>
    entry.kind === 'category'
      ? {
          content: entry.label,
          value: entry.path,
          has_submenu: true,
          submenu: { options: toEntries(entry.children, addNode) }
        }
      : {
          content: entry.label,
          value: entry.item.type,
          callback: () => {
            if (entry.item.type) addNode(entry.item.type)
          }
        }
  )
}

function categoryEntries(
  types: NodeClass[],
  addNode: (type: string) => void
): AddNodeEntry[] {
  return toEntries(
    buildCategoryMenu(
      types,
      (type) => type.category,
      (type) => type.title ?? ''
    ),
    addNode
  )
}

function createContext(
  canvas: LGraphCanvas,
  position: Point,
  onCreated?: (node: LGraphNode) => void
): AddNodeMenuContext {
  return {
    types: listedNodeTypes(canvas),
    addNode: (type) => addNodeAt(canvas, type, position, onCreated),
    connectsNewNode: onCreated !== undefined
  }
}

function contextEntries({
  types,
  addNode
}: AddNodeMenuContext): AddNodeEntry[] {
  const [coreTypes, customTypes] = partition(
    types,
    (type) => type.nodeData?.isCoreNode === true
  )
  const core = categoryEntries(coreTypes, addNode)
  const custom = categoryEntries(customTypes, addNode)
  return [...core, ...(core.length && custom.length ? [null] : []), ...custom]
}

/** The node categories of `canvas`, core before custom, each adding its node at `position`. */
export function addNodeMenuEntries(
  canvas: LGraphCanvas,
  position: Point,
  onCreated?: (node: LGraphNode) => void
): AddNodeEntry[] {
  return contextEntries(createContext(canvas, position, onCreated))
}

/** An "Add Node" item whose submenu lists the node categories of `canvas`; `onCreated` receives each added node. */
export function createAddNodeMenuItem(
  canvas: LGraphCanvas,
  position: Point,
  onCreated?: (node: LGraphNode) => void
): IContextMenuValue<string> {
  const context = createContext(canvas, position, onCreated)
  const item: IContextMenuValue<string> = {
    content: 'Add Node',
    has_submenu: true,
    submenu: { options: contextEntries(context) }
  }
  contexts.set(item, context)
  return item
}

/** The context of an item built by `createAddNodeMenuItem`, or undefined for any other item. */
export function getAddNodeMenuContext(
  item: IContextMenuValue
): AddNodeMenuContext | undefined {
  return contexts.get(item)
}
