import { nodesMap } from '@comfyorg/comfy-multi-player'
import type { Op } from '@comfyorg/comfy-multi-player'
import type * as Y from 'yjs'

import type { FrameChanges, NodeChange } from './liveGraphApplier'
import { docLinksIncident } from './liveGraphApplier'

export function changesForRejectedOps(
  doc: Y.Doc,
  ops: readonly Op[]
): FrameChanges {
  const nodes = new Map<string, NodeChange>()
  const widgets = new Map<string, Set<string>>()
  const resyncNodes = new Map<string, Set<string>>()
  const links = new Set<string>()
  const docNodes = nodesMap(doc)
  const settleNode = (id: string): void => {
    if (!docNodes.has(id)) {
      nodes.set(id, 'delete')
      return
    }
    nodes.set(id, 'add')
    for (const link of docLinksIncident(doc, id)) links.add(String(link.id))
  }
  for (const op of ops) {
    if ('path' in op && op.path != null) continue
    switch (op.op) {
      case 'add_node':
      case 'delete_node':
        settleNode(String(op.node_id))
        break
      case 'clear':
        for (const id of op.removed_nodes) settleNode(String(id))
        break
      case 'set_widget': {
        const id = String(op.node_id)
        const names = widgets.get(id) ?? new Set<string>()
        names.add(op.widget)
        widgets.set(id, names)
        break
      }
      case 'set_node_field': {
        const id = String(op.node_id)
        const keys = resyncNodes.get(id) ?? new Set<string>()
        keys.add(op.field)
        resyncNodes.set(id, keys)
        break
      }
      case 'connect':
      case 'disconnect':
        links.add(String(op.link_id))
        break
      default:
        break
    }
  }
  return { nodes, widgets, resyncNodes, links }
}
