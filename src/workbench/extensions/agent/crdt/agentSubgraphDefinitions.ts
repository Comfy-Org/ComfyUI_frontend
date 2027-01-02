import {
  LEGACY_NODE_INCARNATION,
  NODE_INCARNATION_KEY,
  OPAQUE_WIDGETS_KEY,
  compareStampKeys,
  linksMap,
  nodesMap,
} from '@comfyorg/comfy-multi-player'
import type { StampKey } from '@comfyorg/comfy-multi-player'
import type { ExportedSubgraph } from '@comfyorg/graph-model/serialisation'
import {
  zComfyLink,
  zSparseSubgraphDefinition,
} from '@comfyorg/graph-model/workflowSchema'
import { isEqual } from 'es-toolkit'
import * as Y from 'yjs'

import { SUBGRAPH_INPUT_ID } from '@/lib/litegraph/src/constants'

import type { DeleteSet } from './followerDoc'
import { omitDocumentBookkeeping } from './omitDocumentBookkeeping'

/**
 * Root map the op layer mints `definitions.subgraphs` into, keyed by
 * definition id. `@comfyorg/comfy-multi-player` reads it through its private
 * `definitionsMap()`, which is not part of the package's public surface.
 */
const DEFINITIONS_ROOT = 'definitions'

/** Mint-order registers kept beside the interior `nodes`/`links` maps. */
const NODE_ORDER = 'node_order'
const LINK_ORDER = 'link_order'

/** The op layer reserves double-underscore definition keys for bookkeeping. */
function isDefinitionBookkeeping(key: string): boolean {
  return key.startsWith('__')
}

/**
 * Own-key filter shared by both record readers. Assigning through
 * `record['__proto__']` swaps the record's prototype, so a document carrying
 * that key would hand LiteGraph an object whose inherited keys it never wrote.
 */
function isReadableKey(key: string): boolean {
  return key !== '__proto__'
}

function withoutUnsafeKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutUnsafeKeys)
  if (typeof value !== 'object' || value === null) return value
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return value
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, nested]) =>
      isReadableKey(key) ? [[key, withoutUnsafeKeys(nested)]] : [],
    ),
  )
}

/**
 * A value slot's JSON view. Every shared type, and a subdocument, answers
 * `toJSON()`; `structuredClone` throws on all of them, and this reader runs
 * as a bare argument inside the follower's frame reconcile, where one throw
 * would stall every node on the canvas. The package only mints maps and
 * arrays; the rest arrive through a doc host folding in a raw update.
 */
function plain(value: unknown): unknown {
  if (value instanceof Y.AbstractType || value instanceof Y.Doc) {
    return withoutUnsafeKeys(value.toJSON())
  }
  return withoutUnsafeKeys(structuredClone(value))
}

function withoutDefinitionBookkeeping(source: unknown): unknown {
  if (typeof source !== 'object' || source === null || Array.isArray(source)) {
    return source
  }
  return Object.fromEntries(
    Object.entries(source).flatMap(([key, value]) => {
      if (isDefinitionBookkeeping(key)) return []
      if (key !== 'definitions') return [[key, value]]
      return [[key, withoutNestedDefinitionBookkeeping(value)]]
    }),
  )
}

function withoutNestedDefinitionBookkeeping(source: unknown): unknown {
  if (typeof source !== 'object' || source === null || Array.isArray(source)) {
    return source
  }
  return Object.fromEntries(
    Object.entries(source).map(([key, value]) => [
      key,
      key === 'subgraphs' && Array.isArray(value)
        ? value.map(withoutDefinitionBookkeeping)
        : value,
    ]),
  )
}

/**
 * Register entries that name a record, first occurrence only, matching what
 * LiteGraph keeps when it normalizes a definition.
 */
function orderedKeys(register: unknown, map: Y.Map<unknown>): string[] {
  const order = Array.isArray(register)
    ? register.filter((key): key is string => typeof key === 'string')
    : [...map.keys()].sort()
  return [...new Set(order)].filter((key) => map.has(key))
}

function readInteriorNode(source: unknown): Record<string, unknown> | null {
  if (!(source instanceof Y.Map)) return null
  if (source.has('widgets') && !(source.get('widgets') instanceof Y.Map)) {
    return null
  }
  const node: Record<string, unknown> = {}
  source.forEach((value, key) => {
    if (!isReadableKey(key)) return
    if (key === 'widgets' && value instanceof Y.Map) {
      node.widgets_values_named = Object.fromEntries(
        [...value.entries()].flatMap(([name, widgetValue]) =>
          isReadableKey(name) ? [[name, plain(widgetValue)]] : [],
        ),
      )
    } else if (key === OPAQUE_WIDGETS_KEY) {
      node.widgets_values = plain(value)
    } else {
      node[key] = plain(value)
    }
  })
  return omitDocumentBookkeeping(node)
}

function isSkippedDefinitionKey(key: string): boolean {
  return (
    key === NODE_ORDER ||
    key === LINK_ORDER ||
    isDefinitionBookkeeping(key) ||
    !isReadableKey(key)
  )
}

function projectDefinitionNodes(
  source: Y.Map<unknown>,
  nodes: Y.Map<unknown>,
): Record<string, unknown>[] {
  return orderedKeys(source.get(NODE_ORDER), nodes).flatMap((id) => {
    const node = readInteriorNode(nodes.get(id))
    return node ? [node] : []
  })
}

function projectDefinitionLinks(
  source: Y.Map<unknown>,
  links: Y.Map<unknown>,
): unknown[] {
  return orderedKeys(source.get(LINK_ORDER), links).map((id) =>
    plain(links.get(id)),
  )
}

function objectFormLink(link: unknown): unknown {
  const tuple = zComfyLink.safeParse(link)
  if (!tuple.success) return link
  const [id, origin_id, origin_slot, target_id, target_slot, type] = tuple.data
  return { id, origin_id, origin_slot, target_id, target_slot, type }
}

function withObjectFormLinks(definition: unknown): unknown {
  if (
    typeof definition !== 'object' ||
    definition === null ||
    Array.isArray(definition)
  ) {
    return definition
  }
  const result: Record<string, unknown> = { ...definition }
  if (Array.isArray(result.links))
    result.links = result.links.map(objectFormLink)
  const nested = result.definitions
  if (
    typeof nested === 'object' &&
    nested !== null &&
    !Array.isArray(nested) &&
    Array.isArray(Reflect.get(nested, 'subgraphs'))
  ) {
    const subgraphs: unknown[] = Reflect.get(nested, 'subgraphs')
    result.definitions = {
      ...nested,
      subgraphs: subgraphs.map(withObjectFormLinks),
    }
  }
  return result
}

function projectDefinitionEntry(
  source: Y.Map<unknown>,
  key: string,
  value: unknown,
  excludedDefinitionIds: ReadonlySet<string>,
): Array<[string, unknown]> {
  if (isSkippedDefinitionKey(key)) return []
  if (key === 'nodes' && value instanceof Y.Map) {
    return [[key, projectDefinitionNodes(source, value)]]
  }
  if (key === 'links' && value instanceof Y.Map) {
    return [[key, projectDefinitionLinks(source, value)]]
  }
  if (key === 'definitions') {
    if (value instanceof Y.Map) {
      return [[key, readNestedDefinitions(value, excludedDefinitionIds)]]
    }
    return [[key, withoutNestedDefinitionBookkeeping(plain(value))]]
  }
  return [[key, plain(value)]]
}

function projectSubgraphDefinition(
  source: Y.Map<unknown>,
  excludedDefinitionIds: ReadonlySet<string>,
): ExportedSubgraph {
  const definition = withObjectFormLinks(
    Object.fromEntries(
      [...source.entries()].flatMap(([key, value]) =>
        projectDefinitionEntry(source, key, value, excludedDefinitionIds),
      ),
    ),
  )
  return definition as ExportedSubgraph
}

function isExcludedDefinition(
  source: Y.Map<unknown>,
  excludedDefinitionIds: ReadonlySet<string>,
): boolean {
  const id = plain(source.get('id'))
  return typeof id === 'string' && excludedDefinitionIds.has(id)
}

function readNestedDefinitions(
  source: Y.Map<unknown>,
  excludedDefinitionIds: ReadonlySet<string>,
): Record<string, unknown> {
  const definitions: Record<string, unknown> = {}
  source.forEach((value, key) => {
    if (key === 'subgraph_order' || !isReadableKey(key)) return
    if (key === 'subgraphs' && value instanceof Y.Map) {
      definitions.subgraphs = orderedKeys(
        source.get('subgraph_order'),
        value,
      ).flatMap((id) => {
        const definition = value.get(id)
        if (
          definition instanceof Y.Map &&
          isExcludedDefinition(definition, excludedDefinitionIds)
        ) {
          return []
        }
        return [
          definition instanceof Y.Map
            ? projectSubgraphDefinition(definition, excludedDefinitionIds)
            : null,
        ]
      })
    } else {
      definitions[key] = plain(value)
    }
  })
  return definitions
}

function readField(source: unknown, key: string): unknown {
  if (source instanceof Y.Map) return source.get(key)
  if (
    typeof source !== 'object' ||
    source === null ||
    !isReadableKey(key) ||
    !Object.hasOwn(source, key)
  ) {
    return undefined
  }
  return Reflect.get(source, key)
}

function readList(source: unknown): unknown[] {
  if (source instanceof Y.Array) return source.toArray()
  return Array.isArray(source) ? source : []
}

function* walkDefinitions(source: unknown): Generator {
  const pending = [source]
  while (pending.length > 0) {
    const definition = pending.pop()
    yield definition
    const container = readField(definition, 'definitions')
    const nested = readField(container, 'subgraphs')
    const definitions =
      nested instanceof Y.Map
        ? orderedKeys(readField(container, 'subgraph_order'), nested).map(
            (key) => nested.get(key),
          )
        : readList(nested)
    for (let index = definitions.length - 1; index >= 0; index--) {
      pending.push(definitions[index])
    }
  }
}

function definitionsMap(doc: Y.Doc): Y.Map<unknown> | null {
  const root = doc.share.get(DEFINITIONS_ROOT)
  if (!root) return null
  if (root instanceof Y.Map) return root
  if (root.constructor !== Y.AbstractType) return null
  return doc.getMap<unknown>(DEFINITIONS_ROOT)
}

/** The definitions root a deep observer can attach to. */
export function definitionsObserverRoot(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap<unknown>(DEFINITIONS_ROOT)
}

/** Interior widget values: named map, opaque array, or absent. */
type InteriorWidgetValues =
  | Record<string, unknown>
  | readonly unknown[]
  | undefined

function readInteriorWidgets(source: Y.Map<unknown>): InteriorWidgetValues {
  const widgets = source.get('widgets')
  if (widgets instanceof Y.Map) {
    return Object.fromEntries(
      [...widgets.entries()].flatMap(([name, value]) =>
        isReadableKey(name) ? [[name, plain(value)]] : [],
      ),
    )
  }
  const opaque = source.get(OPAQUE_WIDGETS_KEY)
  if (opaque !== undefined) {
    const value = plain(opaque)
    return Array.isArray(value) ? value : undefined
  }
  return undefined
}

function collectInteriors<T>(
  source: Y.Map<unknown>,
  read: (node: Y.Map<unknown>) => T,
  into: Map<string, Map<string, T>>,
): void {
  const id = plain(source.get('id'))
  const nodes = source.get('nodes')
  if (typeof id === 'string' && nodes instanceof Y.Map) {
    const interiors = new Map<string, T>()
    for (const nodeId of orderedKeys(source.get(NODE_ORDER), nodes)) {
      const node = nodes.get(nodeId)
      if (node instanceof Y.Map) interiors.set(nodeId, read(node))
    }
    into.set(id, interiors)
  }
  const nested = source.get('definitions')
  if (nested instanceof Y.Map) {
    const subgraphs = nested.get('subgraphs')
    if (subgraphs instanceof Y.Map) {
      subgraphs.forEach((value) => {
        if (value instanceof Y.Map) collectInteriors(value, read, into)
      })
    }
  }
}

function readAllInteriors<T>(
  doc: Y.Doc,
  read: (node: Y.Map<unknown>) => T,
): Map<string, Map<string, T>> {
  const result = new Map<string, Map<string, T>>()
  const root = definitionsMap(doc)
  if (!root) return result
  root.forEach((value) => {
    if (value instanceof Y.Map) collectInteriors(value, read, result)
  })
  return result
}

/** Every definition's interior widget values, in mint order. */
export function readSubgraphInteriorWidgets(
  doc: Y.Doc,
): Map<string, Map<string, InteriorWidgetValues>> {
  return readAllInteriors(doc, readInteriorWidgets)
}

function readNodeStampTargets(doc: Y.Doc): [string[], string][] {
  const targets: [string[], string][] = []
  for (const key of doc.getMap<unknown>('__stamps').keys()) {
    if (!key.startsWith('["node",[')) continue
    const target = parseStampKey(key)
    if (isInteriorStampTarget(target))
      targets.push([target[1].map(String), target[2]])
  }
  return targets
}

function parseStampKey(key: string): unknown {
  try {
    return JSON.parse(key)
  } catch {
    return undefined
  }
}

function isInteriorStampTarget(
  target: unknown,
): target is [unknown, unknown[], string] {
  return (
    Array.isArray(target) &&
    target.length === 3 &&
    Array.isArray(target[1]) &&
    target[1].length > 0 &&
    typeof target[2] === 'string'
  )
}

function resolveHostDefinition(
  doc: Y.Doc,
  interiorTypes: Map<string, Map<string, string | undefined>>,
  path: string[],
): unknown {
  let host: unknown = nodesMap(doc).get(path[0])?.get('type')
  for (const step of path.slice(1))
    host =
      typeof host === 'string' ? interiorTypes.get(host)?.get(step) : undefined
  return host
}

function hasOpaqueValues(node: Y.Map<unknown>): boolean {
  const values = node.get(OPAQUE_WIDGETS_KEY)
  return Array.isArray(values) && values.length > 0
}

/** Latest `["node", path, id]` stamp per interior, by resolved definition; a deletion's for a deleted interior. */
export function readInteriorNodeStamps(
  doc: Y.Doc,
): Map<string, Map<string, unknown>> {
  const result = new Map<string, Map<string, unknown>>()
  const targets = readNodeStampTargets(doc)
  if (targets.length === 0) return result
  const interiorTypes = readSubgraphInteriorTypes(doc)
  const stamps = doc.getMap<unknown>('__stamps')
  for (const [path, id] of targets) {
    const host = resolveHostDefinition(doc, interiorTypes, path)
    if (typeof host !== 'string') continue
    const byId = result.get(host) ?? new Map<string, unknown>()
    const stamp = stamps.get(JSON.stringify(['node', path, id]))
    if (!byId.has(id) || isLaterStamp(stamp, byId.get(id))) byId.set(id, stamp)
    result.set(host, byId)
  }
  return result
}

function isStampKey(value: unknown): value is StampKey {
  return (
    Array.isArray(value) &&
    value.length >= 3 &&
    Number.isSafeInteger(value[0]) &&
    value[0] >= 0 &&
    typeof value[1] === 'string' &&
    typeof value[2] === 'string'
  )
}

function isLaterStamp(candidate: unknown, current: unknown): boolean {
  if (!isStampKey(candidate)) return false
  if (!isStampKey(current)) return true
  try {
    return compareStampKeys(candidate, current) > 0
  } catch {
    return false
  }
}

/** Interior ids the document deleted and then added again. */
export function readReaddedInteriors(
  doc: Y.Doc,
  beforeRootRemoval?: (definitionId: string, key: string) => boolean,
): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>()
  someDefinition(doc, (definition) => {
    const id = plain(definition.get('id'))
    const nodes = definition.get('nodes')
    if (typeof id !== 'string' || !(nodes instanceof Y.Map)) return false
    const ids = new Set<string>()
    for (const [key, item] of nodes._map)
      if (!item.deleted && hasDeletedPredecessor(item)) {
        if (
          beforeRootRemoval?.(id, key) &&
          firstAddedAfterRootRemoval(doc, key, item)
        )
          continue
        ids.add(key)
      }
    result.set(id, ids)
    return false
  })
  return result
}

// Only one writer's clock can order these two insertions. A redo replaces
// the order stamp, so inspect the earliest retained version of this key.
function firstAddedAfterRootRemoval(
  doc: Y.Doc,
  key: string,
  item: Y.Item,
): boolean {
  if (!nodesMap(doc)._map.get(key)?.deleted) return false
  const removal = doc.getMap('__stamps')._map.get(JSON.stringify(['node', key]))
  if (!removal || removal.deleted) return false
  let first = item
  for (let left = item.left; left; left = left.left)
    if (left.parentSub === key) first = left
  return (
    first.id.client === removal.id.client && first.id.clock > removal.id.clock
  )
}

function hasDeletedPredecessor(item: Y.Item): boolean {
  for (let left = item.left; left; left = left.left)
    if (left.parentSub === item.parentSub && left.deleted) return true
  return false
}

/** Interiors of `definitionId` deleted and added again whose positional values the document cannot edit. */
export function readReaddedPositionalInteriors(
  doc: Y.Doc,
  definitionId: string,
): Set<string> {
  const ids = new Set<string>()
  const targets = readNodeStampTargets(doc)
  if (targets.length === 0) return ids
  const interiorTypes = readSubgraphInteriorTypes(doc)
  const types = interiorTypes.get(definitionId)
  const fixed = readAllInteriors(doc, hasOpaqueValues).get(definitionId)
  const readded = readReaddedInteriors(doc).get(definitionId)
  for (const [path, id] of targets) {
    const type = types?.get(id)
    const isPlainFixed =
      type !== undefined &&
      !interiorTypes.has(type) &&
      fixed?.get(id) === true &&
      readded?.has(id) === true
    if (
      isPlainFixed &&
      resolveHostDefinition(doc, interiorTypes, path) === definitionId
    )
      ids.add(id)
  }
  return ids
}

/** Every definition's interior nodes as serialized records, in mint order. */
export function readSubgraphInteriorNodes(
  doc: Y.Doc,
): Map<string, Map<string, Record<string, unknown> | null>> {
  return readAllInteriors(doc, readInteriorNode)
}

/** One interior link: endpoints and slots in the document's slot order. */
export interface InteriorLink {
  id: number
  origin: string
  originSlot: number
  target: string
  targetSlot: number
}

function isSlotIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isEndpointId(value: unknown): value is string | number {
  return typeof value === 'string' || typeof value === 'number'
}

export function readInteriorLink(
  key: string,
  source: unknown,
): InteriorLink | null {
  const link = objectFormLink(plain(source))
  if (typeof link !== 'object' || link === null) return null
  const rawId: unknown = Reflect.get(link, 'id')
  const id: unknown =
    typeof rawId === 'string' && /^\d+$/.test(rawId) ? Number(rawId) : rawId
  const origin: unknown = Reflect.get(link, 'origin_id')
  const target: unknown = Reflect.get(link, 'target_id')
  const originSlot: unknown = Reflect.get(link, 'origin_slot')
  const targetSlot: unknown = Reflect.get(link, 'target_slot')
  if (!isSlotIndex(id) || String(id) !== key) return null
  if (!isEndpointId(origin) || !isEndpointId(target)) return null
  if (!isSlotIndex(originSlot) || !isSlotIndex(targetSlot)) return null
  return {
    id,
    origin: String(origin),
    originSlot,
    target: String(target),
    targetSlot,
  }
}

function collectInteriorLinks(
  source: Y.Map<unknown>,
  into: Map<string, Map<string, InteriorLink>>,
): void {
  const id = plain(source.get('id'))
  const links = source.get('links')
  if (typeof id === 'string' && links instanceof Y.Map) {
    const interiors = new Map<string, InteriorLink>()
    links.forEach((value, key) => {
      const link = readInteriorLink(key, value)
      if (link) interiors.set(key, link)
    })
    into.set(id, interiors)
  }
  const nested = source.get('definitions')
  if (!(nested instanceof Y.Map)) return
  const subgraphs = nested.get('subgraphs')
  if (!(subgraphs instanceof Y.Map)) return
  subgraphs.forEach((value) => {
    if (value instanceof Y.Map) collectInteriorLinks(value, into)
  })
}

/** Every definition's interior links, keyed by the document link key. */
export function readSubgraphInteriorLinks(
  doc: Y.Doc,
): Map<string, Map<string, InteriorLink>> {
  const result = new Map<string, Map<string, InteriorLink>>()
  definitionsMap(doc)?.forEach((value) => {
    if (value instanceof Y.Map) collectInteriorLinks(value, result)
  })
  return result
}

export function readSubgraphInteriorTypes(
  doc: Y.Doc,
): Map<string, Map<string, string | undefined>> {
  return readAllInteriors(doc, (node) => {
    const type = plain(node.get('type'))
    return typeof type === 'string' ? type : undefined
  })
}

export function allSubgraphDefinitions(
  definitions: readonly ExportedSubgraph[],
): ExportedSubgraph[] {
  return [
    ...definitions,
    ...definitions.flatMap((definition) =>
      allSubgraphDefinitions(definition.definitions?.subgraphs ?? []),
    ),
  ]
}

/**
 * Whether the applier accepts an op on interior node `interiorNodeId` (and
 * links `interiorLinkIds`) routed through root host `hostId` into the
 * sole-instance definition `definitionId`.
 */
export function docRoutesInteriorThroughHost(
  doc: Y.Doc,
  hostId: string,
  definitionId: string,
  interiorNodeId: string,
  interiorLinkIds: readonly string[] = [],
): boolean {
  const nodes = nodesMap(doc)
  if (!isLegacyInstanceOf(nodes.get(hostId), definitionId)) return false
  const definition = definitionsMap(doc)?.get(definitionId)
  if (!(definition instanceof Y.Map)) return false
  const interiorTypes = readSubgraphInteriorTypes(doc)
  if (!isUniqueInteriorId(nodes, interiorTypes, definitionId, interiorNodeId))
    return false
  if (!areUniqueInteriorLinkIds(doc, definitionId, interiorLinkIds))
    return false
  return (
    definitionInstanceCount(nodes, interiorTypes, definitionId, definition) ===
    1
  )
}

/** An interior node addressed through a root host of its definition. */
export interface InteriorNodeRoute {
  hostId: string
  definitionId: string
  interiorNodeId: string
}

/** Whether the applier accepts a new interior node's `add_node` routed through `hostId`. */
export function docAddsInteriorThroughHost(
  doc: Y.Doc,
  { hostId, definitionId, interiorNodeId }: InteriorNodeRoute,
): boolean {
  if (!docAdmitsInteriorHost(doc, hostId, definitionId)) return false
  if (nodesMap(doc).has(interiorNodeId)) return false
  for (const types of readSubgraphInteriorTypes(doc).values())
    if (types.has(interiorNodeId)) return false
  return true
}

/** Whether `hostId` is the document's sole, legacy-incarnation instance of `definitionId`. */
export function docAdmitsInteriorHost(
  doc: Y.Doc,
  hostId: string,
  definitionId: string,
): boolean {
  const nodes = nodesMap(doc)
  if (!isLegacyInstanceOf(nodes.get(hostId), definitionId)) return false
  const definition = definitionsMap(doc)?.get(definitionId)
  if (!(definition instanceof Y.Map)) return false
  const interiorTypes = readSubgraphInteriorTypes(doc)
  if (!interiorTypes.has(definitionId)) return false
  return (
    definitionInstanceCount(nodes, interiorTypes, definitionId, definition) ===
    1
  )
}

export function docHoldsInteriorNode(
  doc: Y.Doc,
  definitionId: string,
  interiorNodeId: string,
): boolean {
  return (
    readSubgraphInteriorTypes(doc).get(definitionId)?.has(interiorNodeId) ??
    false
  )
}

/** The document's input slot names for an interior node, or null when it holds no such node. */
export function readInteriorInputNames(
  doc: Y.Doc,
  definitionId: string,
  interiorNodeId: string,
): readonly (string | undefined)[] | null {
  return (
    readAllInteriors(doc, (node) => readSlotNames(node, 'inputs'))
      .get(definitionId)
      ?.get(interiorNodeId) ?? null
  )
}

/** Whether the document feeds an interior node's input slot from the definition's input node. */
export function docFeedsInteriorInputFromIo(
  doc: Y.Doc,
  definitionId: string,
  interiorNodeId: string,
  targetSlot: number,
): boolean {
  const links = readSubgraphInteriorLinks(doc).get(definitionId)
  if (!links) return false
  return [...links.values()].some(
    (link) =>
      link.target === interiorNodeId &&
      link.targetSlot === targetSlot &&
      link.origin === String(SUBGRAPH_INPUT_ID),
  )
}

/** Interior slot names, in the document's slot order. */
export interface InteriorSlotNames {
  inputs: readonly (string | undefined)[] | null
  outputs: readonly (string | undefined)[] | null
}

/** Every definition's interior slot names, read in one pass. */
export function readSubgraphInteriorSlotNames(
  doc: Y.Doc,
): Map<string, Map<string, InteriorSlotNames>> {
  return readAllInteriors(doc, (node) => ({
    inputs: readSlotNames(node, 'inputs'),
    outputs: readSlotNames(node, 'outputs'),
  }))
}

function readSlotNames(
  node: Y.Map<unknown>,
  kind: 'inputs' | 'outputs',
): (string | undefined)[] | null {
  const slots = plain(node.get(kind))
  if (!Array.isArray(slots)) return null
  return slots.map((slot: unknown) => {
    const name =
      typeof slot === 'object' && slot !== null && 'name' in slot
        ? slot.name
        : undefined
    return typeof name === 'string' ? name : undefined
  })
}

function isLegacyInstanceOf(host: unknown, definitionId: string): boolean {
  if (!(host instanceof Y.Map)) return false
  if (plain(host.get('type')) !== definitionId) return false
  const incarnation = plain(host.get(NODE_INCARNATION_KEY))
  return (
    typeof incarnation !== 'string' ||
    incarnation.length === 0 ||
    incarnation === LEGACY_NODE_INCARNATION
  )
}

function collectDefinitionLinkIds(
  source: Y.Map<unknown>,
  into: Map<string, Set<string>>,
): void {
  const id = plain(source.get('id'))
  const links = source.get('links')
  if (typeof id === 'string')
    into.set(id, new Set(links instanceof Y.Map ? links.keys() : []))
  const nested = source.get('definitions')
  const subgraphs = nested instanceof Y.Map ? nested.get('subgraphs') : null
  if (subgraphs instanceof Y.Map)
    subgraphs.forEach((value) => {
      if (value instanceof Y.Map) collectDefinitionLinkIds(value, into)
    })
}

function areUniqueInteriorLinkIds(
  doc: Y.Doc,
  definitionId: string,
  linkIds: readonly string[],
): boolean {
  if (linkIds.length === 0) return true
  const byDefinition = new Map<string, Set<string>>()
  definitionsMap(doc)?.forEach((value) => {
    if (value instanceof Y.Map) collectDefinitionLinkIds(value, byDefinition)
  })
  const rootLinks = linksMap(doc)
  return linkIds.every(
    (linkId) =>
      !rootLinks.has(linkId) &&
      [...byDefinition].every(
        ([otherId, ids]) => otherId === definitionId || !ids.has(linkId),
      ),
  )
}

function isUniqueInteriorId(
  nodes: ReturnType<typeof nodesMap>,
  interiorTypes: ReadonlyMap<string, ReadonlyMap<string, unknown>>,
  definitionId: string,
  interiorNodeId: string,
): boolean {
  if (!interiorTypes.get(definitionId)?.has(interiorNodeId)) return false
  if (nodes.has(interiorNodeId)) return false
  for (const [otherId, types] of interiorTypes)
    if (otherId !== definitionId && types.has(interiorNodeId)) return false
  return true
}

function definitionInstanceCount(
  nodes: ReturnType<typeof nodesMap>,
  interiorTypes: ReadonlyMap<string, ReadonlyMap<string, unknown>>,
  definitionId: string,
  definition: Y.Map<unknown>,
): number {
  const name = plain(definition.get('name'))
  const aliases = new Set<unknown>([definitionId])
  if (typeof name === 'string' && name.length > 0) aliases.add(name)
  let instances = 0
  nodes.forEach((node: unknown) => {
    if (!(node instanceof Y.Map)) instances = Number.POSITIVE_INFINITY
    else if (aliases.has(plain(node.get('type')))) instances++
  })
  for (const types of interiorTypes.values())
    for (const type of types.values()) if (aliases.has(type)) instances++
  return instances
}

export function readSubgraphDefinitionIds(doc: Y.Doc): string[] {
  const ids: string[] = []
  const root = definitionsMap(doc)
  if (!root) return ids
  root.forEach((value) => {
    if (!(value instanceof Y.Map)) return
    for (const definition of walkDefinitions(value)) {
      const id = plain(readField(definition, 'id'))
      if (typeof id === 'string') ids.push(id)
    }
  })
  return ids
}

interface MalformedSubgraphDefinition {
  id: unknown
  issues: string
}

/**
 * The document's top-level subgraph definitions in the `ExportedSubgraph`
 * shape `LGraph.createSubgraphs()` consumes, interior nodes and links in mint
 * order, tuple-form links as objects. A definition failing
 * `zSparseSubgraphDefinition` is returned as malformed instead. Excluded IDs
 * are skipped before their bodies are copied.
 */
export function readSubgraphDefinitions(
  doc: Y.Doc,
  excludedDefinitionIds: ReadonlySet<string> = new Set(),
): {
  definitions: ExportedSubgraph[]
  malformed: MalformedSubgraphDefinition[]
} {
  const definitions: ExportedSubgraph[] = []
  const malformed: MalformedSubgraphDefinition[] = []
  definitionsMap(doc)?.forEach((value) => {
    if (!(value instanceof Y.Map)) return
    if (isExcludedDefinition(value, excludedDefinitionIds)) return
    const definition = projectSubgraphDefinition(value, excludedDefinitionIds)
    const parsed = zSparseSubgraphDefinition.safeParse(definition)
    if (parsed.success) {
      definitions.push(definition)
      return
    }
    malformed.push({
      id: definition.id,
      issues: parsed.error.issues
        .map((issue) => `${issue.path.join('.')} ${issue.message}`)
        .join('; '),
    })
  })
  return { definitions, malformed }
}

/**
 * What the document knows about a node's promoted widget layout.
 *
 * `valueCount` sizes the positional array a promoted write indexes.
 * `promotedNames` reconstructs that array's exact name order from the
 * definition plus the instance's input mirror: a definition input is promoted
 * when the mirror either omits it or carries its widget marker. Neither source
 * is sufficient alone because the mirror can omit promoted values the array
 * still carries, and a host-owned combo's option widgets are in the mirror
 * only. An unreadable array or name sequence is represented by null
 * so the minter can fail closed.
 *
 * `promotedNames` separates ABSENT from UNREADABLE, because they license
 * opposite answers on a first write: `undefined` is a document carrying no
 * definition for the node, which contradicts no ordering and lets the live
 * order build the array, while `null` is a definition whose inputs cannot be
 * read, which must fail closed.
 */
export interface DocPromotedWidgets {
  valueCount: number | null
  declaredNames: readonly string[]
  promotedNames: readonly string[] | null | undefined
  /** Declared inputs with no remaining boundary links. */
  unbackedNames?: readonly string[]
}

/** Null when the document holds no such node. */
export function readDocPromotedWidgets(
  doc: Y.Doc,
  nodeId: string,
): DocPromotedWidgets | null {
  const node = nodesMap(doc).get(nodeId)
  if (!(node instanceof Y.Map)) return null
  const stored = node.get(OPAQUE_WIDGETS_KEY)
  return {
    valueCount:
      stored === undefined
        ? 0
        : stored instanceof Y.Array || Array.isArray(stored)
          ? stored.length
          : null,
    declaredNames: declaredInputNames(doc, String(node.get('type') ?? '')),
    promotedNames: promotedInputNames(
      doc,
      node,
      String(node.get('type') ?? ''),
    ),
    unbackedNames: unbackedInputNames(doc, String(node.get('type') ?? '')),
  }
}

/**
 * The promoted input names the document gives a subgraph host that sits inside
 * definition `definitionId` under document id `interiorNodeId`, with that
 * node's document type. Null when the document holds no such interior node.
 */
export function readDocInteriorHostPromotedNames(
  doc: Y.Doc,
  definitionId: string,
  interiorNodeId: string,
): { type: string; promotedNames: string[] | null | undefined } | null {
  const root = definitionsMap(doc)
  const definition = root ? findDefinition(root, definitionId) : undefined
  const nodes = definition?.get('nodes')
  const node = nodes instanceof Y.Map ? nodes.get(interiorNodeId) : undefined
  if (!(node instanceof Y.Map)) return null
  const type = String(node.get('type') ?? '')
  return { type, promotedNames: promotedInputNames(doc, node, type) }
}

function findDefinition(
  container: Y.Map<unknown>,
  definitionId: string,
): Y.Map<unknown> | undefined {
  const direct = container.get(definitionId)
  if (direct instanceof Y.Map && plain(direct.get('id')) === definitionId)
    return direct
  for (const value of container.values()) {
    if (!(value instanceof Y.Map)) continue
    if (plain(value.get('id')) === definitionId) return value
    const nested = value.get('definitions')
    const subgraphs = nested instanceof Y.Map ? nested.get('subgraphs') : null
    if (!(subgraphs instanceof Y.Map)) continue
    const found = findDefinition(subgraphs, definitionId)
    if (found) return found
  }
  return undefined
}

function namedInputs(source: unknown): Array<[string, unknown]> | null {
  const inputs =
    source instanceof Y.Array
      ? source.toArray()
      : Array.isArray(source)
        ? source
        : null
  if (inputs === null) return null
  const named: Array<[string, unknown]> = []
  for (const input of inputs) {
    const name = readField(input, 'name')
    if (typeof name !== 'string') return null
    named.push([name, input])
  }
  return named
}

function promotedInputNames(
  doc: Y.Doc,
  node: Y.Map<unknown>,
  definitionId: string,
): string[] | null | undefined {
  const definition = definitionsMap(doc)?.get(definitionId)
  if (!(definition instanceof Y.Map)) return undefined
  const declared = namedInputs(definition.get('inputs'))
  const instance = namedInputs(node.get('inputs'))
  if (declared === null || instance === null) return null
  const instanceByName = new Map(instance)
  const declaredNames = new Set(declared.map(([name]) => name))
  const nearestDeclaredParent = (child: string): string | undefined =>
    [...declaredNames]
      .filter((name) => child.startsWith(`${name}.`))
      .sort((a, b) => b.length - a.length)[0]
  const ownedOptionWidgets = (name: string): string[] =>
    instance.flatMap(([child, input]) =>
      nearestDeclaredParent(child) === name &&
      !declaredNames.has(child) &&
      readField(input, 'widget') !== undefined
        ? [child]
        : [],
    )
  return declared.flatMap(([name]) => {
    const input = instanceByName.get(name)
    if (input === undefined) return [name]
    if (readField(input, 'widget') === undefined) return []
    return [name, ...ownedOptionWidgets(name)]
  })
}

/** Return only uniquely declared inputs with explicitly empty boundary links. */
export function uniqueUnbackedNames(
  inputs: readonly { name: string; linkIds: unknown }[],
): Set<string> {
  const seen = new Set<string>()
  const eligible = new Set<string>()
  for (const { name, linkIds } of inputs) {
    if (seen.has(name)) eligible.delete(name)
    else if (Array.isArray(linkIds) && linkIds.length === 0) eligible.add(name)
    seen.add(name)
  }
  return eligible
}

export function unbackedInputNames(doc: Y.Doc, definitionId: string): string[] {
  const definition = definitionsMap(doc)?.get(definitionId)
  if (!(definition instanceof Y.Map)) return []
  const inputs = namedInputs(definition.get('inputs')) ?? []
  return [
    ...uniqueUnbackedNames(
      inputs.map(([name, input]) => ({
        name,
        linkIds: plain(readField(input, 'linkIds')),
      })),
    ),
  ]
}

/** Map live slots to document indexes, skipping only verified stale slots. */
export function docIndexesPastUnbacked(
  docNames: readonly string[] | null | undefined,
  valueCount: number | null,
  liveNames: readonly string[],
  unbackedOnBothSides: (name: string) => boolean,
): number[] | null {
  if (!docNames || valueCount !== docNames.length) return null
  if (docNames.length <= liveNames.length) return null
  if (new Set(docNames).size !== docNames.length) return null
  const live = new Set(liveNames)
  if (live.size !== liveNames.length) return null
  const indexes: number[] = []
  for (const [index, name] of docNames.entries()) {
    if (live.has(name)) indexes.push(index)
    else if (!unbackedOnBothSides(name)) return null
  }
  if (indexes.length !== liveNames.length) return null
  return indexes.every((docIndex, i) => docNames[docIndex] === liveNames[i])
    ? indexes
    : null
}

/** Input names the document's own copy of a subgraph definition declares. */
export function declaredInputNames(doc: Y.Doc, definitionId: string): string[] {
  const definition = definitionsMap(doc)?.get(definitionId)
  if (!(definition instanceof Y.Map)) return []
  return namedInputs(definition.get('inputs'))?.map(([name]) => name) ?? []
}

/**
 * Visits every subgraph definition in the document, nested ones included,
 * parents before children, until `visit` returns true.
 */
function someDefinition(
  doc: Y.Doc,
  visit: (definition: Y.Map<unknown>) => boolean,
): boolean {
  const walk = (definitions: Y.Map<unknown> | null): boolean => {
    for (const value of definitions?.values() ?? [])
      if (
        value instanceof Y.Map &&
        (visit(value) || walk(nestedSubgraphs(value)))
      )
        return true
    return false
  }
  return walk(definitionsMap(doc))
}

/** The document's copy of definition `definitionId`, at any nesting depth. */
function findDefinitionInDoc(
  doc: Y.Doc,
  definitionId: string,
): Y.Map<unknown> | undefined {
  let found: Y.Map<unknown> | undefined
  someDefinition(doc, (definition) => {
    if (plain(definition.get('id')) !== definitionId) return false
    found = definition
    return true
  })
  return found
}

function nestedSubgraphs(definition: Y.Map<unknown>): Y.Map<unknown> | null {
  const nested = definition.get('definitions')
  if (!(nested instanceof Y.Map)) return null
  const subgraphs = nested.get('subgraphs')
  return subgraphs instanceof Y.Map ? subgraphs : null
}

/**
 * Input or output names a subgraph definition declares in the document,
 * nested definitions included, in document order.
 */
export function definitionIoNames(
  doc: Y.Doc,
  definitionId: string,
  kind: 'inputs' | 'outputs',
): string[] {
  const definition =
    definitionsMap(doc)?.get(definitionId) ??
    findDefinitionInDoc(doc, definitionId)
  if (!(definition instanceof Y.Map)) return []
  return namedInputs(definition.get(kind))?.map(([name]) => name) ?? []
}

/**
 * Keys `map` held and the document then deleted. Yjs keeps the deleted item
 * of a map key, so this is the document's own record of a removal, not an
 * inference from a key being missing. A compacted document starts a new
 * lineage without these records. Deletions in `ownDeletions` (this tab's own
 * echoed ops) are left out: the canvas holding one again is a local restore,
 * such as an undo, not a canvas that predates the deletion.
 */
export function removedKeys(
  map: unknown,
  ownDeletions?: DeleteSet,
): Set<string> {
  const removed = new Set<string>()
  if (!(map instanceof Y.Map)) return removed
  for (const [key, item] of map._map)
    if (
      item.deleted &&
      !map.has(key) &&
      !(ownDeletions && Y.isDeleted(ownDeletions, item.id))
    )
      removed.add(key)
  return removed
}

/** Interior node and link keys a definition held and then deleted. */
export interface RemovedInteriors {
  nodes: ReadonlySet<string>
  links: ReadonlySet<string>
}

/**
 * Every definition's removed interior node and link keys, nested included,
 * leaving out `ownDeletions` as {@link removedKeys} does.
 */
export function readRemovedSubgraphInteriors(
  doc: Y.Doc,
  ownDeletions?: DeleteSet,
): Map<string, RemovedInteriors> {
  const result = new Map<string, RemovedInteriors>()
  someDefinition(doc, (definition) => {
    const id = plain(definition.get('id'))
    if (typeof id === 'string')
      result.set(id, {
        nodes: removedKeys(definition.get('nodes'), ownDeletions),
        links: removedKeys(definition.get('links'), ownDeletions),
      })
    return false
  })
  return result
}

/** A Yjs item id, the identity of one map entry within one document history. */
export interface DocItemId {
  client: number
  clock: number
}

/**
 * The item id of the latest entry under each key of every definition's
 * interior links, deleted entries included, nested definitions included. An
 * item id only means something within the document history that minted it,
 * so a pairing recorded against one is never matched in another workflow or
 * another lineage of the same workflow.
 */
export function readSubgraphInteriorLinkItems(
  doc: Y.Doc,
): Map<string, Map<string, DocItemId>> {
  const result = new Map<string, Map<string, DocItemId>>()
  someDefinition(doc, (definition) => {
    const id = plain(definition.get('id'))
    const links = definition.get('links')
    if (typeof id !== 'string' || !(links instanceof Y.Map)) return false
    const items = new Map<string, DocItemId>()
    for (const [key, item] of links._map)
      items.set(key, { client: item.id.client, clock: item.id.clock })
    result.set(id, items)
    return false
  })
  return result
}

interface BoundaryDeclaration {
  id?: string
  name?: string
  type?: unknown
}

/** Boundary input declarations by definition ID; `null` when copies disagree. */
export type BoundaryDeclarations = ReadonlyMap<
  string,
  readonly BoundaryDeclaration[] | null
>

function boundaryDeclaration(input: unknown): BoundaryDeclaration {
  const id = plain(readField(input, 'id'))
  const name = plain(readField(input, 'name'))
  return {
    id: typeof id === 'string' && id.length > 0 ? id : undefined,
    name: typeof name === 'string' ? name : undefined,
    type: plain(readField(input, 'type')),
  }
}

/**
 * Reads every definition's boundary declarations once per frame. A nested
 * definition carried twice resolves only when both copies agree.
 */
export function readBoundaryDeclarations(doc: Y.Doc): BoundaryDeclarations {
  const index = new Map<string, BoundaryDeclaration[] | null>()
  const root = definitionsMap(doc)
  if (!root) return index
  root.forEach((value) => {
    if (!(value instanceof Y.Map)) return
    for (const definition of walkDefinitions(value)) {
      const id = plain(readField(definition, 'id'))
      if (typeof id !== 'string') continue
      const inputs = readList(plain(readField(definition, 'inputs'))).map(
        boundaryDeclaration,
      )
      if (!index.has(id)) index.set(id, inputs)
      else {
        const prior = index.get(id)
        if (prior && !isEqual(prior, inputs)) index.set(id, null)
      }
    }
  })
  return index
}

interface BoundarySlot {
  id: string | undefined
  name: string
  type: unknown
}

function declaredIds(inputs: readonly BoundaryDeclaration[]): Set<string> {
  return new Set(inputs.flatMap(({ id }) => (id === undefined ? [] : [id])))
}

function uniqueReplacement<T extends BoundarySlot>({
  inputs,
  slots,
  declaration: { name, type },
}: {
  inputs: readonly BoundaryDeclaration[]
  slots: readonly T[]
  declaration: BoundaryDeclaration
}): T | undefined {
  if (inputs.filter((input) => input.name === name).length !== 1) return
  const owned = declaredIds(inputs)
  const matches = slots.filter(
    (slot) =>
      slot.name === name && (slot.id === undefined || !owned.has(slot.id)),
  )
  return matches.length === 1 && fitsType(matches[0], type)
    ? matches[0]
    : undefined
}

function fitsType(slot: BoundarySlot, type: unknown): boolean {
  return type === undefined || slot.type === type
}

export function resolveBoundaryInput<T extends BoundarySlot>({
  declarations,
  definitionId,
  index,
  slots = [],
}: {
  declarations: BoundaryDeclarations
  definitionId: string
  index: number
  slots?: readonly T[]
}): T | undefined {
  const inputs = declarations.get(definitionId)
  const declaration = inputs?.[index]
  if (!inputs || declaration?.name === undefined) return
  const { id, type } = declaration
  if (type !== undefined && typeof type !== 'string') return
  if (id === undefined) return uniqueReplacement({ inputs, slots, declaration })
  if (inputs.filter((input) => input.id === id).length !== 1) return
  const matches = slots.filter((slot) => slot.id === id)
  if (!matches.length) return uniqueReplacement({ inputs, slots, declaration })
  return matches.length === 1 && fitsType(matches[0], type)
    ? matches[0]
    : undefined
}
