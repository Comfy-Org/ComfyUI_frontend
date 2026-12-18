import { nodesMap } from '@comfyorg/comfy-multi-player'
import type { Op } from '@comfyorg/comfy-multi-player'
import type * as Y from 'yjs'

import {
  readSubgraphInteriorLinks,
  readSubgraphInteriorTypes
} from './agentSubgraphDefinitions'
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
 * the document, since a person's own write leaves the rejected value live,
 * unless a `newer` write still waiting on the host addresses the same widget.
 * A rejected interior `add_node` removes the live node when the document
 * lacks it, and a rejected interior `connect` removes its live link when the
 * document lacks it and replays the document links into the addressed input,
 * unless a `newer` interior connect still waiting on the host addresses that
 * input. Other interior ops are skipped.
 */
export function changesForRejectedOps(
  doc: Y.Doc,
  ops: readonly Op[],
  ownsInput: OwnsLinkInput = NO_OWNED_INPUTS,
  interior: InteriorRejection = {}
): FrameChanges {
  const nodes = new Map<string, NodeChange>()
  const widgets = new Map<string, Set<string>>()
  const resyncNodes = new Map<string, Set<string>>()
  const links = new Set<string>()
  const interiors = interiorChanges(doc, ops, interior)
  const structure = interiorStructureChanges(doc, ops, interior)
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
  return {
    nodes,
    widgets,
    resyncNodes,
    links: withoutOwnedInputs(doc, links, ownsInput),
    ...(interiors.size > 0 ? { interiors } : {}),
    ...structure
  }
}

type KeyedIds = Map<string, Set<string>>

function addKeyed(keyed: KeyedIds, definitionId: string, id: string): void {
  const ids = keyed.get(definitionId) ?? new Set<string>()
  ids.add(id)
  keyed.set(definitionId, ids)
}

interface InteriorInput {
  definitionId: string
  nodeId: string
  slot: number
}

function interiorStructureChanges(
  doc: Y.Doc,
  ops: readonly Op[],
  { newer = [], docInteriorId = SAME_INTERIOR_ID }: InteriorRejection
): Pick<
  FrameChanges,
  'interiorDeletes' | 'interiorLinkDeletes' | 'interiorLinkAdds'
> {
  const routed = ops.filter(isRoutedStructureOp)
  if (routed.length === 0) return {}
  let interiorTypes: InteriorTypes | undefined
  const readTypes = () => (interiorTypes ??= readSubgraphInteriorTypes(doc))
  const docLinks = readSubgraphInteriorLinks(doc)
  const definitionOf = (path: readonly (string | number)[]) => {
    const [hostId, ...route] = path.map(String)
    return routeDefinition(
      nodesMap(doc).get(hostId)?.get('type'),
      route,
      readTypes,
      docInteriorId
    )
  }
  const docId = (definitionId: string, liveId: string | number) =>
    docInteriorId(definitionId, String(liveId), readTypes().get(definitionId))
  const inputOf = (op: RoutedConnect): InteriorInput | undefined => {
    const definitionId = definitionOf(op.path)
    if (definitionId === undefined || typeof op.to_slot !== 'number') return
    const nodeId = docId(definitionId, op.to_node)
    if (nodeId === undefined) return
    return { definitionId, nodeId, slot: op.to_slot }
  }
  const inputKey = ({ definitionId, nodeId, slot }: InteriorInput) =>
    JSON.stringify([definitionId, nodeId, slot])
  const owned = new Set(
    newer.filter(isRoutedConnect).flatMap((op) => {
      const input = inputOf(op)
      return input ? [inputKey(input)] : []
    })
  )
  const interiorDeletes: KeyedIds = new Map()
  const interiorLinkDeletes: KeyedIds = new Map()
  const interiorLinkAdds: KeyedIds = new Map()
  for (const op of routed) {
    const definitionId = definitionOf(op.path)
    if (definitionId === undefined) continue
    if (op.op === 'add_node') {
      const nodeId = docId(definitionId, op.node_id)
      if (nodeId !== undefined && !readTypes().get(definitionId)?.has(nodeId))
        addKeyed(interiorDeletes, definitionId, nodeId)
      continue
    }
    const links = docLinks.get(definitionId)
    const linkKey = String(op.link_id)
    if (!links?.has(linkKey))
      addKeyed(interiorLinkDeletes, definitionId, linkKey)
    const input = inputOf(op)
    if (!input || owned.has(inputKey(input))) continue
    for (const [key, link] of links ?? [])
      if (link.target === input.nodeId && link.targetSlot === input.slot)
        addKeyed(interiorLinkAdds, definitionId, key)
  }
  return {
    ...(interiorDeletes.size > 0 ? { interiorDeletes } : {}),
    ...(interiorLinkDeletes.size > 0 ? { interiorLinkDeletes } : {}),
    ...(interiorLinkAdds.size > 0 ? { interiorLinkAdds } : {})
  }
}

type RoutedConnect = Extract<Op, { op: 'connect' }> & {
  path: [string | number, ...(string | number)[]]
}

type RoutedStructureOp =
  | (Extract<Op, { op: 'add_node' }> & { path: [string, ...string[]] })
  | RoutedConnect

function isRoutedConnect(op: Op): op is RoutedConnect {
  return op.op === 'connect' && op.path != null && op.path.length > 0
}

function isRoutedStructureOp(op: Op): op is RoutedStructureOp {
  if (op.op === 'add_node') return op.path != null && op.path.length > 0
  return isRoutedConnect(op)
}

type InteriorTypes = ReturnType<typeof readSubgraphInteriorTypes>

interface InteriorWidget {
  definitionId: string
  nodeId: string
  widget: string
}

/**
 * The document id of live interior node `liveId` in `definitionId`, or
 * undefined when the document holds no node for it.
 */
export type DocInteriorId = (
  definitionId: string,
  liveId: string,
  docTypes: ReadonlyMap<string, string | undefined> | undefined
) => string | undefined

const SAME_INTERIOR_ID: DocInteriorId = (_, liveId) => liveId

export interface InteriorRejection {
  /** Local ops still waiting on the host, newer than the rejected batch. */
  newer?: readonly Op[]
  docInteriorId?: DocInteriorId
}

function interiorChanges(
  doc: Y.Doc,
  ops: readonly Op[],
  { newer = [], docInteriorId = SAME_INTERIOR_ID }: InteriorRejection
): Map<string, Map<string, Set<string>>> {
  const interiors = new Map<string, Map<string, Set<string>>>()
  let interiorTypes: InteriorTypes | undefined
  const readTypes = () => (interiorTypes ??= readSubgraphInteriorTypes(doc))
  const resolve = (op: Op) => interiorWidget(doc, op, readTypes, docInteriorId)
  const owned = new Set(
    newer.flatMap((op) => {
      const widget = resolve(op)
      return widget ? [interiorWidgetKey(widget)] : []
    })
  )
  for (const op of ops) {
    const widget = resolve(op)
    if (widget && !owned.has(interiorWidgetKey(widget)))
      addInteriorWidget(widget, interiors)
  }
  return interiors
}

function interiorWidget(
  doc: Y.Doc,
  op: Op,
  readTypes: () => InteriorTypes,
  docInteriorId: DocInteriorId
): InteriorWidget | null {
  if (op.op !== 'set_widget' || op.path == null) return null
  const [hostId, ...route] = op.path
  const interiorId = route.pop()
  if (interiorId === undefined) return null
  const definitionId = routeDefinition(
    nodesMap(doc).get(hostId)?.get('type'),
    route,
    readTypes,
    docInteriorId
  )
  if (definitionId === undefined) return null
  const types = readTypes().get(definitionId)
  const nodeId = docInteriorId(definitionId, interiorId, types)
  if (nodeId === undefined) return null
  return { definitionId, nodeId, widget: op.inner_widget }
}

function routeDefinition(
  rootType: unknown,
  route: readonly string[],
  readTypes: () => InteriorTypes,
  docInteriorId: DocInteriorId
): string | undefined {
  let definitionId = typeof rootType === 'string' ? rootType : undefined
  for (const liveId of route) {
    if (definitionId === undefined) return undefined
    const types = readTypes().get(definitionId)
    const docId = docInteriorId(definitionId, liveId, types)
    definitionId = docId === undefined ? undefined : types?.get(docId)
  }
  return definitionId
}

function interiorWidgetKey({
  definitionId,
  nodeId,
  widget
}: InteriorWidget): string {
  return JSON.stringify([definitionId, nodeId, widget])
}

function addInteriorWidget(
  { definitionId, nodeId, widget }: InteriorWidget,
  interiors: Map<string, Map<string, Set<string>>>
): void {
  const nodes = interiors.get(definitionId) ?? new Map<string, Set<string>>()
  const names = nodes.get(nodeId) ?? new Set<string>()
  names.add(widget)
  nodes.set(nodeId, names)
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
