import { nodesMap } from '@comfyorg/comfy-multi-player'
import type { Op } from '@comfyorg/comfy-multi-player'
import type * as Y from 'yjs'

import type { FrameChanges, NodeChange } from './liveGraphApplier'
import { docLinksIncident } from './liveGraphApplier'

/**
 * The live-graph changes that put a host-rejected human batch back the way
 * the document has it. Each op names exactly the node, widget, link, or field
 * register it claimed; replaying those registers from the document undoes the
 * live edit without touching anything else. A link op also replays the
 * document links into the input it addressed, since the live edit may have
 * replaced one of them. A node the document lacks is removed live along with
 * its links; one it holds is restored with the document links incident to it.
 * Interior (`path`) writes are skipped: a rejected op never reached the
 * document, so the live interior already holds the document value and there
 * is nothing to undo here.
 */
function docLinksIntoAddressedInput(
  doc: Y.Doc,
  op: Extract<Op, { op: 'connect' | 'disconnect' }>
): string[] {
  const target = String(op.to_node)
  const slot = 'to_slot' in op ? op.to_slot : undefined
  return docLinksIncident(doc, target)
    .filter(
      (link) =>
        link.target === target &&
        (typeof slot !== 'number' || link.targetSlot === slot)
    )
    .map((link) => String(link.id))
}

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
        for (const id of docLinksIntoAddressedInput(doc, op)) links.add(id)
        break
      default:
        break
    }
  }
  return { nodes, widgets, resyncNodes, links }
}
