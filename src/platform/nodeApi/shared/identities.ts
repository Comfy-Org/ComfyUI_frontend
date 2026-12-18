import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { toRaw } from 'vue'

import { isGraphLoading } from '@/core/graph/graphLoadState'
import type { LGraph } from '@/lib/litegraph/src/LGraph'
import type { LGraphGroup, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type {
  DocumentUid,
  GroupId,
  LinkId,
  NodeId,
  SlotId,
  SlotRef,
  SlotSide,
  WidgetId
} from '@/platform/extApi/types'
import type { FlattenableWorkflowGraph } from '@/platform/workflow/core/utils/workflowFlattening'

import { createListeners } from './listeners'
import {
  collectSubgraphDefinitions,
  parseFlattenableSubgraphDefinitions
} from '@/platform/workflow/core/utils/workflowFlattening'

/** The saved form an undo or redo configures into a root graph. */
export type RestoredState = FlattenableWorkflowGraph & { readonly id?: string }

interface OpenDocument {
  readonly graph: LGraph | null
}

type NodeMember =
  | { readonly kind: 'widget'; readonly name: string }
  | { readonly kind: 'slot'; readonly side: SlotSide; readonly ref: SlotRef }

interface DocumentEntry {
  readonly uid: DocumentUid
  root: LGraph | undefined
  held: boolean
  restoring: ReadonlyMap<string, ReadonlySet<string>> | undefined
  readonly saved: Map<string, NodeEntry[]>
  readonly groups: Map<string, GroupId>
}

interface NodeEntry {
  readonly id: NodeId
  doc: DocumentEntry
  readonly graphId: string
  readonly savedId: string
  readonly type: string
  readonly members: Map<string, string>
  node: LGraphNode | undefined
}

interface GroupEntry {
  doc: DocumentEntry
  readonly graphId: string
  readonly groupId: number
}

const nonce = Math.random().toString(36).slice(2, 10).padEnd(8, '0')
let serial = 0

const documents = new WeakMap<object, DocumentEntry>()
const byRoot = new WeakMap<LGraph, DocumentEntry>()
const byId = new Map<string, NodeEntry>()
const byNode = new WeakMap<LGraphNode, NodeEntry>()
const listened = new WeakSet<LGraph>()
const members = new Map<string, { entry: NodeEntry; member: NodeMember }>()
const groups = new Map<string, GroupEntry>()
const retired =
  createListeners<
    [ReadonlyMap<NodeId, string>, DocumentUid, 'load' | 'release']
  >('nodes.retire')
let openDocuments: () => readonly OpenDocument[] = () => []

function mint(letter: string): string {
  return `${letter}${nonce}-${(serial++).toString(36)}`
}

function savedKey(graphId: string, savedId: string): string {
  return `${graphId}:${savedId}`
}

/** Tells the table how to list the open workflows, the one on screen first. */
export function provideDocuments(list: () => readonly OpenDocument[]): void {
  openDocuments = list
}

function documentOf(key: object, graph: LGraph | null): DocumentEntry {
  const doc = documents.get(key) ?? {
    uid: mint('d') as DocumentUid,
    root: undefined,
    held: false,
    restoring: undefined,
    saved: new Map(),
    groups: new Map()
  }
  documents.set(key, doc)
  if (graph && doc.root !== graph) {
    if (doc.root) releaseRoot(doc.root)
    adopt(doc, graph)
  }
  return doc
}

function adopt(doc: DocumentEntry, root: LGraph): void {
  const previous = byRoot.get(root)
  if (previous) {
    for (const [key, list] of previous.saved) {
      for (const entry of list) entry.doc = doc
      doc.saved.set(key, list)
    }
    for (const [key, id] of previous.groups) {
      const group = groups.get(id)
      if (group) group.doc = doc
      doc.groups.set(key, id)
    }
    previous.saved.clear()
    previous.groups.clear()
    previous.root = undefined
    if (documents.get(root) === previous) documents.delete(root)
  }
  doc.root = root
  byRoot.set(root, doc)
}

/** The one `DocumentUid` of an open workflow, from its first sight until it closes. */
export function documentUid(workflow: OpenDocument): DocumentUid {
  return documentOf(toRaw(workflow), workflow.graph).uid
}

function rootDocument(root: LGraph): DocumentEntry {
  const known = byRoot.get(root)
  if (known && documents.get(root) !== known) return known
  const workflow = openDocuments().find(({ graph }) => graph === root)
  return documentOf(workflow ? toRaw(workflow) : root, root)
}

/** The `DocumentUid` of the open workflow whose root graph is `root`, or of `root` alone when no workflow holds it. */
export function documentOfRoot(root: LGraph): DocumentUid {
  return rootDocument(root).uid
}

/** The `DocumentUid` of the open workflow whose root graph has the id `graphId`, the one on screen first. */
export function documentOfGraphId(graphId: string): DocumentUid | undefined {
  const workflow = openDocuments().find(({ graph }) => graph?.id === graphId)
  return workflow && documentUid(workflow)
}

function graphIn(root: LGraph, graphId: string): LGraph | undefined {
  return root.id === graphId ? root : root.subgraphs.get(graphId)
}

function letGo(node: LGraphNode): void {
  const entry = byNode.get(node)
  if (!entry) return
  byNode.delete(node)
  entry.node = undefined
}

function listen(graph: LGraph): void {
  if (listened.has(graph)) return
  listened.add(graph)
  graph.events.addEventListener('node:before-removed', ({ detail }) =>
    letGo(detail.node)
  )
}

function bind(entry: NodeEntry, node: LGraphNode): NodeEntry {
  entry.node = node
  byNode.set(node, entry)
  if (node.graph) listen(node.graph)
  return entry
}

function handOver(
  doc: DocumentEntry,
  graphId: string,
  node: LGraphNode
): NodeEntry | undefined {
  const savedId = String(node.id)
  if (!doc.restoring?.get(graphId)?.has(savedId)) return undefined
  return doc.saved
    .get(savedKey(graphId, savedId))
    ?.findLast((entry) => !entry.node && entry.type === node.type)
}

function minted(doc: DocumentEntry, graph: LGraph, node: LGraphNode) {
  const entry: NodeEntry = {
    id: mint('n') as NodeId,
    doc,
    graphId: graph.id,
    savedId: String(node.id),
    type: node.type,
    members: new Map(),
    node: undefined
  }
  byId.set(entry.id, entry)
  const key = savedKey(entry.graphId, entry.savedId)
  doc.saved.set(key, [...(doc.saved.get(key) ?? []), entry])
  return entry
}

/** The node's `NodeId`, minted on first request; `undefined` for a node in no graph. */
export function idOf(node: LGraphNode): NodeId | undefined {
  const known = byNode.get(node)
  if (known) return known.id
  const { graph } = node
  if (!graph) return undefined
  const doc = rootDocument(graph.rootGraph)
  return bind(handOver(doc, graph.id, node) ?? minted(doc, graph, node), node)
    .id
}

/** The node's `NodeId` if it has one; never mints. */
export function peekId(node: LGraphNode): NodeId | undefined {
  return byNode.get(node)?.id
}

/** The live node `id` names, with its graph; `undefined` for anything else, and while an undo or redo rebuilds its workflow. */
export function resolveNode(
  id: unknown
): { readonly graph: LGraph; readonly node: LGraphNode } | undefined {
  const entry = typeof id === 'string' ? byId.get(id) : undefined
  const graph = entry?.node?.graph
  if (!entry?.node || !graph) return undefined
  if (entry.doc.held && isGraphLoading(entry.doc.root)) return undefined
  return { graph, node: entry.node }
}

/** The root graph of the workflow on screen, once adopted. */
export function activeRoot(): LGraph | undefined {
  return openDocuments()[0]?.graph ?? undefined
}

/** The open workflow `uid` names; `undefined` for anything else. */
export function openDocument(uid: unknown): OpenDocument | undefined {
  return openDocuments().find((workflow) => documentUid(workflow) === uid)
}

function memberId(nodeId: NodeId, key: string, member: NodeMember) {
  const entry = byId.get(nodeId)
  if (!entry) return undefined
  const known = entry.members.get(key)
  if (known) return known
  const id = mint(member.kind === 'widget' ? 'w' : 's')
  entry.members.set(key, id)
  members.set(id, { entry, member })
  return id
}

/** The `WidgetId` of the widget `name` on the node `nodeId`, whether or not it exists now; `undefined` for a retired or unknown node. */
export function widgetIdOf(nodeId: NodeId, name: string): WidgetId | undefined {
  return memberId(nodeId, `w:${name}`, { kind: 'widget', name }) as
    | WidgetId
    | undefined
}

/** The `SlotId` of a slot on the node `nodeId`: by name and occurrence, or by index for an unnamed slot. */
export function slotIdOf(
  nodeId: NodeId,
  side: SlotSide,
  slot: {
    readonly index: number
    readonly name: string
    readonly occurrence: number
  }
): SlotId | undefined {
  const ref: SlotRef =
    slot.name === ''
      ? { index: slot.index }
      : { slot: slot.name, occurrence: slot.occurrence }
  const key =
    'index' in ref
      ? `${side}#${ref.index}`
      : `${side}:${ref.occurrence}:${ref.slot}`
  return memberId(nodeId, key, { kind: 'slot', side, ref }) as
    | SlotId
    | undefined
}

/** The node a `WidgetId` or `SlotId` belongs to and what it names there; `undefined` for anything else. */
export function resolveMember(
  id: unknown
): { readonly nodeId: NodeId; readonly member: NodeMember } | undefined {
  const found = typeof id === 'string' ? members.get(id) : undefined
  return found && { nodeId: found.entry.id, member: found.member }
}

/** The `GroupId` of `group` in `graph`, the same for as long as its document keeps the group's saved id. */
export function groupIdOf(graph: LGraph, group: LGraphGroup): GroupId {
  const doc = rootDocument(graph.rootGraph)
  const key = savedKey(graph.id, String(group.id))
  const known = doc.groups.get(key)
  if (known) return known
  const id = mint('g') as GroupId
  doc.groups.set(key, id)
  groups.set(id, { doc, graphId: graph.id, groupId: group.id })
  return id
}

/** The live group `id` names, with its graph; `undefined` for anything else. */
export function resolveGroup(
  id: unknown
): { readonly graph: LGraph; readonly group: LGraphGroup } | undefined {
  const entry = typeof id === 'string' ? groups.get(id) : undefined
  const graph = entry?.doc.root && graphIn(entry.doc.root, entry.graphId)
  const group = graph?.groups.find(
    (candidate) => candidate.id === entry?.groupId
  )
  return graph && group && { graph, group }
}

/** Whether `id` names a node of an open workflow, live or deleted, that no load or close has retired. */
export function isKnownId(id: unknown): id is NodeId {
  return typeof id === 'string' && byId.has(id)
}

/** Calls `listener` with the ids each load or close retires, each with its node type, and their document; returns its removal. */
export function onRetire(
  listener: (
    nodes: ReadonlyMap<NodeId, string>,
    doc: DocumentUid,
    reason: 'load' | 'release'
  ) => void
): () => void {
  return retired.add(listener)
}

function retire(doc: DocumentEntry, reason: 'load' | 'release'): void {
  const entries = [...doc.saved.values()].flat()
  for (const entry of entries) {
    byId.delete(entry.id)
    if (entry.node) byNode.delete(entry.node)
    for (const id of entry.members.values()) members.delete(id)
  }
  for (const id of doc.groups.values()) groups.delete(id)
  doc.saved.clear()
  doc.groups.clear()
  doc.held = false
  doc.restoring = undefined
  if (entries.length || reason === 'release') {
    retired.notify(
      new Map(entries.map(({ id, type }) => [id, type])),
      doc.uid,
      reason
    )
  }
}

/** A load replaces `root`'s contents: every id of its workflow retires, and its `DocumentUid` stays. */
export function retireDocument(root: LGraph): void {
  const doc = byRoot.get(root)
  if (doc) retire(doc, 'load')
}

/** The workflow let `root` go: every id of it retires, and the graph names no workflow. */
export function releaseRoot(root: LGraph): void {
  const doc = byRoot.get(root)
  if (!doc) return
  retire(doc, 'release')
  byRoot.delete(root)
  if (doc.root === root) doc.root = undefined
}

/** The workflow closed: its `DocumentUid` ends, and a later open of it gets a new one. */
export function closeDocument(workflow: OpenDocument): void {
  const key = toRaw(workflow)
  const root = documents.get(key)?.root
  if (root) releaseRoot(root)
  documents.delete(key)
}

/** An undo or redo started loading into `root`: its node ids resolve nothing until its configure ends or the load stops. */
export function holdDocument(root: LGraph): void {
  const doc = byRoot.get(root)
  if (doc) doc.held = true
}

/** Just before an undo or redo configures `state` into `root`: a node it rebuilds under a saved id in `state` takes that id's absent `NodeId`. */
export function beginRestore(root: LGraph, state: RestoredState): void {
  const doc = byRoot.get(root)
  if (doc) doc.restoring = nodeIdsByGraph(state)
}

/** The configure of an undo or redo into `root` ended: each node `state` held that has no id takes its absent one. */
export function endRestore(root: LGraph): void {
  const doc = byRoot.get(root)
  if (!doc) return
  for (const [graphId, savedIds] of doc.restoring ?? []) {
    const graph = graphIn(root, graphId)
    for (const savedId of savedIds) {
      const node = graph?.getNodeById(toNodeId(savedId))
      const kept = node && !byNode.has(node) && handOver(doc, graphId, node)
      if (node && kept) bind(kept, node)
    }
  }
  doc.restoring = undefined
  doc.held = false
}

/** The `NodeId` and type of the node saved as `savedId` in the graph `graphId` of `root`: the live node's, else the one last there, matching the prior type on replacement. */
export function savedNodeId(
  root: LGraph,
  graphId: string,
  savedId: string,
  type?: string
): { readonly id: NodeId; readonly type: string } | undefined {
  const node = graphIn(root, graphId)?.getNodeById(toNodeId(savedId))
  const live = node && idOf(node)
  if (node && live && (type === undefined || node.type === type))
    return { id: live, type: node.type }
  const entries = byRoot.get(root)?.saved.get(savedKey(graphId, savedId))
  const entry =
    type === undefined
      ? entries?.at(-1)
      : entries?.findLast((item) => item.type === type)
  return entry && { id: entry.id, type: entry.type }
}

/** The `LinkId` of the link saved as `id`. */
export function linkIdOf(id: number | string): LinkId {
  return String(id) as LinkId
}

/** The saved node ids of `state`, by graph id, root and subgraphs. */
export function nodeIdsByGraph(
  state: RestoredState
): Map<string, ReadonlySet<string>> {
  const subgraphs = collectSubgraphDefinitions(
    parseFlattenableSubgraphDefinitions(state.definitions?.subgraphs ?? [])
  )
  const graphs = [{ id: state.id, nodes: state.nodes ?? [] }, ...subgraphs]
  return new Map(
    graphs.flatMap(({ id, nodes }) =>
      id === undefined
        ? []
        : [[id, new Set(nodes.map((node) => String(node.id)))]]
    )
  )
}
