import {
  compareStampKeys,
  LEGACY_NODE_INCARNATION,
  NODE_INCARNATION_KEY,
  OPAQUE_WIDGETS_KEY,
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

/** A `["node", path, id]` stamp, its `__stamps` key and the item that wrote it. */
export interface InteriorNodeStamp {
  stamp: unknown
  key: string
  by?: Y.ID
}

/**
 * Interior node stamps by resolved definition, and the stamps whose path no
 * longer names that definition's current instance, by interior id.
 */
export interface InteriorNodeStampEntries {
  byDefinition: Map<string, Map<string, InteriorNodeStamp>>
  unattributed: Map<string, InteriorNodeStamp>
}

/** Latest `["node", path, id]` stamp per interior, by resolved definition; a deletion's for a deleted interior. */
export function readInteriorNodeStamps(
  doc: Y.Doc,
): Map<string, Map<string, unknown>> {
  const result = new Map<string, Map<string, unknown>>()
  for (const [host, byId] of readInteriorNodeStampEntries(doc).byDefinition)
    result.set(
      host,
      new Map([...byId].map(([id, entry]) => [id, entry.stamp] as const)),
    )
  return result
}

/**
 * {@link readInteriorNodeStamps} with each stamp's key and writing item. A
 * stamp is attributed to the definition its path resolves to only when the
 * root instance still exists and was not added after the stamp was written.
 * Otherwise it went through an instance that is gone or was replaced, and it
 * is kept apart in `unattributed`.
 */
export function readInteriorNodeStampEntries(
  doc: Y.Doc,
): InteriorNodeStampEntries {
  const byDefinition = new Map<string, Map<string, InteriorNodeStamp>>()
  const unattributed = new Map<string, InteriorNodeStamp>()
  const targets = readNodeStampTargets(doc)
  if (targets.length === 0) return { byDefinition, unattributed }
  const interiorTypes = readSubgraphInteriorTypes(doc)
  const stamps = doc.getMap<unknown>('__stamps')
  const keys = new Map<string, Map<string, string[]>>()
  for (const [path, id] of targets) {
    const key = JSON.stringify(['node', path, id])
    const entry: InteriorNodeStamp = {
      stamp: stamps.get(key),
      key,
      by: stamps._map.get(key)?.id,
    }
    const host = resolveHostDefinition(doc, interiorTypes, path)
    const rootAdded = stamps.get(JSON.stringify(['node', path[0]]))
    if (typeof host !== 'string' || predatesRoot(entry.stamp, rootAdded)) {
      unattributed.set(id, laterStampEntry(unattributed.get(id), entry))
      continue
    }
    const byId = byDefinition.get(host) ?? new Map<string, InteriorNodeStamp>()
    byId.set(id, laterStampEntry(byId.get(id), entry))
    byDefinition.set(host, byId)
    const keysById = keys.get(host) ?? new Map<string, string[]>()
    keysById.set(id, [...(keysById.get(id) ?? []), key])
    keys.set(host, keysById)
  }
  const history = new DocHistory(doc)
  for (const [host, byId] of byDefinition) {
    const nodes = findDefinitionInDoc(doc, host)?.get('nodes')
    for (const [id, entry] of byId) {
      const by = history.presenceEndingWrite(
        nodes,
        id,
        keys.get(host)?.get(id) ?? [],
        entry.by,
      )
      if (by) byId.set(id, { ...entry, by })
    }
  }
  return { byDefinition, unattributed }
}

/** The `__applied` record `applyOps` writes last in each op's transaction. */
const APPLIED_ROOT = '__applied'

/**
 * Where each applied op ends in the document history, per Yjs client.
 * `applyOps` applies each op in its own transaction and records its `op_id`
 * in `__applied` as that transaction's last write, so two writes of one client
 * belong to the same op when no record lies between them.
 */
export class DocHistory {
  private readonly ends = new Map<number, number[]>()

  constructor(private readonly doc: Y.Doc) {
    for (const item of doc.getMap<unknown>(APPLIED_ROOT)._map.values()) {
      const list = this.ends.get(item.id.client) ?? []
      list.push(item.id.clock)
      this.ends.set(item.id.client, list)
    }
    for (const list of this.ends.values()) list.sort((a, b) => a - b)
  }

  /** The op that wrote `client`'s `clock`, or undefined outside any op. */
  private opOf(client: number, clock: number): number | undefined {
    const ends = this.ends.get(client)
    if (!ends) return undefined
    let [low, high] = [0, ends.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (ends[middle] < clock) low = middle + 1
      else high = middle
    }
    return low < ends.length ? low : undefined
  }

  /** Every clock one entry of `map` at `key` was written at, newest first. */
  private *writes(
    map: Y.Map<unknown>,
    key: string,
  ): Generator<{ client: number; clock: number }> {
    for (
      let item: Y.Item | null | undefined = map._map.get(key);
      item;
      item = item.left
    ) {
      if (item.parentSub !== key) continue
      for (let offset = item.length - 1; offset >= 0; offset -= 1)
        yield { client: item.id.client, clock: item.id.clock + offset }
    }
  }

  /** Whether `client` wrote the document's mint before its first op. */
  private mintedBefore(client: number, firstEnd: number): boolean {
    const meta = this.doc.getMap<unknown>('meta')
    for (const write of this.writes(meta, 'schema_version'))
      if (write.client === client && write.clock < firstEnd) return true
    return false
  }

  /**
   * Where node `id`'s current entry in `nodes` began to be present: the entry
   * an add wrote after the latest deletion, earlier than any add that only
   * replaced it. An add over a node that is still there writes a new entry and
   * leaves no other trace, so the newest entry alone can name a replacement.
   * A deletion between two entries is a write to one of the deletion stamps
   * `keys` by an op other than the two adds.
   *
   * Undefined when the history cannot tell: an entry or a stamp write from
   * another client, a write outside any op, or an older entry that may be the
   * mint's on a client whose first op also wrote a deletion stamp.
   */
  presenceStart(
    nodes: unknown,
    id: string,
    keys: readonly string[],
  ): InteriorPresence | undefined {
    if (!(nodes instanceof Y.Map)) return undefined
    const current = nodes._map.get(id)
    if (!current || current.deleted) return undefined
    const client = current.id.client
    const deletions = this.stampWrites(client, keys)
    if (!deletions) return undefined
    let newer = current
    for (let older = newer.left; older; older = older.left) {
      if (older.parentSub !== id) continue
      const deleted = this.deletedBetween(client, older, newer, deletions)
      if (deleted === undefined) return undefined
      if (deleted)
        return {
          by: newer.id,
          afterDeletion: true,
          replaced: newer !== current,
        }
      newer = older
    }
    return { by: newer.id, afterDeletion: false, replaced: newer !== current }
  }

  /**
   * Whether an op other than the two adds wrote one of `deletions` between
   * `older` and `newer`, two entries of one node. Undefined when the history
   * cannot tell: an entry from another client, a write outside any op, or an
   * `older` that may be the mint's on a client whose first op also wrote a
   * deletion stamp.
   */
  private deletedBetween(
    client: number,
    older: Y.Item,
    newer: Y.Item,
    deletions: readonly { clock: number; op: number }[],
  ): boolean | undefined {
    if (older.id.client !== client) return undefined
    const olderEnd = older.id.clock + older.length - 1
    const newerStart = newer.id.clock
    const olderOp = this.opOf(client, olderEnd)
    const newerOp = this.opOf(client, newerStart)
    if (olderOp === undefined || newerOp === undefined) return undefined
    const between = deletions.filter(
      (write) =>
        write.clock > olderEnd &&
        write.clock < newerStart &&
        write.op !== newerOp,
    )
    if (
      olderOp === 0 &&
      between.some((write) => write.op === 0) &&
      this.mintedBefore(client, this.ends.get(client)![0])
    )
      return undefined
    return between.some((write) => write.op !== olderOp)
  }

  /** Every write of `client` to `keys` with its op, or undefined if another client or no op wrote one. */
  private stampWrites(
    client: number,
    keys: readonly string[],
  ): { clock: number; op: number }[] | undefined {
    if (!this.ends.has(client)) return undefined
    const stamps = this.doc.getMap<unknown>('__stamps')
    const result: { clock: number; op: number }[] = []
    for (const key of keys)
      for (const write of this.writes(stamps, key)) {
        const op =
          write.client === client ? this.opOf(client, write.clock) : undefined
        if (op === undefined) return undefined
        result.push({ clock: write.clock, op })
      }
    return result
  }

  /**
   * The write that recorded the deletion ending node `id`'s latest presence in
   * `nodes`, among the writes of `last`'s client to the deletion stamps
   * `keys`: the earliest one after that client's latest entry for `id`, made
   * by an op other than the one that wrote that entry. Deleting a node that is
   * already gone rewrites its stamp and removes nothing, so the stamp's last
   * writer can be a write the batch made after the deletion that counts.
   *
   * Undefined when the history cannot tell, which leaves the caller on the
   * last writer: when that entry is another client's, or when it precedes the
   * client's first op on a client that minted the document, since an entry the
   * mint wrote and one the first op added look the same.
   */
  presenceEndingWrite(
    nodes: unknown,
    id: string,
    keys: readonly string[],
    last: Y.ID | undefined,
  ): Y.ID | undefined {
    const added = this.latestEntryEnd(nodes, id, last)
    if (!added) return undefined
    return this.pickEnding(added, this.deletionWritesAfter(added, keys))
  }

  /** The last clock of node `id`'s deleted entry, when `last`'s client wrote it. */
  private latestEntryEnd(
    nodes: unknown,
    id: string,
    last: Y.ID | undefined,
  ): Y.ID | undefined {
    if (!last || !(nodes instanceof Y.Map)) return undefined
    const entry = nodes._map.get(id)
    if (!entry?.deleted || entry.id.client !== last.client) return undefined
    if (!this.ends.has(last.client)) return undefined
    return Y.createID(last.client, entry.id.clock + entry.length - 1)
  }

  /** The earliest write per op of `added`'s client to `keys` after `added`. */
  private deletionWritesAfter(
    added: Y.ID,
    keys: readonly string[],
  ): Map<number, number> {
    const stamps = this.doc.getMap<unknown>('__stamps')
    const later = new Map<number, number>()
    for (const key of keys)
      for (const { client, clock } of this.writes(stamps, key)) {
        const op =
          client === added.client && clock > added.clock
            ? this.opOf(client, clock)
            : undefined
        if (op !== undefined)
          later.set(op, Math.min(later.get(op) ?? clock, clock))
      }
    return later
  }

  /** The deletion among `later` that ended the entry written at `added`. */
  private pickEnding(
    added: Y.ID,
    later: Map<number, number>,
  ): Y.ID | undefined {
    const addedBy = this.opOf(added.client, added.clock)
    if (this.mintOrFirstOp(added.client, addedBy, later)) {
      const first = later.get(0)
      return later.size === 1 && first !== undefined
        ? Y.createID(added.client, first)
        : undefined
    }
    later.delete(addedBy ?? -1)
    if (later.size === 0) return undefined
    return Y.createID(added.client, Math.min(...later.values()))
  }

  /**
   * Whether the entry may be the mint's or the first op's: the first op
   * wrote it or deleted it, on a client that minted the document before it.
   */
  private mintOrFirstOp(
    client: number,
    addedBy: number | undefined,
    later: Map<number, number>,
  ): boolean {
    const firstEnd = this.ends.get(client)?.[0]
    return (
      addedBy === 0 &&
      later.has(0) &&
      firstEnd !== undefined &&
      this.mintedBefore(client, firstEnd)
    )
  }
}

/** Whether `stamp` was written before the root instance's current addition. */
function predatesRoot(stamp: unknown, rootAdded: unknown): boolean {
  return isStampKey(stamp) && isStampKey(rootAdded) && stamp[0] < rootAdded[0]
}

/** A stamp the applier can order: a non-negative safe integer counter. */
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

/**
 * The later of two stamp entries, a well-formed stamp over a malformed one.
 * Entries the stamps cannot order are decided by their serialized stamp and
 * then their key, so every client picks the same one in any visit order.
 */
export function laterStampEntry(
  a: InteriorNodeStamp | undefined,
  b: InteriorNodeStamp,
): InteriorNodeStamp {
  if (!a) return b
  const [aValid, bValid] = [isStampKey(a.stamp), isStampKey(b.stamp)]
  if (aValid !== bValid) return aValid ? a : b
  const order =
    (aValid && bValid
      ? compareStampKeys(a.stamp as StampKey, b.stamp as StampKey)
      : codeUnitCompare(canonical(a.stamp), canonical(b.stamp))) ||
    codeUnitCompare(a.key, b.key)
  return order >= 0 ? a : b
}

function canonical(value: unknown): string {
  try {
    return JSON.stringify([value])
  } catch {
    return ''
  }
}

function codeUnitCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** Where an interior's current presence began, from {@link DocHistory.presenceStart}. */
export interface InteriorPresence {
  /** The entry the presence began with. */
  by: Y.ID
  /** Whether a deletion of the interior came before it. */
  afterDeletion: boolean
  /** Whether a later add replaced that entry while the interior was present. */
  replaced: boolean
}

/**
 * {@link DocHistory.presenceStart} for each current interior of
 * `definitionId`, where the history can tell. The deletion stamps read are
 * those whose path names that definition now, or names an instance that is
 * gone; a path through another definition cannot delete this one's interior.
 */
export function readInteriorPresenceStarts(
  doc: Y.Doc,
  definitionId: string,
): Map<string, InteriorPresence> {
  const result = new Map<string, InteriorPresence>()
  const nodes = findDefinitionInDoc(doc, definitionId)?.get('nodes')
  if (!(nodes instanceof Y.Map)) return result
  const interiorTypes = readSubgraphInteriorTypes(doc)
  const keys = new Map<string, string[]>()
  for (const [path, id] of readNodeStampTargets(doc)) {
    const host = resolveHostDefinition(doc, interiorTypes, path)
    if (typeof host === 'string' && host !== definitionId) continue
    keys.set(id, [...(keys.get(id) ?? []), JSON.stringify(['node', path, id])])
  }
  const history = new DocHistory(doc)
  for (const id of nodes.keys()) {
    const start = history.presenceStart(nodes, id, keys.get(id) ?? [])
    if (start) result.set(id, start)
  }
  return result
}

/** Interior ids the document deleted and then added again. */
export function readReaddedInteriors(doc: Y.Doc): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>()
  someDefinition(doc, (definition) => {
    const id = plain(definition.get('id'))
    const nodes = definition.get('nodes')
    if (typeof id !== 'string' || !(nodes instanceof Y.Map)) return false
    const ids = new Set<string>()
    for (const [key, item] of nodes._map)
      if (!item.deleted && hasDeletedPredecessor(item)) ids.add(key)
    result.set(id, ids)
    return false
  })
  return result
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
