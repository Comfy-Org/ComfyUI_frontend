import { nodesMap } from '@comfyorg/comfy-multi-player'
import type { Op } from '@comfyorg/comfy-multi-player'
import type * as Y from 'yjs'

import { SUBGRAPH_INPUT_ID } from '@/lib/litegraph/src/constants'

import type { InteriorLink } from './agentSubgraphDefinitions'
import {
  readSubgraphInteriorLinks,
  readSubgraphInteriorTypes,
  readSubgraphInteriorWidgets,
} from './agentSubgraphDefinitions'
import type { GraphOperation } from './graphOperations'
import type { FrameChanges, NodeChange } from './liveGraphApplier'
import { docLinksIncident, readDocLink } from './liveGraphApplier'
import type { InteriorRegister } from './localWidgetWrites'

/**
 * True when a newer local link edit, still waiting on the host, addresses
 * document input `slot` of node `nodeId`.
 */
export type OwnsLinkInput = (nodeId: string, slot: number) => boolean

const NO_OWNED_INPUTS: OwnsLinkInput = () => false

function docLinksIntoAddressedInput(
  doc: Y.Doc,
  op: Extract<Op, { op: 'connect' | 'disconnect' }>,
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
  ownsInput: OwnsLinkInput,
): Set<string> {
  return new Set(
    [...links].filter((key) => {
      const link = readDocLink(doc, key)
      return link === null || !ownsInput(link.target, link.targetSlot)
    }),
  )
}

/**
 * The live-graph changes that put a host-rejected human batch back the way
 * the document has it, touching only what each rejected op claimed.
 */
export function changesForRejectedOps(
  doc: Y.Doc,
  ops: readonly Op[],
  ownsInput: OwnsLinkInput = NO_OWNED_INPUTS,
  interior: InteriorRejection = {},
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
    ...structure,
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

function inputKey({ definitionId, nodeId, slot }: InteriorInput): string {
  return JSON.stringify([definitionId, nodeId, slot])
}

function interiorResolver(doc: Y.Doc, docInteriorId: DocInteriorId) {
  let interiorTypes: InteriorTypes | undefined
  const readTypes = () => (interiorTypes ??= readSubgraphInteriorTypes(doc))
  const definitionOf = (path: readonly (string | number)[]) => {
    const [hostId, ...route] = path.map(String)
    return routeDefinition(
      nodesMap(doc).get(hostId)?.get('type'),
      route,
      readTypes,
      docInteriorId,
    )
  }
  const docId = (definitionId: string, liveId: string | number) =>
    docInteriorId(definitionId, String(liveId), readTypes().get(definitionId))
  const addressedId = (
    definitionId: string,
    path: readonly (string | number)[],
    id: string | number,
  ) => (path.length === 1 ? String(id) : docId(definitionId, id))
  const inputOf = (op: RoutedConnect): InteriorInput | undefined => {
    const definitionId = definitionOf(op.path)
    if (definitionId === undefined || typeof op.to_slot !== 'number') return
    const nodeId = addressedId(definitionId, op.path, op.to_node)
    if (nodeId === undefined) return
    return { definitionId, nodeId, slot: op.to_slot }
  }
  return { readTypes, definitionOf, docId, addressedId, inputOf }
}

type InteriorResolver = ReturnType<typeof interiorResolver>

interface InteriorStructure {
  interiorAdds: KeyedIds
  interiorDeletes: KeyedIds
  interiorUnpairedDeletes: KeyedIds
  interiorLinkDeletes: KeyedIds
  interiorLinkAdds: KeyedIds
}

function interiorStructureChanges(
  doc: Y.Doc,
  ops: readonly Op[],
  { newer = [], docInteriorId = SAME_INTERIOR_ID }: InteriorRejection,
): Partial<InteriorStructure> {
  const routed = ops.filter(isRoutedStructureOp)
  if (routed.length === 0) return {}
  const resolve = interiorResolver(doc, docInteriorId)
  const docLinks = readSubgraphInteriorLinks(doc)
  const linksInto = docLinksIntoIndex(docLinks)
  const owned = ownedInputs(resolve, newer)
  const deleted = deletedInteriors(resolve, ops)
  const out: InteriorStructure = {
    interiorAdds: new Map(),
    interiorDeletes: new Map(),
    interiorUnpairedDeletes: new Map(),
    interiorLinkDeletes: new Map(),
    interiorLinkAdds: new Map(),
  }
  for (const op of routed) {
    const definitionId = resolve.definitionOf(op.path)
    if (definitionId === undefined) continue
    if (op.op === 'add_node')
      revertInteriorAdd(
        resolve,
        docLinks.get(definitionId),
        definitionId,
        op,
        out,
      )
    else
      revertInteriorConnect(resolve, docLinks.get(definitionId), op, {
        definitionId,
        linksInto,
        owned,
        deleted,
        out,
      })
  }
  omitLinksToMissingNodes(out, deleted, docLinks)
  return {
    ...nonEmpty('interiorAdds', out.interiorAdds),
    ...nonEmpty('interiorDeletes', out.interiorDeletes),
    ...nonEmpty('interiorUnpairedDeletes', out.interiorUnpairedDeletes),
    ...nonEmpty('interiorLinkDeletes', out.interiorLinkDeletes),
    ...nonEmpty('interiorLinkAdds', out.interiorLinkAdds),
  }
}

function omitLinksToMissingNodes(
  out: InteriorStructure,
  deleted: ReadonlySet<string>,
  docLinks: ReturnType<typeof readSubgraphInteriorLinks>,
): void {
  for (const [definitionId, ids] of out.interiorLinkAdds) {
    const missing = (id: string) =>
      deleted.has(`${definitionId}:${id}`) &&
      !out.interiorAdds.get(definitionId)?.has(id)
    for (const id of ids) {
      const link = docLinks.get(definitionId)?.get(id)
      if (link && (missing(link.origin) || missing(link.target))) ids.delete(id)
    }
    if (!ids.size) out.interiorLinkAdds.delete(definitionId)
  }
}

function ownedInputs(
  resolve: InteriorResolver,
  newer: readonly Op[],
): Set<string> {
  return new Set(
    newer.filter(isRoutedConnect).flatMap((op) => {
      const input = resolve.inputOf(op)
      return input ? [inputKey(input)] : []
    }),
  )
}

function deletedInteriors(
  resolve: InteriorResolver,
  ops: readonly Op[],
): Set<string> {
  const deleted = new Set<string>()
  for (const op of ops) {
    if (op.op !== 'delete_node' || !op.path?.length) continue
    const definitionId = resolve.definitionOf(op.path)
    if (definitionId === undefined) continue
    const nodeId = resolve.addressedId(definitionId, op.path, op.node_id)
    if (nodeId !== undefined) deleted.add(`${definitionId}:${nodeId}`)
  }
  return deleted
}

function revertInteriorAdd(
  resolve: InteriorResolver,
  links: ReadonlyMap<string, InteriorLink> | undefined,
  definitionId: string,
  op: Extract<Op, { op: 'add_node' }>,
  out: InteriorStructure,
): void {
  const nodeId = resolve.docId(definitionId, op.node_id)
  if (nodeId === undefined) {
    addKeyed(out.interiorUnpairedDeletes, definitionId, String(op.node_id))
    return
  }
  if (resolve.readTypes().get(definitionId)?.has(nodeId)) return
  addKeyed(out.interiorDeletes, definitionId, nodeId)
  for (const [key, link] of links ?? [])
    if (link.origin === String(SUBGRAPH_INPUT_ID))
      addKeyed(out.interiorLinkAdds, definitionId, key)
}

function revertInteriorConnect(
  resolve: InteriorResolver,
  links: ReadonlyMap<string, InteriorLink> | undefined,
  op: RoutedConnect,
  {
    definitionId,
    linksInto,
    owned,
    deleted,
    out,
  }: {
    definitionId: string
    linksInto: (input: InteriorInput) => readonly string[]
    owned: ReadonlySet<string>
    deleted: ReadonlySet<string>
    out: InteriorStructure
  },
): void {
  const linkKey = String(op.link_id)
  if (!docHoldsLink(resolve, definitionId, links?.get(linkKey), op))
    addKeyed(out.interiorLinkDeletes, definitionId, linkKey)
  const input = resolve.inputOf(op)
  if (
    !input ||
    owned.has(inputKey(input)) ||
    deleted.has(`${definitionId}:${input.nodeId}`)
  )
    return
  for (const key of linksInto(input)) {
    const origin = links?.get(key)?.origin
    if (origin !== undefined && deleted.has(`${definitionId}:${origin}`)) {
      if (
        links &&
        !deleted.has(`${definitionId}:${op.from_node}`) &&
        op.path.length === 1 &&
        resolve.readTypes().get(definitionId)?.has(origin)
      )
        restoreBypassedNode(op, definitionId, origin, links, owned, out)
      continue
    }
    addKeyed(out.interiorLinkAdds, definitionId, key)
  }
}

function restoreBypassedNode(
  op: RoutedConnect,
  definitionId: string,
  middle: string,
  links: ReadonlyMap<string, InteriorLink>,
  owned: ReadonlySet<string>,
  out: InteriorStructure,
): void {
  const source = String(op.from_node)
  const bypassed = [...links.values()].some(
    (link) =>
      link.target === middle &&
      link.origin === source &&
      link.originSlot === op.from_slot,
  )
  if (!bypassed) return
  addKeyed(out.interiorAdds, definitionId, middle)
  for (const [id, link] of links) {
    if (link.target !== middle && link.origin !== middle) continue
    const input = { definitionId, nodeId: link.target, slot: link.targetSlot }
    if (!owned.has(inputKey(input)))
      addKeyed(out.interiorLinkAdds, definitionId, id)
  }
}

function docHoldsLink(
  resolve: InteriorResolver,
  definitionId: string,
  link: InteriorLink | undefined,
  op: RoutedConnect,
): boolean {
  if (!link) return false
  return (
    link.origin === resolve.addressedId(definitionId, op.path, op.from_node) &&
    link.target === resolve.addressedId(definitionId, op.path, op.to_node) &&
    (typeof op.to_slot !== 'number' || link.targetSlot === op.to_slot)
  )
}

function docLinksIntoIndex(
  docLinks: ReadonlyMap<string, ReadonlyMap<string, InteriorLink>>,
): (input: InteriorInput) => readonly string[] {
  const byDefinition = new Map<string, Map<string, string[]>>()
  const indexOf = (definitionId: string): Map<string, string[]> => {
    const cached = byDefinition.get(definitionId)
    if (cached) return cached
    const index = new Map<string, string[]>()
    for (const [key, link] of docLinks.get(definitionId) ?? []) {
      const at = inputKey({
        definitionId,
        nodeId: link.target,
        slot: link.targetSlot,
      })
      const keys = index.get(at) ?? []
      keys.push(key)
      index.set(at, keys)
    }
    byDefinition.set(definitionId, index)
    return index
  }
  return (input) => indexOf(input.definitionId).get(inputKey(input)) ?? []
}

function nonEmpty<K extends string>(
  key: K,
  keyed: KeyedIds,
): Partial<Record<K, KeyedIds>> {
  return keyed.size > 0 ? ({ [key]: keyed } as Record<K, KeyedIds>) : {}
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
  docTypes: ReadonlyMap<string, string | undefined> | undefined,
) => string | undefined

const SAME_INTERIOR_ID: DocInteriorId = (_, liveId) => liveId

export interface InteriorRejection {
  /** Local ops still waiting on the host, newer than the rejected batch. */
  newer?: readonly Op[]
  docInteriorId?: DocInteriorId
  /**
   * The definition an interior write was noted against. Preferred over the
   * document route, which may by now name a different host at the same id.
   */
  notedDefinition?: (op: GraphOperation) => string | undefined
}

function interiorChanges(
  doc: Y.Doc,
  ops: readonly Op[],
  {
    newer = [],
    docInteriorId = SAME_INTERIOR_ID,
    notedDefinition,
  }: InteriorRejection,
): Map<string, Map<string, Set<string>>> {
  const interiors = new Map<string, Map<string, Set<string>>>()
  let interiorTypes: InteriorTypes | undefined
  const readTypes = () => (interiorTypes ??= readSubgraphInteriorTypes(doc))
  const resolve = (op: Op) =>
    interiorWidget(doc, op, readTypes, docInteriorId, notedDefinition)
  const owned = new Set(
    newer.flatMap((op) => {
      const widget = resolve(op)
      return widget ? [interiorWidgetKey(widget)] : []
    }),
  )
  for (const op of ops) {
    const widget = resolve(op)
    if (widget && !owned.has(interiorWidgetKey(widget)))
      addInteriorWidget(widget, interiors)
  }
  return interiors
}

/**
 * Reads the document value of a pending interior register: the widget of the
 * document node paired with its live interior.
 */
export function interiorWidgetReader(doc: Y.Doc, docInteriorId: DocInteriorId) {
  let types: InteriorTypes | undefined
  let values: ReturnType<typeof readSubgraphInteriorWidgets> | undefined
  return ({ definitionId, nodeId, widget }: InteriorRegister) => {
    types ??= readSubgraphInteriorTypes(doc)
    const docId = docInteriorId(definitionId, nodeId, types.get(definitionId))
    if (docId === undefined) return undefined
    values ??= readSubgraphInteriorWidgets(doc)
    const widgets = values.get(definitionId)?.get(docId)
    return widgets && !Array.isArray(widgets) && Object.hasOwn(widgets, widget)
      ? Reflect.get(widgets, widget)
      : undefined
  }
}

function directWidgetId(
  types: ReadonlyMap<string, unknown> | undefined,
  id: string,
) {
  return types?.has(id) ? id : undefined
}

function interiorWidget(
  doc: Y.Doc,
  op: GraphOperation,
  readTypes: () => InteriorTypes,
  docInteriorId: DocInteriorId,
  notedDefinition?: (op: GraphOperation) => string | undefined,
): InteriorWidget | null {
  if (op.op !== 'set_widget' || op.path == null) return null
  const [hostId, ...route] = op.path
  const interiorId = route.pop()
  if (interiorId === undefined) return null
  const definitionId =
    notedDefinition?.(op) ??
    routeDefinition(
      nodesMap(doc).get(hostId)?.get('type'),
      route,
      readTypes,
      docInteriorId,
    )
  if (definitionId === undefined) return null
  const types = readTypes().get(definitionId)
  // A local write to a direct interior of a root host addresses its node by
  // document id, which differs from the live id when LiteGraph renumbered
  // the node (see docOpMinter). Deeper routes still carry live ids.
  const nodeId =
    route.length === 0
      ? directWidgetId(types, interiorId)
      : docInteriorId(definitionId, interiorId, types)
  if (nodeId === undefined) return null
  return { definitionId, nodeId, widget: op.inner_widget }
}

function routeDefinition(
  rootType: unknown,
  route: readonly string[],
  readTypes: () => InteriorTypes,
  docInteriorId: DocInteriorId,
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
  widget,
}: InteriorWidget): string {
  return JSON.stringify([definitionId, nodeId, widget])
}

function addInteriorWidget(
  { definitionId, nodeId, widget }: InteriorWidget,
  interiors: Map<string, Map<string, Set<string>>>,
): void {
  const nodes = interiors.get(definitionId) ?? new Map<string, Set<string>>()
  const names = nodes.get(nodeId) ?? new Set<string>()
  names.add(widget)
  nodes.set(nodeId, names)
  interiors.set(definitionId, nodes)
}

/** Root inputs by document slot, or by name until a grow has a slot. */
export function addressedLinkInputs(ops: readonly Op[]): Set<string> {
  const inputs = new Set<string>()
  for (const op of ops) {
    if ('path' in op && op.path != null) continue
    if (
      (op.op === 'connect' || op.op === 'disconnect') &&
      typeof op.to_slot === 'number'
    )
      inputs.add(linkInputKey(String(op.to_node), op.to_slot))
    else if (op.op === 'connect')
      inputs.add(
        grownInputKey(
          String(op.to_node),
          op.grow.promoted ? op.grow.name : String(op.link_id),
          op.grow.promoted ? 'name' : 'grow_id',
        ),
      )
  }
  return inputs
}

export function linkInputKey(nodeId: string, slot: number): string {
  return `${nodeId}:${slot}`
}

export function grownInputKey(
  nodeId: string,
  identity: string,
  kind: 'name' | 'grow_id',
): string {
  return JSON.stringify([nodeId, kind, identity])
}
