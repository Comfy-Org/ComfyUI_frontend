import { isEqual } from 'es-toolkit'

import type { LGraph } from '@/lib/litegraph/src/LGraph'
import { onGraphIntent } from '@/lib/litegraph/src/graphIntents'
import type { GraphIntentEvent } from '@/lib/litegraph/src/graphIntents'
import type { HostCommitEvent } from '@/platform/extApi/host'
import { deepFreeze } from './savedCopy'
import { toSafeJsonValue } from '@/platform/extApi/schema'
import type {
  DocumentUid,
  GraphOp,
  LinkId,
  NodeId,
  WidgetChange
} from '@/platform/extApi/types'
import { onGraphCommit } from '@/core/graph/graphCommit'
import type { GraphCommit } from '@/core/graph/graphCommit'

import {
  documentUid,
  activeRoot,
  documentOfRoot,
  linkIdOf,
  onRetire,
  resolveNode,
  savedNodeId,
  widgetIdOf
} from './identities'
import { reportWarning } from './reportWarning'

interface SavedNode {
  readonly id: number | string
  readonly type: string
}

interface SavedGraph {
  readonly id?: string
  readonly nodes?: readonly SavedNode[]
  readonly links?: readonly unknown[] | null
  readonly definitions?: { readonly subgraphs?: readonly SavedGraph[] }
}

interface WidgetWrite {
  readonly graphId: string
  readonly nodeId: string
  readonly name: string
  readonly previous: unknown
  value: unknown
}

interface Subscription {
  readonly doc: DocumentUid | undefined
  readonly listener: (event: HostCommitEvent) => void
}

const applyingOps = new WeakMap<object, GraphOp[]>()
const removedNodes = new Map<
  DocumentUid,
  Map<string, { id: NodeId; type: string }>
>()

/** Keeps successful operations until the host's outermost transaction ends. */
export function recordApplied(key: object | undefined, op: GraphOp) {
  if (!key) return
  const ops = applyingOps.get(key) ?? []
  ops.push(op)
  applyingOps.set(key, ops)
}

function takeOps(commit: GraphCommit) {
  const key = commit.workflow.changeTracker?.transaction
  return key ? structuredClone(applyingOps.get(key) ?? []) : []
}

const MAX_PASSES = 4
const subscriptions = new Set<Subscription>()
const passes = new Map<DocumentUid, number>()
const capped = new Set<DocumentUid>()
const writes = new Map<DocumentUid, Map<string, WidgetWrite>>()
const retired = new Map<DocumentUid, ReadonlyMap<NodeId, string>>()
let removedTypes: ReadonlyMap<string, string> | undefined
let stopHearing: (() => void) | undefined

function indexed<T>(
  state: SavedGraph,
  entries: (graph: SavedGraph) => readonly (readonly [string, T])[]
): Map<string, T> {
  const graphs = [state]
  const index = new Map<string, T>()
  for (const graph of graphs) {
    graphs.push(...(graph.definitions?.subgraphs ?? []))
    if (graph.id === undefined) continue
    for (const [key, value] of entries(graph)) {
      index.set(`${graph.id}\u0000${key}`, value)
    }
  }
  return index
}

function nodesOf(state: SavedGraph): Map<string, SavedNode> {
  return indexed(state, ({ nodes }) =>
    (nodes ?? []).map((node) => [String(node.id), node] as const)
  )
}

function linkKey(link: unknown): string | undefined {
  const id = Array.isArray(link)
    ? link[0]
    : typeof link === 'object' && link !== null && 'id' in link
      ? link.id
      : undefined
  return typeof id === 'number' || typeof id === 'string'
    ? String(id)
    : undefined
}

function linksOf(state: SavedGraph): Map<string, unknown> {
  return indexed(state, ({ links }) =>
    (links ?? []).flatMap((link) => {
      const key = linkKey(link)
      return key === undefined ? [] : [[key, link] as const]
    })
  )
}

function differing(
  before: ReadonlyMap<string, unknown>,
  after: ReadonlyMap<string, unknown>
) {
  const keys = new Set([...before.keys(), ...after.keys()])
  const added: string[] = []
  const removed: string[] = []
  const changed: string[] = []
  for (const key of keys) {
    if (!before.has(key)) added.push(key)
    else if (!after.has(key)) removed.push(key)
    else if (!isEqual(before.get(key), after.get(key))) changed.push(key)
  }
  return { added, removed, changed }
}

function nodeIdsAt(root: LGraph, keys: readonly string[]) {
  return new Map(
    keys.flatMap((key) => {
      const [graphId, savedId] = key.split('\u0000')
      const found = savedNodeId(root, graphId, savedId)
      return found ? [[found.id, found.type] as const] : []
    })
  )
}

function endpoints(link: unknown): readonly unknown[] {
  if (!link || typeof link !== 'object') return []
  if (Array.isArray(link)) return [link[1], link[3]]
  return 'origin_id' in link && 'target_id' in link
    ? [link.origin_id, link.target_id]
    : []
}

function linkChanges(previous: SavedGraph, next: SavedGraph) {
  const before = linksOf(previous)
  const after = linksOf(next)
  const { added, removed, changed } = differing(before, after)
  const links = new Set<LinkId>()
  const touched = new Set<string>()
  for (const key of [...added, ...removed, ...changed]) {
    const [graphId, linkId] = key.split('\u0000')
    links.add(linkIdOf(linkId))
    for (const id of [
      ...endpoints(before.get(key)),
      ...endpoints(after.get(key))
    ]) {
      if (typeof id === 'string' || typeof id === 'number')
        touched.add(graphId + '\u0000' + id)
    }
  }
  return { links: [...links], touched }
}

function affectedNodes(
  nodes: ReturnType<typeof differing>,
  touched: ReadonlySet<string>
) {
  const changed = new Set([...nodes.changed, ...touched])
  for (const key of [...nodes.added, ...nodes.removed]) changed.delete(key)
  return [...changed]
}

function inRoot(root: LGraph, graphId: string): boolean {
  return root.id === graphId || root.subgraphs.has(graphId)
}

function isSavedWidget(id: NodeId, name: string): boolean {
  const live = resolveNode(id)?.node
  if (!live?.serialize_widgets) return false
  const widget = live.widgets?.find((item) => item.name === name)
  return !!widget && widget.serialize !== false
}

function takeWidgetChanges(root: LGraph, keep: boolean): WidgetChange[] {
  const changes: WidgetChange[] = []
  const uid = documentOfRoot(root)
  const pending = writes.get(uid)
  writes.delete(uid)
  if (!pending) return changes
  for (const write of pending.values()) {
    if (!inRoot(root, write.graphId)) continue
    const value = toSafeJsonValue(write.value)
    const previous = toSafeJsonValue(write.previous)
    const node = savedNodeId(root, write.graphId, write.nodeId)
    const widgetId = node && widgetIdOf(node.id, write.name)
    if (!keep || !node || !widgetId || isEqual(value, previous)) continue
    if (!isSavedWidget(node.id, write.name)) continue
    changes.push({
      nodeId: node.id,
      widgetId,
      name: write.name,
      value,
      previous
    })
  }
  return changes
}

function nodeChanges(
  doc: DocumentUid,
  root: LGraph,
  initialLoad: boolean,
  previous: SavedGraph,
  next: SavedGraph
) {
  const gone = retired.get(doc) ?? new Map<NodeId, string>()
  retired.delete(doc)
  const before = initialLoad ? new Map<string, SavedNode>() : nodesOf(previous)
  const after = nodesOf(next)
  const nodes = differing(before, after)
  const removed = new Map(initialLoad ? gone : nodeIdsAt(root, nodes.removed))
  const goneNodes = removedNodes.get(doc)
  removedNodes.delete(doc)
  if (initialLoad) return { nodes, removed }
  const candidates = new Set([...nodes.changed, ...(goneNodes?.keys() ?? [])])
  for (const key of candidates) {
    const old = before.get(key)
    const present = after.get(key)
    if (!old || !present) continue
    const [graphId, savedId] = key.split('\u0000')
    const replaced =
      goneNodes?.get(key) ??
      (old.type !== present.type
        ? savedNodeId(root, graphId, savedId, old.type)
        : undefined)
    if (replaced && replaced.id !== savedNodeId(root, graphId, savedId)?.id) {
      nodes.added.push(key)
      removed.set(replaced.id, replaced.type)
    }
  }
  return { nodes, removed }
}

function commitEvent(
  commit: GraphCommit,
  root: LGraph,
  doc: DocumentUid,
  pass: number
): {
  readonly event: HostCommitEvent
  readonly removed: ReadonlyMap<NodeId, string>
} {
  const { source, previous, next, version } = commit
  const initialLoad = source === 'load' && pass === 1
  const changedWidgets = takeWidgetChanges(
    root,
    source === 'local' || source === 'remote'
  )
  const { nodes, removed } = nodeChanges(doc, root, initialLoad, previous, next)
  const { links, touched } = initialLoad
    ? { links: [], touched: new Set<string>() }
    : linkChanges(previous, next)
  const changed = affectedNodes(nodes, touched)
  const event: HostCommitEvent = {
    documentUid: doc,
    version,
    source,
    ops: takeOps(commit),
    addedNodeIds: [...nodeIdsAt(root, nodes.added).keys()],
    changedNodeIds: [...nodeIdsAt(root, changed).keys()],
    removedNodeIds: [...removed.keys()],
    changedWidgets,
    changedLinks: links,
    ...(initialLoad ? { reloaded: true as const } : {}),
    pass
  }
  return { event: deepFreeze(event), removed }
}

function listenersOf(doc: DocumentUid) {
  return [...subscriptions].filter(
    (subscription) => subscription.doc === undefined || subscription.doc === doc
  )
}

function reportCap(doc: DocumentUid): void {
  if (capped.has(doc)) return
  capped.add(doc)
  reportWarning(
    'ext_api_update_pass_cap',
    `An update of document ${doc} reached ${MAX_PASSES} passes; the next is not delivered.`
  )
}

function deliver(commit: GraphCommit): void {
  const root = commit.workflow.graph
  if (!root) return
  const doc = documentUid(commit.workflow)
  const pass = (passes.get(doc) ?? 0) + 1
  const listening = listenersOf(doc)
  if (!listening.length || pass > MAX_PASSES) {
    takeWidgetChanges(root, false)
    retired.delete(doc)
    removedNodes.delete(doc)
    if (listening.length) reportCap(doc)
    return
  }
  const { event, removed } = commitEvent(commit, root, doc, pass)
  function run() {
    const outerRemoved = removedTypes
    removedTypes = removed
    try {
      for (const subscription of listening) {
        if (subscriptions.has(subscription)) subscription.listener(event)
      }
    } finally {
      removedTypes = outerRemoved
    }
  }
  if (commit.source === 'remote') {
    queueMicrotask(() => {
      if (commit.workflow.graph === root) run()
    })
    return
  }
  passes.set(doc, pass)
  try {
    const tracker = commit.workflow.changeTracker
    if (tracker) tracker.runTransaction(run)
    else run()
  } finally {
    if (pass === 1) passes.delete(doc)
    else passes.set(doc, pass - 1)
  }
}

function recordWrite(intent: GraphIntentEvent): void {
  if (intent.source === 'load') return
  if (intent.type === 'remove_node') {
    const { graph, node } = intent
    const doc = documentOfRoot(graph.rootGraph)
    const old = savedNodeId(graph.rootGraph, graph.id, String(node.id))
    if (!old) return
    const removed =
      removedNodes.get(doc) ?? new Map<string, { id: NodeId; type: string }>()
    const key = graph.id + '\u0000' + node.id
    if (!removed.has(key)) removed.set(key, old)
    removedNodes.set(doc, removed)
  }
  if (intent.type !== 'set_widget') return
  const key = `${intent.graphId}\u0000${intent.nodeId}\u0000${intent.name}`
  const root = activeRoot()
  if (!root || !inRoot(root, intent.graphId)) return
  const doc = documentOfRoot(root)
  const pending = writes.get(doc) ?? new Map<string, WidgetWrite>()
  writes.set(doc, pending)
  const known = pending.get(key)
  if (known) known.value = intent.value
  else {
    pending.set(key, {
      graphId: intent.graphId,
      nodeId: String(intent.nodeId),
      name: intent.name,
      previous: intent.previous,
      value: intent.value
    })
  }
}

function recordRetired(
  nodes: ReadonlyMap<NodeId, string>,
  doc: DocumentUid,
  reason: 'load' | 'release'
) {
  writes.delete(doc)
  if (reason === 'release') {
    capped.delete(doc)
    retired.delete(doc)
    removedNodes.delete(doc)
    return
  }
  retired.set(doc, new Map([...(retired.get(doc) ?? []), ...nodes]))
}

function hear(): void {
  if (stopHearing) return
  const stops = [
    onGraphCommit(deliver),
    onGraphIntent(recordWrite),
    onRetire(recordRetired)
  ]
  stopHearing = () => {
    for (const stop of stops) stop()
  }
}

/** Calls `listener` with each commit of the document `doc`, or of every document when `doc` is `undefined`; returns its removal. */
export function onCommits(
  doc: DocumentUid | undefined,
  listener: (event: HostCommitEvent) => void
): () => void {
  const subscription: Subscription = { doc, listener }
  subscriptions.add(subscription)
  hear()
  return () => {
    subscriptions.delete(subscription)
    if (subscriptions.size || !stopHearing) return
    stopHearing()
    stopHearing = undefined
    writes.clear()
    retired.clear()
    capped.clear()
    removedNodes.clear()
  }
}

/** The node type of the node `id` names: the live node's, or the one the update being delivered keeps for a removed id. */
export function nodeTypeOf(id: unknown): string | undefined {
  if (typeof id !== 'string') return undefined
  return resolveNode(id)?.node.type ?? removedTypes?.get(id)
}
