import { nodesMap } from '@comfyorg/comfy-multi-player'
import type { Op } from '@comfyorg/comfy-multi-player'
import type * as Y from 'yjs'

import { readSubgraphInteriorTypes } from './agentSubgraphDefinitions'
import type { FrameChanges, NodeChange } from './liveGraphApplier'
import { docLinksIncident, readDocLink } from './liveGraphApplier'

/**
 * True when a newer local link edit, still waiting on the host, addresses
 * document input `slot` of node `nodeId`.
 */
export type OwnsLinkInput = (nodeId: string, slot: number) => boolean

const NO_OWNED_INPUTS: OwnsLinkInput = () => false

function docLinksIntoAddressedInput(
  doc: Y.Doc,
  op: Extract<Op, { op: 'connect' | 'disconnect' }>
): string[] {
  const target = String(op.to_node)
  const slot = op.to_slot
  if (typeof slot !== 'number') return []
  return docLinksIncident(doc, target)
    .filter((link) => link.target === target && link.targetSlot === slot)
    .map((link) => String(link.id))
}

/** Drops document links into an input a newer local link edit owns. */
export function withoutOwnedInputs(
  doc: Y.Doc,
  links: Iterable<string>,
  ownsInput: OwnsLinkInput
): Set<string> {
  return new Set(
    [...links].filter((key) => {
      const link = readDocLink(doc, key)
      return link === null || !ownsInput(link.target, link.targetSlot)
    })
  )
}

/**
 * The live-graph changes that put a host-rejected human batch back the way
 * the document has it. Each op names exactly the node, widget, link, or field
 * register it claimed; replaying those registers from the document undoes the
 * live edit without touching anything else. A link op with a numeric slot
 * also replays the document links into that input, since the live edit may
 * have replaced one of them; a grow names no document slot, so it replays
 * only its own link. A document link into an input that a newer local edit
 * owns is left alone. A node the document lacks is removed live along with
 * its links; one it holds is restored with the document links incident to it.
 * A rejected interior `set_widget` replays the interior node's widget from
 * the document, since a person's own write leaves the rejected value live.
 * Its route is followed host by host through nested definitions to the one
 * that owns the node. Other interior (`path`) ops are skipped: a
 * rejected agent write echoed back leaves the live interior at the document
 * value already.
 */
export function changesForRejectedOps(
  doc: Y.Doc,
  ops: readonly Op[],
  ownsInput: OwnsLinkInput = NO_OWNED_INPUTS
): FrameChanges {
  const nodes = new Map<string, NodeChange>()
  const widgets = new Map<string, Set<string>>()
  const resyncNodes = new Map<string, Set<string>>()
  const links = new Set<string>()
  const interiors = new Map<string, Map<string, Set<string>>>()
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
    if ('path' in op && op.path != null) {
      addInteriorWidget(doc, op, interiors)
      continue
    }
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
  return {
    nodes,
    widgets,
    resyncNodes,
    links: withoutOwnedInputs(doc, links, ownsInput),
    ...(interiors.size > 0 ? { interiors } : {})
  }
}

function addInteriorWidget(
  doc: Y.Doc,
  op: Op,
  interiors: Map<string, Map<string, Set<string>>>
): void {
  if (op.op !== 'set_widget') return
  const [hostId, ...route] = op.path ?? []
  const interiorId = route.pop()
  if (hostId === undefined || interiorId === undefined) return
  let definitionId = nodesMap(doc).get(hostId)?.get('type')
  const interiorTypes =
    route.length > 0 ? readSubgraphInteriorTypes(doc) : undefined
  for (const nestedHostId of route) {
    if (typeof definitionId !== 'string') return
    definitionId = interiorTypes?.get(definitionId)?.get(nestedHostId)
  }
  if (typeof definitionId !== 'string') return
  const nodes = interiors.get(definitionId) ?? new Map<string, Set<string>>()
  const names = nodes.get(interiorId) ?? new Set<string>()
  names.add(op.inner_widget ?? op.widget)
  nodes.set(interiorId, names)
  interiors.set(definitionId, nodes)
}

/** The `node:slot` document inputs the batch's link ops address. */
export function addressedLinkInputs(ops: readonly Op[]): Set<string> {
  const inputs = new Set<string>()
  for (const op of ops) {
    if ('path' in op && op.path != null) continue
    if (
      (op.op === 'connect' || op.op === 'disconnect') &&
      typeof op.to_slot === 'number'
    )
      inputs.add(linkInputKey(String(op.to_node), op.to_slot))
  }
  return inputs
}

export function linkInputKey(nodeId: string, slot: number): string {
  return `${nodeId}:${slot}`
}
