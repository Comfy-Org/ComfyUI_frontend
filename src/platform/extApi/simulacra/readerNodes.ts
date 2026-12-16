import type {
  DocumentReader,
  JsonValue,
  NodeId,
  NodeRecord
} from '@/platform/extApi/types'

/** The record of `nodeId` among every node of `doc`. */
export function nodeIn(
  doc: DocumentReader,
  nodeId: NodeId | undefined
): NodeRecord | undefined {
  return doc.queryNodes({ scope: 'all' }).find((node) => node.id === nodeId)
}

/** The value of the widget `name` on `nodeId` in `doc`. */
export function widgetValueIn(
  doc: DocumentReader,
  nodeId: NodeId | undefined,
  name: string
): JsonValue | undefined {
  return nodeIn(doc, nodeId)?.widgets.find((widget) => widget.name === name)
    ?.value
}

/** The nodes of the group `groupId` in `doc`. */
export function groupNodeIds(
  doc: DocumentReader,
  groupId: string
): readonly NodeId[] {
  return doc.getGroups().find((group) => group.id === groupId)?.nodeIds ?? []
}
