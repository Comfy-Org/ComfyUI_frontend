import {
  LEGACY_NODE_INCARNATION,
  NODE_INCARNATION_KEY,
  OPAQUE_WIDGETS_KEY,
  linksMap,
  nodesMap
} from '@comfyorg/comfy-multi-player'
import * as Y from 'yjs'

import type { ExportedSubgraph } from '@comfyorg/graph-model/serialisation'
import { zSparseSubgraphDefinition } from '@comfyorg/graph-model/workflowSchema'

import { omitDocumentBookkeeping } from './omitDocumentBookkeeping'

const DEFINITIONS_ROOT = 'definitions'

const NODE_ORDER = 'node_order'
const LINK_ORDER = 'link_order'

function isDefinitionBookkeeping(key: string): boolean {
  return key.startsWith('__')
}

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
      isReadableKey(key) ? [[key, withoutUnsafeKeys(nested)]] : []
    )
  )
}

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
    })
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
        : value
    ])
  )
}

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
          isReadableKey(name) ? [[name, plain(widgetValue)]] : []
        )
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
  nodes: Y.Map<unknown>
): Record<string, unknown>[] {
  return orderedKeys(source.get(NODE_ORDER), nodes).flatMap((id) => {
    const node = readInteriorNode(nodes.get(id))
    return node ? [node] : []
  })
}

function projectDefinitionLinks(
  source: Y.Map<unknown>,
  links: Y.Map<unknown>
): unknown[] {
  return orderedKeys(source.get(LINK_ORDER), links).map((id) =>
    plain(links.get(id))
  )
}

function projectDefinitionEntry(
  source: Y.Map<unknown>,
  key: string,
  value: unknown,
  excludedDefinitionIds: ReadonlySet<string>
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
  excludedDefinitionIds: ReadonlySet<string>
): ExportedSubgraph {
  const definition = Object.fromEntries(
    [...source.entries()].flatMap(([key, value]) =>
      projectDefinitionEntry(source, key, value, excludedDefinitionIds)
    )
  )
  return definition as unknown as ExportedSubgraph
}

function isExcludedDefinition(
  source: Y.Map<unknown>,
  excludedDefinitionIds: ReadonlySet<string>
): boolean {
  const id = plain(source.get('id'))
  return typeof id === 'string' && excludedDefinitionIds.has(id)
}

function readNestedDefinitions(
  source: Y.Map<unknown>,
  excludedDefinitionIds: ReadonlySet<string>
): Record<string, unknown> {
  const definitions: Record<string, unknown> = {}
  source.forEach((value, key) => {
    if (key === 'subgraph_order' || !isReadableKey(key)) return
    if (key === 'subgraphs' && value instanceof Y.Map) {
      definitions.subgraphs = orderedKeys(
        source.get('subgraph_order'),
        value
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
            : null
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

function collectDefinitionIds(source: unknown, ids: string[]): void {
  const pending = [source]
  while (pending.length > 0) {
    const definition = pending.pop()
    const id = plain(readField(definition, 'id'))
    if (typeof id === 'string') ids.push(id)
    const container = readField(definition, 'definitions')
    const nested = readField(container, 'subgraphs')
    const definitions =
      nested instanceof Y.Map
        ? orderedKeys(readField(container, 'subgraph_order'), nested).map(
            (key) => nested.get(key)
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

export function definitionsObserverRoot(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap<unknown>(DEFINITIONS_ROOT)
}

type InteriorWidgetValues =
  | Record<string, unknown>
  | readonly unknown[]
  | undefined

function readInteriorWidgets(source: Y.Map<unknown>): InteriorWidgetValues {
  const widgets = source.get('widgets')
  if (widgets instanceof Y.Map) {
    return Object.fromEntries(
      [...widgets.entries()].flatMap(([name, value]) =>
        isReadableKey(name) ? [[name, plain(value)]] : []
      )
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
  into: Map<string, Map<string, T>>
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
  read: (node: Y.Map<unknown>) => T
): Map<string, Map<string, T>> {
  const result = new Map<string, Map<string, T>>()
  const root = definitionsMap(doc)
  if (!root) return result
  root.forEach((value) => {
    if (value instanceof Y.Map) collectInteriors(value, read, result)
  })
  return result
}

export function readSubgraphInteriorWidgets(
  doc: Y.Doc
): Map<string, Map<string, InteriorWidgetValues>> {
  return readAllInteriors(doc, readInteriorWidgets)
}

export function readSubgraphInteriorTypes(
  doc: Y.Doc
): Map<string, Map<string, string | undefined>> {
  return readAllInteriors(doc, (node) => {
    const type = plain(node.get('type'))
    return typeof type === 'string' ? type : undefined
  })
}

export function allSubgraphDefinitions(
  definitions: readonly ExportedSubgraph[]
): ExportedSubgraph[] {
  return [
    ...definitions,
    ...definitions.flatMap((definition) =>
      allSubgraphDefinitions(definition.definitions?.subgraphs ?? [])
    )
  ]
}

export function docRoutesInteriorThroughHost(
  doc: Y.Doc,
  hostId: string,
  definitionId: string,
  interiorNodeId: string,
  interiorLinkIds: readonly string[] = []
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
  into: Map<string, Set<string>>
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
  linkIds: readonly string[]
): boolean {
  if (linkIds.length === 0) return true
  const byDefinition = new Map<string, Set<string>>()
  definitionsMap(doc)?.forEach((value) => {
    if (value instanceof Y.Map) collectDefinitionLinkIds(value, byDefinition)
  })
  const own = byDefinition.get(definitionId)
  const rootLinks = linksMap(doc)
  return linkIds.every(
    (linkId) =>
      own?.has(linkId) === true &&
      !rootLinks.has(linkId) &&
      [...byDefinition].every(
        ([otherId, ids]) => otherId === definitionId || !ids.has(linkId)
      )
  )
}

function isUniqueInteriorId(
  nodes: ReturnType<typeof nodesMap>,
  interiorTypes: ReadonlyMap<string, ReadonlyMap<string, unknown>>,
  definitionId: string,
  interiorNodeId: string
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
  definition: Y.Map<unknown>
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
    if (value instanceof Y.Map) collectDefinitionIds(value, ids)
  })
  return ids
}

interface MalformedSubgraphDefinition {
  id: unknown
  issues: string
}

export function readSubgraphDefinitions(
  doc: Y.Doc,
  excludedDefinitionIds: ReadonlySet<string> = new Set()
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
        .join('; ')
    })
  })
  return { definitions, malformed }
}

export interface DocPromotedWidgets {
  valueCount: number | null
  declaredNames: readonly string[]
  promotedNames: readonly string[] | null | undefined
}

export function readDocPromotedWidgets(
  doc: Y.Doc,
  nodeId: string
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
    promotedNames: promotedInputNames(doc, node, String(node.get('type') ?? ''))
  }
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
  definitionId: string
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
        : []
    )
  return declared.flatMap(([name]) => {
    const input = instanceByName.get(name)
    if (input === undefined) return [name]
    if (readField(input, 'widget') === undefined) return []
    return [name, ...ownedOptionWidgets(name)]
  })
}

export function declaredInputNames(doc: Y.Doc, definitionId: string): string[] {
  const definition = definitionsMap(doc)?.get(definitionId)
  if (!(definition instanceof Y.Map)) return []
  return namedInputs(definition.get('inputs'))?.map(([name]) => name) ?? []
}
