import { isJsonValue } from './schema'
import {
  GroupBounds,
  GroupMembers,
  Groups,
  LegacyProperties,
  Links,
  NodeBounds,
  NodeMode,
  Selection,
  Slots,
  WORKSPACE,
  WidgetMeta,
  Widgets
} from './tokens'
import type {
  AssetsResource,
  ComponentToken,
  DefsResource,
  DialogSpec,
  EntityId,
  GroupBoundsValue,
  GroupId,
  GroupMembersValue,
  GroupsValue,
  LinkId,
  LinkRecord,
  LinksValue,
  ModelsResource,
  NodeBoundsValue,
  NodeExecutionMode,
  NodeId,
  NodeMetaValue,
  PromptDialogOptions,
  RemoteConfigResource,
  SelectionValue,
  SettingsResource,
  SlotSpec,
  SlotsValue,
  StorageResource,
  ThemeTokens,
  ToastMessage,
  Unsubscribe,
  WidgetMetaEntry,
  WidgetValue
} from './types'
import { validateCommandBuffer } from './world'
import type {
  ChangedPersistedEntry,
  DeferredCommandOp,
  EcsWorld
} from './world'
import type { EcsRegistries } from './registries'

/** Namespaced storage key for persisted ECS components on `node.properties` and `graph.extra`. */
export const EXT_ECS_STORAGE_KEY = '__extEcs' as const

/** Namespaced storage key for persisted group-scoped ECS components on `graph.extra`. */
export const EXT_ECS_GROUP_STORAGE_KEY = '__extEcsGroups' as const

const LITEGRAPH_MODE_ALWAYS = 0
const LITEGRAPH_MODE_NEVER = 2
const LITEGRAPH_MODE_BYPASS = 4

// ---------------------------------------------------------------------------
// Host Adapter Structural Contracts (Live LiteGraph + Plain-JS Mock Graphs)
// ---------------------------------------------------------------------------

export interface EcsHostWidgetLike {
  name: string
  type?: string
  value?: unknown
  options?: Record<string, unknown>
  disabled?: boolean
  hidden?: boolean
  callback?(value: unknown, ...args: unknown[]): unknown
}

export interface EcsHostInputSlotLike {
  name: string
  type: unknown
  label?: string
  link?: number | string | null
}

export interface EcsHostOutputSlotLike {
  name: string
  type: unknown
  label?: string
  links?: readonly (number | string)[] | null
}

export interface EcsHostNodeLike {
  id: number | string
  type: string
  title?: string
  pos?: ArrayLike<number>
  size?: ArrayLike<number>
  mode?: number | NodeExecutionMode
  color?: string | null
  bgcolor?: string | null
  selected?: boolean
  pinned?: boolean
  collapsed?: boolean
  flags?: { pinned?: boolean; collapsed?: boolean }
  isOutputNode?: boolean
  nodeData?: {
    readonly name?: string
    readonly display_name?: string
    readonly category?: string
    readonly description?: string
    readonly output_node?: boolean
  }
  imgs?: readonly unknown[] | null
  widgets?: EcsHostWidgetLike[]
  inputs?: EcsHostInputSlotLike[]
  outputs?: EcsHostOutputSlotLike[]
  properties?: Record<string, unknown>
  addInput?(
    name: string,
    type: string,
    extraInfo?: Record<string, unknown>
  ): unknown
  removeInput?(slot: number): void
  addOutput?(
    name: string,
    type: string,
    extraInfo?: Record<string, unknown>
  ): unknown
  removeOutput?(slot: number): void
  pin?(v?: boolean): void
  collapse?(force?: boolean): void
  connect?(
    slot: number | string,
    targetNode: EcsHostNodeLike,
    targetSlot: number | string
  ): unknown
  setSize?(size: [number, number]): void
  computeSize?(): ArrayLike<number>
}

export interface EcsHostGroupLike {
  id?: number | string
  title: string
  pos?: ArrayLike<number>
  size?: ArrayLike<number>
  color?: string | null
  selected?: boolean
  _nodes?: readonly EcsHostNodeLike[]
  children?: Iterable<unknown>
  _children?: Iterable<unknown>
  recomputeInsideNodes?(): void
}

export interface EcsHostLinkLike {
  id: number | string
  origin_id: number | string
  origin_slot: number | string
  target_id: number | string
  target_slot: number | string
  type?: unknown
}

export type EcsHostLinksCollection =
  | ReadonlyMap<number, EcsHostLinkLike>
  | ReadonlyMap<string, EcsHostLinkLike>
  | ReadonlyMap<number | string, EcsHostLinkLike>
  | Record<string, EcsHostLinkLike | undefined>
  | readonly EcsHostLinkLike[]

export interface EcsHostGraphLike {
  id?: string
  nodes: readonly EcsHostNodeLike[]
  groups?: readonly EcsHostGroupLike[]
  links?: EcsHostLinksCollection
  extra?: Record<string, unknown>
  getNodeById?(id: number | string): EcsHostNodeLike | null | undefined
  add?(item: EcsHostNodeLike | EcsHostGroupLike): unknown
  remove?(item: EcsHostNodeLike | EcsHostGroupLike): void
  removeLink?(linkId: number | string): void
  setDirtyCanvas?(fg?: boolean, bg?: boolean): void
  serialize?(): unknown
  configure?(data: unknown): void
}

export interface EcsHostServices {
  createNode?(
    nodeType: string,
    opts?: {
      readonly title?: string
      readonly position?: readonly [number, number]
    }
  ): EcsHostNodeLike | null | undefined
  createGroup?(opts: {
    readonly title: string
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
    readonly color?: string
  }): EcsHostGroupLike | null | undefined
  runUndoTransaction?<T>(
    label: string,
    fn: () => T,
    opts?: { readonly coalesceKey?: string }
  ): T
  notify?(msg: ToastMessage): void
  openDialog?(spec: DialogSpec): { close(): void } | void
  promptDialog?(options: PromptDialogOptions): Promise<string | undefined>
  confirmDialog?(options: {
    readonly title: string
    readonly message: string
    readonly confirmLabel?: string
    readonly cancelLabel?: string
  }): Promise<boolean>
  queuePrompt?(opts?: {
    readonly targetNodeIds?: readonly NodeId[]
  }): void | Promise<void>
  centerOnNode?(nodeId: NodeId): void
  selectNodes?(nodeIds: readonly NodeId[]): void
  setWidgetValue?(
    node: EcsHostNodeLike,
    widgetName: string,
    value: WidgetValue
  ): boolean
  getSelectedNodeIds?(): readonly NodeId[]
  getSelectedGroupIds?(): readonly GroupId[]
  readonly settings?: SettingsResource
  readonly models?: ModelsResource
  readonly assets?: AssetsResource
  readonly storage?: StorageResource
  readonly remoteConfig?: RemoteConfigResource
  readonly defs?: DefsResource
  getThemeTokens?(): ThemeTokens
  onThemeChange?(listener: (theme: ThemeTokens) => void): Unsubscribe
}

export interface SyncGraphOptions {
  /** Advances `world.beginTick()` before syncing. Defaults to `true`. */
  readonly advanceTick?: boolean
  readonly services?: EcsHostServices
}

export interface SyncGraphResult {
  readonly tick: number
  readonly nodeCount: number
  readonly groupCount: number
  readonly linkCount: number
  readonly migratedComponents: number
}

export type ApplyCommandBufferResult =
  | {
      readonly ok: true
      readonly applied: number
      readonly visualChanged: boolean
      readonly resolvedNodeIds: Readonly<Record<string, NodeId>>
      readonly resolvedGroupIds: Readonly<Record<string, GroupId>>
    }
  | {
      readonly ok: false
      readonly code: string
      readonly message: string
      readonly applied: 0
    }

export interface RemovedPersistedEntry {
  readonly componentId: string
  readonly entity: EntityId
}

// ---------------------------------------------------------------------------
// Internal Helpers
// ---------------------------------------------------------------------------

const fallbackGroupIds = new WeakMap<EcsHostGroupLike, GroupId>()
let nextFallbackGroupSeq = 1
const migrationAttemptedByWorld = new WeakMap<EcsWorld, Set<string>>()

function getMigrationAttempts(world: EcsWorld): Set<string> {
  let set = migrationAttemptedByWorld.get(world)
  if (!set) {
    set = new Set<string>()
    migrationAttemptedByWorld.set(world, set)
  }
  return set
}

function clearMigrationAttemptsForNode(world: EcsWorld, nodeId: NodeId): void {
  const set = migrationAttemptedByWorld.get(world)
  if (!set) return
  const prefix = `${nodeId}:`
  for (const key of set) {
    if (key.startsWith(prefix)) {
      set.delete(key)
    }
  }
}

function compareIds(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cloneJsonSafe<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    return value.map((item) => cloneJsonSafe(item)) as unknown as T
  }
  if (!isPlainRecord(value)) return value
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) {
    out[k] = cloneJsonSafe(v)
  }
  return out as T
}

function toSafeWidgetValue(value: unknown): WidgetValue {
  if (value === undefined) return undefined
  if (isJsonValue(value)) return cloneJsonSafe(value)
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  try {
    const parsed: unknown = JSON.parse(JSON.stringify(value))
    return isJsonValue(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

function readPair(
  pair: ArrayLike<number> | undefined,
  fallbackA: number,
  fallbackB: number
): readonly [number, number] {
  if (!pair || pair.length < 2) return [fallbackA, fallbackB]
  const a = pair[0]
  const b = pair[1]
  return [
    Number.isFinite(a) ? a : fallbackA,
    Number.isFinite(b) ? b : fallbackB
  ]
}

function fromHostMode(
  rawMode: number | NodeExecutionMode | undefined,
  prevMode: NodeExecutionMode | undefined
): NodeExecutionMode {
  if (
    rawMode === 'always' ||
    rawMode === 'mute' ||
    rawMode === 'bypass' ||
    rawMode === 'never'
  ) {
    return rawMode
  }
  if (rawMode === LITEGRAPH_MODE_BYPASS) return 'bypass'
  if (rawMode === LITEGRAPH_MODE_NEVER) {
    return prevMode === 'never' ? 'never' : 'mute'
  }
  return 'always'
}

function toHostMode(mode: NodeExecutionMode): number {
  switch (mode) {
    case 'bypass':
      return LITEGRAPH_MODE_BYPASS
    case 'mute':
    case 'never':
      return LITEGRAPH_MODE_NEVER
    case 'always':
      return LITEGRAPH_MODE_ALWAYS
  }
}

function getHostNodeId(node: EcsHostNodeLike): NodeId {
  return String(node.id) as NodeId
}

function getHostGroupId(group: EcsHostGroupLike): GroupId {
  if (group.id !== undefined) {
    return String(group.id) as GroupId
  }
  const existing = fallbackGroupIds.get(group)
  if (existing) return existing
  const generated = `group:${nextFallbackGroupSeq++}` as GroupId
  fallbackGroupIds.set(group, generated)
  return generated
}

function iterateGraphLinks(graph: EcsHostGraphLike): EcsHostLinkLike[] {
  const rawLinks = graph.links
  if (!rawLinks) return []
  if (rawLinks instanceof Map) {
    return [...rawLinks.values()]
  }
  if (Array.isArray(rawLinks)) {
    return [...rawLinks]
  }
  const out: EcsHostLinkLike[] = []
  for (const value of Object.values(rawLinks)) {
    if (value) out.push(value)
  }
  return out
}

function findHostNode(
  graph: EcsHostGraphLike,
  nodeId: NodeId
): EcsHostNodeLike | undefined {
  if (typeof graph.getNodeById === 'function') {
    const byStr = graph.getNodeById(nodeId)
    if (byStr) return byStr
    const numeric = Number(nodeId)
    if (Number.isFinite(numeric) && String(numeric) === nodeId) {
      const byNum = graph.getNodeById(numeric)
      if (byNum) return byNum
    }
  }
  return graph.nodes.find((n) => String(n.id) === nodeId)
}

function findHostGroup(
  graph: EcsHostGraphLike,
  groupId: GroupId
): EcsHostGroupLike | undefined {
  return (graph.groups ?? []).find((g) => getHostGroupId(g) === groupId)
}

function computeNextMockNodeId(graph: EcsHostGraphLike): number {
  let maxId = 0
  for (const node of graph.nodes) {
    const num = Number(node.id)
    if (Number.isFinite(num) && num > maxId) maxId = num
  }
  return maxId + 1
}

function computeNextMockGroupId(graph: EcsHostGraphLike): number {
  let maxId = 0
  for (const group of graph.groups ?? []) {
    const num = Number(group.id)
    if (Number.isFinite(num) && num > maxId) maxId = num
  }
  return maxId + 1
}

function computeNextMockLinkId(graph: EcsHostGraphLike): number {
  let maxId = 0
  for (const link of iterateGraphLinks(graph)) {
    const num = Number(link.id)
    if (Number.isFinite(num) && num > maxId) maxId = num
  }
  return maxId + 1
}

function inferWidgetType(value: WidgetValue): string {
  if (typeof value === 'number') return 'number'
  if (typeof value === 'boolean') return 'toggle'
  return 'text'
}

function getNodePersistedBag(
  node: EcsHostNodeLike,
  createIfMissing: boolean
): Record<string, unknown> | undefined {
  if (!node.properties) {
    if (!createIfMissing) return undefined
    node.properties = {}
  }
  const existing = node.properties[EXT_ECS_STORAGE_KEY]
  if (isPlainRecord(existing)) return existing
  if (!createIfMissing) return undefined
  const bag: Record<string, unknown> = {}
  node.properties[EXT_ECS_STORAGE_KEY] = bag
  return bag
}

function getWorkspacePersistedBag(
  graph: EcsHostGraphLike,
  createIfMissing: boolean
): Record<string, unknown> | undefined {
  if (!graph.extra) {
    if (!createIfMissing) return undefined
    graph.extra = {}
  }
  const existing = graph.extra[EXT_ECS_STORAGE_KEY]
  if (isPlainRecord(existing)) return existing
  if (!createIfMissing) return undefined
  const bag: Record<string, unknown> = {}
  graph.extra[EXT_ECS_STORAGE_KEY] = bag
  return bag
}

function getGroupPersistedBag(
  graph: EcsHostGraphLike,
  groupId: GroupId,
  createIfMissing: boolean
): Record<string, unknown> | undefined {
  if (!graph.extra) {
    if (!createIfMissing) return undefined
    graph.extra = {}
  }
  const rawAllGroups = graph.extra[EXT_ECS_GROUP_STORAGE_KEY]
  let allGroups: Record<string, unknown>
  if (isPlainRecord(rawAllGroups)) {
    allGroups = rawAllGroups
  } else {
    if (!createIfMissing) return undefined
    allGroups = {}
    graph.extra[EXT_ECS_GROUP_STORAGE_KEY] = allGroups
  }
  const existing = allGroups[groupId]
  if (isPlainRecord(existing)) return existing
  if (!createIfMissing) return undefined
  const bag: Record<string, unknown> = {}
  allGroups[groupId] = bag
  return bag
}

function resolvePersistedBag(
  graph: EcsHostGraphLike,
  entity: EntityId,
  createIfMissing: boolean,
  targetHint?: ComponentToken<unknown>['target']
): Record<string, unknown> | undefined {
  if (entity === WORKSPACE || targetHint === 'workspace') {
    return getWorkspacePersistedBag(graph, createIfMissing)
  }
  if (targetHint !== 'group') {
    const hostNode = findHostNode(graph, entity as NodeId)
    if (hostNode) return getNodePersistedBag(hostNode, createIfMissing)
  }
  const hostGroup = findHostGroup(graph, entity as GroupId)
  if (!hostGroup) return undefined
  return getGroupPersistedBag(graph, getHostGroupId(hostGroup), createIfMissing)
}

function writePersistedValueToHost(
  graph: EcsHostGraphLike,
  entity: EntityId,
  componentId: string,
  value: unknown,
  targetHint?: ComponentToken<unknown>['target']
): boolean {
  if (componentId.startsWith('comfy:')) return false
  const bag = resolvePersistedBag(
    graph,
    entity,
    value !== undefined,
    targetHint
  )
  if (!bag) return false
  if (value === undefined) {
    if (!(componentId in bag)) return false
    delete bag[componentId]
    return true
  }
  bag[componentId] = cloneJsonSafe(value)
  return true
}

function extractLegacyProperties(
  node: EcsHostNodeLike
): Readonly<Record<string, unknown>> {
  const props = node.properties
  if (!props) return {}
  const out: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(props)) {
    if (key === EXT_ECS_STORAGE_KEY) continue
    out[key] = cloneJsonSafe(val)
  }
  return out
}

function isHostNodeLike(value: unknown): value is EcsHostNodeLike {
  return isPlainRecord(value) && 'id' in value && 'type' in value
}

function addChildrenMemberIds(
  childrenSource: Iterable<unknown>,
  nodeIdsInGraph: ReadonlySet<NodeId>,
  members: Set<NodeId>
): void {
  for (const child of childrenSource) {
    if (!isHostNodeLike(child)) continue
    const id = String(child.id) as NodeId
    if (nodeIdsInGraph.has(id)) members.add(id)
  }
}

function addNodesMemberIds(
  nodes: readonly EcsHostNodeLike[],
  nodeIdsInGraph: ReadonlySet<NodeId>,
  members: Set<NodeId>
): void {
  for (const node of nodes) {
    const id = getHostNodeId(node)
    if (nodeIdsInGraph.has(id)) members.add(id)
  }
}

function collectContainerMemberIds(
  group: EcsHostGroupLike,
  nodeIdsInGraph: ReadonlySet<NodeId>
): Set<NodeId> {
  const members = new Set<NodeId>()
  const childrenSource = group.children ?? group._children
  if (childrenSource) {
    addChildrenMemberIds(childrenSource, nodeIdsInGraph, members)
  }
  if (members.size === 0 && group._nodes) {
    addNodesMemberIds(group._nodes, nodeIdsInGraph, members)
  }
  return members
}

function isPointInsideBounds(
  cx: number,
  cy: number,
  bounds: GroupBoundsValue
): boolean {
  return (
    cx >= bounds.x &&
    cx <= bounds.x + bounds.width &&
    cy >= bounds.y &&
    cy <= bounds.y + bounds.height
  )
}

function collectSpatialMemberIds(
  boundsByNode: ReadonlyMap<NodeId, NodeBoundsValue>,
  groupBounds: GroupBoundsValue
): Set<NodeId> {
  const members = new Set<NodeId>()
  for (const [nodeId, nb] of boundsByNode) {
    const cx = nb.x + nb.width / 2
    const cy = nb.y + nb.height / 2
    if (isPointInsideBounds(cx, cy, groupBounds)) {
      members.add(nodeId)
    }
  }
  return members
}

function hasMembershipContainer(group: EcsHostGroupLike): boolean {
  return (
    group.children !== undefined ||
    group._children !== undefined ||
    group._nodes !== undefined
  )
}

function resolveGroupMemberNodeIds(
  group: EcsHostGroupLike,
  nodeIdsInGraph: ReadonlySet<NodeId>,
  boundsByNode: ReadonlyMap<NodeId, NodeBoundsValue>,
  groupBounds: GroupBoundsValue
): readonly NodeId[] {
  const members = collectContainerMemberIds(group, nodeIdsInGraph)
  // Spatial fallback ONLY for plain mock groups that carry no membership container
  if (members.size === 0 && !hasMembershipContainer(group)) {
    return [...collectSpatialMemberIds(boundsByNode, groupBounds)].sort(
      compareIds
    )
  }
  return [...members].sort(compareIds)
}

// ---------------------------------------------------------------------------
// 1. Graph -> EcsWorld Synchronization
// ---------------------------------------------------------------------------

interface PersistedTokenEntry {
  readonly packId: string
  readonly token: ComponentToken<unknown>
}

interface SyncedLinksData {
  readonly incomingByNode: Map<NodeId, LinkRecord[]>
  readonly outgoingByNode: Map<NodeId, LinkRecord[]>
}

interface SyncedNodesData {
  readonly liveNodeIds: Set<NodeId>
  readonly selectedNodeIds: NodeId[]
  readonly boundsByNode: Map<NodeId, NodeBoundsValue>
  readonly migratedCount: number
}

interface GroupSummaryEntry {
  readonly id: GroupId
  readonly title: string
  readonly color?: string
  readonly nodeIds: readonly NodeId[]
}

function pushGroupedLink(
  map: Map<NodeId, LinkRecord[]>,
  nodeId: NodeId,
  link: LinkRecord
): void {
  let list = map.get(nodeId)
  if (!list) {
    list = []
    map.set(nodeId, list)
  }
  list.push(link)
}

function syncLinksToWorld(
  graph: EcsHostGraphLike,
  world: EcsWorld
): SyncedLinksData {
  const rawLinks = iterateGraphLinks(graph)
  const linkRecords: LinkRecord[] = rawLinks
    .map((link) => ({
      id: String(link.id) as LinkId,
      originId: String(link.origin_id) as NodeId,
      originSlot: link.origin_slot,
      targetId: String(link.target_id) as NodeId,
      targetSlot: link.target_slot,
      type: link.type != null ? String(link.type) : '*'
    }))
    .sort((a, b) => compareIds(a.id, b.id))

  world.replaceLinks(linkRecords)

  const incomingByNode = new Map<NodeId, LinkRecord[]>()
  const outgoingByNode = new Map<NodeId, LinkRecord[]>()
  for (const link of linkRecords) {
    pushGroupedLink(outgoingByNode, link.originId, link)
    pushGroupedLink(incomingByNode, link.targetId, link)
  }
  return { incomingByNode, outgoingByNode }
}

function mapInputSlot(input: EcsHostInputSlotLike): SlotSpec {
  const linkIds: LinkId[] =
    input.link !== undefined && input.link !== null
      ? [String(input.link) as LinkId]
      : []
  return {
    name: input.name,
    type: input.type != null ? String(input.type) : '*',
    ...(input.label !== undefined ? { label: input.label } : {}),
    isConnected: linkIds.length > 0,
    linkIds
  }
}

function mapOutputSlot(output: EcsHostOutputSlotLike): SlotSpec {
  const linkIds: LinkId[] = (output.links ?? []).map(
    (id) => String(id) as LinkId
  )
  return {
    name: output.name,
    type: output.type != null ? String(output.type) : '*',
    ...(output.label !== undefined ? { label: output.label } : {}),
    isConnected: linkIds.length > 0,
    linkIds
  }
}

function syncNodeWidgetsToWorld(
  node: EcsHostNodeLike,
  nodeId: NodeId,
  world: EcsWorld
): void {
  const widgetsRecord: Record<string, WidgetValue> = {}
  const widgetMetaList: WidgetMetaEntry[] = []
  for (const widget of node.widgets ?? []) {
    widgetsRecord[widget.name] = toSafeWidgetValue(widget.value)
    widgetMetaList.push({
      name: widget.name,
      type: widget.type ?? 'string',
      ...(widget.options ? { options: cloneJsonSafe(widget.options) } : {})
    })
  }
  world.set(nodeId, Widgets, widgetsRecord, { allowPersisted: true })
  world.set(
    nodeId,
    WidgetMeta,
    { widgets: widgetMetaList },
    { allowPersisted: false, validateSchema: false }
  )
}

function readNodeMetaFlags(node: EcsHostNodeLike): {
  readonly pinned?: true
  readonly collapsed?: true
  readonly hasImagePreview?: true
} {
  const pinned = Boolean(node.flags?.pinned ?? node.pinned)
  const collapsed = Boolean(node.flags?.collapsed ?? node.collapsed)
  const hasImagePreview = Boolean(node.imgs && node.imgs.length > 0)
  return {
    ...(pinned ? { pinned: true } : {}),
    ...(collapsed ? { collapsed: true } : {}),
    ...(hasImagePreview ? { hasImagePreview: true } : {})
  }
}

function buildNodeMeta(
  node: EcsHostNodeLike,
  nodeId: NodeId,
  isSelected: boolean
): NodeMetaValue {
  return {
    id: nodeId,
    type: node.type,
    title: node.title ?? node.type,
    ...(node.color ? { color: node.color } : {}),
    ...(node.bgcolor ? { bgcolor: node.bgcolor } : {}),
    selected: isSelected,
    ...readNodeMetaFlags(node)
  }
}

function hasPersistedEntry(
  bag: Record<string, unknown> | undefined,
  tokenId: string
): bag is Record<string, unknown> {
  return (
    bag !== undefined &&
    Object.prototype.hasOwnProperty.call(bag, tokenId) &&
    bag[tokenId] !== undefined
  )
}

function syncPersistedBagComponents(
  world: EcsWorld,
  entity: EntityId,
  bag: Record<string, unknown> | undefined,
  tokens: readonly PersistedTokenEntry[]
): void {
  for (const { token } of tokens) {
    if (hasPersistedEntry(bag, token.id)) {
      world.set(
        entity as never,
        token as ComponentToken<unknown, boolean, 'node'>,
        cloneJsonSafe(bag[token.id]),
        { allowPersisted: true }
      )
    } else if (world.has(entity, token)) {
      world.set(
        entity as never,
        token as ComponentToken<unknown, boolean, 'node'>,
        undefined,
        { allowPersisted: true }
      )
    }
  }
}

function runLegacyMigrationsForNode(
  ctx: {
    readonly graph: EcsHostGraphLike
    readonly world: EcsWorld
    readonly registries: EcsRegistries
    readonly persistedNodeTokens: readonly PersistedTokenEntry[]
    readonly migrationAttempts: Set<string>
  },
  node: EcsHostNodeLike,
  nodeId: NodeId,
  legacyProps: Readonly<Record<string, unknown>>
): number {
  const persistedBag = getNodePersistedBag(node, false)
  let migratedCount = 0

  for (const { packId, token } of ctx.persistedNodeTokens) {
    const attemptKey = `${nodeId}:${token.id}`
    if (hasPersistedEntry(persistedBag, token.id)) {
      ctx.world.set(
        nodeId,
        token as ComponentToken<unknown, boolean, 'node'>,
        cloneJsonSafe(persistedBag[token.id]),
        { allowPersisted: true }
      )
      ctx.migrationAttempts.add(attemptKey)
      continue
    }

    if (token.migrateLegacy && !ctx.migrationAttempts.has(attemptKey)) {
      ctx.migrationAttempts.add(attemptKey)
      const migrated = ctx.registries.runLegacyMigration(
        token,
        legacyProps,
        packId
      )
      if (migrated !== undefined) {
        ctx.world.set(
          nodeId,
          token as ComponentToken<unknown, boolean, 'node'>,
          migrated,
          { allowPersisted: true }
        )
        writePersistedValueToHost(ctx.graph, nodeId, token.id, migrated, 'node')
        migratedCount += 1
        continue
      }
    }

    if (ctx.world.has(nodeId, token)) {
      ctx.world.set(
        nodeId,
        token as ComponentToken<unknown, boolean, 'node'>,
        undefined,
        { allowPersisted: true }
      )
    }
  }

  return migratedCount
}

function reconcileRemovedNodes(
  graph: EcsHostGraphLike,
  world: EcsWorld
): Set<NodeId> {
  const liveNodeIds = new Set<NodeId>()
  for (const node of graph.nodes) {
    liveNodeIds.add(getHostNodeId(node))
  }
  const prevNodes = [...world.nodes]
  for (const prevNodeId of prevNodes) {
    if (!liveNodeIds.has(prevNodeId)) {
      world.removeNode(prevNodeId)
      clearMigrationAttemptsForNode(world, prevNodeId)
    }
  }
  return liveNodeIds
}

function syncSingleNodeToWorld(
  ctx: {
    readonly graph: EcsHostGraphLike
    readonly world: EcsWorld
    readonly registries: EcsRegistries
    readonly links: SyncedLinksData
    readonly persistedNodeTokens: readonly PersistedTokenEntry[]
    readonly migrationAttempts: Set<string>
    readonly selectedNodeSet?: ReadonlySet<NodeId>
  },
  node: EcsHostNodeLike
): {
  readonly nodeId: NodeId
  readonly isSelected: boolean
  readonly bounds: NodeBoundsValue
  readonly migratedCount: number
} {
  const nodeId = getHostNodeId(node)
  const isSelected = ctx.selectedNodeSet
    ? ctx.selectedNodeSet.has(nodeId)
    : Boolean(node.selected)

  const [x, y] = readPair(node.pos, 0, 0)
  const [width, height] = readPair(node.size, 200, 100)
  const bounds: NodeBoundsValue = { x, y, width, height }

  ctx.world.addNode(nodeId, buildNodeMeta(node, nodeId, isSelected))
  ctx.world.set(nodeId, NodeBounds, bounds, { allowPersisted: true })

  const prevMode = ctx.world.get(nodeId, NodeMode)
  ctx.world.set(nodeId, NodeMode, fromHostMode(node.mode, prevMode), {
    allowPersisted: true
  })

  syncNodeWidgetsToWorld(node, nodeId, ctx.world)

  const slotsValue: SlotsValue = {
    inputs: (node.inputs ?? []).map(mapInputSlot),
    outputs: (node.outputs ?? []).map(mapOutputSlot)
  }
  ctx.world.set(nodeId, Slots, slotsValue, { allowPersisted: true })

  const linksValue: LinksValue = {
    incoming: ctx.links.incomingByNode.get(nodeId) ?? [],
    outgoing: ctx.links.outgoingByNode.get(nodeId) ?? []
  }
  ctx.world.set(nodeId, Links, linksValue, { allowPersisted: true })

  const legacyProps = extractLegacyProperties(node)
  ctx.world.set(nodeId, LegacyProperties, legacyProps, { allowPersisted: true })

  const migratedCount = runLegacyMigrationsForNode(
    ctx,
    node,
    nodeId,
    legacyProps
  )
  return { nodeId, isSelected, bounds, migratedCount }
}

function syncNodesToWorld(ctx: {
  readonly graph: EcsHostGraphLike
  readonly world: EcsWorld
  readonly registries: EcsRegistries
  readonly links: SyncedLinksData
  readonly persistedNodeTokens: readonly PersistedTokenEntry[]
  readonly migrationAttempts: Set<string>
  readonly selectedNodeSet?: ReadonlySet<NodeId>
}): SyncedNodesData {
  const liveNodeIds = reconcileRemovedNodes(ctx.graph, ctx.world)
  const selectedNodeIds: NodeId[] = []
  const boundsByNode = new Map<NodeId, NodeBoundsValue>()
  let migratedCount = 0

  for (const node of ctx.graph.nodes) {
    const synced = syncSingleNodeToWorld(ctx, node)
    if (synced.isSelected) selectedNodeIds.push(synced.nodeId)
    boundsByNode.set(synced.nodeId, synced.bounds)
    migratedCount += synced.migratedCount
  }

  return { liveNodeIds, selectedNodeIds, boundsByNode, migratedCount }
}

function reconcileRemovedGroups(
  hostGroups: readonly EcsHostGroupLike[],
  world: EcsWorld
): void {
  const liveGroupIds = new Set<GroupId>()
  for (const group of hostGroups) {
    liveGroupIds.add(getHostGroupId(group))
  }
  for (const prevGroupId of world.groups) {
    if (!liveGroupIds.has(prevGroupId)) {
      world.removeGroup(prevGroupId)
    }
  }
}

function syncSingleGroupToWorld(
  ctx: {
    readonly graph: EcsHostGraphLike
    readonly world: EcsWorld
    readonly liveNodeIds: ReadonlySet<NodeId>
    readonly boundsByNode: ReadonlyMap<NodeId, NodeBoundsValue>
    readonly persistedGroupTokens: readonly PersistedTokenEntry[]
    readonly selectedGroupSet?: ReadonlySet<GroupId>
  },
  group: EcsHostGroupLike
): {
  readonly groupId: GroupId
  readonly isSelected: boolean
  readonly summary: GroupSummaryEntry
} {
  const groupId = getHostGroupId(group)
  ctx.world.addGroup(groupId)

  const isSelected = ctx.selectedGroupSet
    ? ctx.selectedGroupSet.has(groupId)
    : Boolean(group.selected)

  const [gx, gy] = readPair(group.pos, 0, 0)
  const [gw, gh] = readPair(group.size, 200, 120)
  const groupBounds: GroupBoundsValue = {
    x: gx,
    y: gy,
    width: gw,
    height: gh,
    title: group.title,
    ...(group.color ? { color: group.color } : {})
  }
  ctx.world.set(groupId, GroupBounds, groupBounds, { allowPersisted: true })

  const memberNodeIds = resolveGroupMemberNodeIds(
    group,
    ctx.liveNodeIds,
    ctx.boundsByNode,
    groupBounds
  )
  const membersValue: GroupMembersValue = { nodeIds: memberNodeIds }
  ctx.world.set(groupId, GroupMembers, membersValue, {
    allowPersisted: false,
    validateSchema: false
  })

  const groupBag = getGroupPersistedBag(ctx.graph, groupId, false)
  syncPersistedBagComponents(
    ctx.world,
    groupId,
    groupBag,
    ctx.persistedGroupTokens
  )

  return {
    groupId,
    isSelected,
    summary: {
      id: groupId,
      title: group.title,
      ...(group.color ? { color: group.color } : {}),
      nodeIds: memberNodeIds
    }
  }
}

function syncGroupsToWorld(ctx: {
  readonly graph: EcsHostGraphLike
  readonly world: EcsWorld
  readonly liveNodeIds: ReadonlySet<NodeId>
  readonly boundsByNode: ReadonlyMap<NodeId, NodeBoundsValue>
  readonly persistedGroupTokens: readonly PersistedTokenEntry[]
  readonly selectedGroupSet?: ReadonlySet<GroupId>
}): GroupId[] {
  const hostGroups = ctx.graph.groups ?? []
  reconcileRemovedGroups(hostGroups, ctx.world)

  const selectedGroupIds: GroupId[] = []
  const groupSummaries: GroupSummaryEntry[] = []

  for (const group of hostGroups) {
    const synced = syncSingleGroupToWorld(ctx, group)
    if (synced.isSelected) selectedGroupIds.push(synced.groupId)
    groupSummaries.push(synced.summary)
  }

  groupSummaries.sort((a, b) => compareIds(a.id, b.id))
  const groupsValue: GroupsValue = { groups: groupSummaries }
  ctx.world.set(WORKSPACE, Groups, groupsValue, { allowPersisted: true })
  return selectedGroupIds
}

function syncSelectionAndWorkspaceToWorld(
  graph: EcsHostGraphLike,
  world: EcsWorld,
  selectedNodeIds: NodeId[],
  selectedGroupIds: GroupId[],
  persistedWorkspaceTokens: readonly PersistedTokenEntry[]
): void {
  selectedNodeIds.sort(compareIds)
  selectedGroupIds.sort(compareIds)
  const selectionValue: SelectionValue = {
    nodeIds: selectedNodeIds,
    groupIds: selectedGroupIds
  }
  world.set(WORKSPACE, Selection, selectionValue, {
    allowPersisted: false,
    validateSchema: false
  })

  const workspaceBag = getWorkspacePersistedBag(graph, false)
  syncPersistedBagComponents(
    world,
    WORKSPACE,
    workspaceBag,
    persistedWorkspaceTokens
  )
}

/**
 * Synchronizes a live LiteGraph `LGraph` or plain-JS mock graph into `EcsWorld`.
 *
 * Diffs cleanly against prior `EcsWorld` state so `added()`, `changed()`, and
 * `removed()` fire ONLY for entities/components that actually changed on this tick.
 */
export function syncGraphToWorld(
  graph: EcsHostGraphLike,
  world: EcsWorld,
  registries: EcsRegistries,
  opts?: SyncGraphOptions
): SyncGraphResult {
  if (opts?.advanceTick !== false) {
    world.beginTick()
  }

  const migrationAttempts = getMigrationAttempts(world)
  const registeredComponents = registries.listComponents()
  const persistedNodeTokens = registeredComponents.filter(
    ({ token }) => token.target === 'node' && token.persist
  )
  const persistedGroupTokens = registeredComponents.filter(
    ({ token }) => token.target === 'group' && token.persist
  )
  const persistedWorkspaceTokens = registeredComponents.filter(
    ({ token }) => token.target === 'workspace' && token.persist
  )

  const links = syncLinksToWorld(graph, world)

  const selectedNodeIdsFromService = opts?.services?.getSelectedNodeIds?.()
  const selectedNodeSet = selectedNodeIdsFromService
    ? new Set<NodeId>(selectedNodeIdsFromService)
    : undefined

  const { liveNodeIds, selectedNodeIds, boundsByNode, migratedCount } =
    syncNodesToWorld({
      graph,
      world,
      registries,
      links,
      persistedNodeTokens,
      migrationAttempts,
      selectedNodeSet
    })

  const selectedGroupIdsFromService = opts?.services?.getSelectedGroupIds?.()
  const selectedGroupSet = selectedGroupIdsFromService
    ? new Set<GroupId>(selectedGroupIdsFromService)
    : undefined

  const selectedGroupIds = syncGroupsToWorld({
    graph,
    world,
    liveNodeIds,
    boundsByNode,
    persistedGroupTokens,
    selectedGroupSet
  })

  syncSelectionAndWorkspaceToWorld(
    graph,
    world,
    selectedNodeIds,
    selectedGroupIds,
    persistedWorkspaceTokens
  )

  return {
    tick: world.tick,
    nodeCount: world.nodes.size,
    groupCount: world.groups.size,
    linkCount: world.links.size,
    migratedComponents: migratedCount
  }
}

// ---------------------------------------------------------------------------
// 2. Direct Persisted Component Writes (`load` / `edit` ctx.set())
// ---------------------------------------------------------------------------

/**
 * Persists direct `ctx.set(entity, persistedToken, value)` writes performed
 * during `load` or `edit` phases onto `node.properties.__extEcs` or
 * `graph.extra.__extEcs`.
 */
export function applyDirectPersistedWritesToGraph(
  graph: EcsHostGraphLike,
  entries: readonly ChangedPersistedEntry[],
  removedEntries?: readonly RemovedPersistedEntry[]
): number {
  let written = 0

  for (const entry of entries) {
    if (
      writePersistedValueToHost(
        graph,
        entry.entity,
        entry.componentId,
        entry.value
      )
    ) {
      written += 1
    }
  }

  if (removedEntries) {
    for (const removed of removedEntries) {
      if (
        writePersistedValueToHost(
          graph,
          removed.entity,
          removed.componentId,
          undefined
        )
      ) {
        written += 1
      }
    }
  }

  return written
}

// ---------------------------------------------------------------------------
// 3. Structural Rollback Snapshot Helpers (for Mock & Live Graphs)
// ---------------------------------------------------------------------------

interface NodeStateSnapshot {
  readonly title?: string
  readonly pos?: number[]
  readonly size?: number[]
  readonly mode?: number | NodeExecutionMode
  readonly color?: string | null
  readonly bgcolor?: string | null
  readonly flags?: { pinned?: boolean; collapsed?: boolean }
  readonly widgets?: {
    readonly widget: EcsHostWidgetLike
    readonly value: unknown
  }[]
  readonly inputs?: EcsHostInputSlotLike[]
  readonly outputs?: EcsHostOutputSlotLike[]
  readonly properties?: Record<string, unknown>
}

interface GroupStateSnapshot {
  readonly title: string
  readonly pos?: number[]
  readonly size?: number[]
  readonly color?: string | null
  readonly _nodes?: readonly EcsHostNodeLike[]
}

interface LinksSnapshot {
  readonly linksKind: 'none' | 'map' | 'array' | 'record'
  readonly linksEntries?: [number | string, EcsHostLinkLike][]
  readonly linksArray?: EcsHostLinkLike[]
}

interface FallbackGraphSnapshot extends LinksSnapshot {
  readonly nodes: EcsHostNodeLike[]
  readonly nodeStates: Map<EcsHostNodeLike, NodeStateSnapshot>
  readonly groups?: EcsHostGroupLike[]
  readonly groupStates: Map<EcsHostGroupLike, GroupStateSnapshot>
  readonly extra?: Record<string, unknown>
}

function captureNodeStateSnapshot(node: EcsHostNodeLike): NodeStateSnapshot {
  return {
    title: node.title,
    pos: node.pos ? Array.from(node.pos) : undefined,
    size: node.size ? Array.from(node.size) : undefined,
    mode: node.mode,
    color: node.color,
    bgcolor: node.bgcolor,
    flags: node.flags ? { ...node.flags } : undefined,
    widgets: node.widgets?.map((w) => ({
      widget: w,
      value: cloneJsonSafe(w.value)
    })),
    inputs: node.inputs?.map((slot) => ({ ...slot })),
    outputs: node.outputs?.map((slot) => ({
      ...slot,
      links: slot.links ? [...slot.links] : slot.links
    })),
    properties: node.properties ? cloneJsonSafe(node.properties) : undefined
  }
}

function captureGroupStateSnapshot(
  group: EcsHostGroupLike
): GroupStateSnapshot {
  return {
    title: group.title,
    pos: group.pos ? Array.from(group.pos) : undefined,
    size: group.size ? Array.from(group.size) : undefined,
    color: group.color,
    _nodes: group._nodes ? [...group._nodes] : undefined
  }
}

function captureLinksSnapshot(
  links: EcsHostLinksCollection | undefined
): LinksSnapshot {
  if (links instanceof Map) {
    return {
      linksKind: 'map',
      linksEntries: [...links.entries()].map(([k, v]) => [k, { ...v }])
    }
  }
  if (Array.isArray(links)) {
    return {
      linksKind: 'array',
      linksArray: links.map((l) => ({ ...l }))
    }
  }
  if (links && isPlainRecord(links)) {
    return {
      linksKind: 'record',
      linksEntries: Object.entries(links)
        .filter((entry): entry is [string, EcsHostLinkLike] => entry[1] != null)
        .map(([k, v]) => [k, { ...v }])
    }
  }
  return { linksKind: 'none' }
}

function captureFallbackSnapshot(
  graph: EcsHostGraphLike
): FallbackGraphSnapshot {
  const nodeStates = new Map<EcsHostNodeLike, NodeStateSnapshot>()
  for (const node of graph.nodes) {
    nodeStates.set(node, captureNodeStateSnapshot(node))
  }

  const groupStates = new Map<EcsHostGroupLike, GroupStateSnapshot>()
  for (const group of graph.groups ?? []) {
    groupStates.set(group, captureGroupStateSnapshot(group))
  }

  return {
    nodes: [...graph.nodes],
    nodeStates,
    groups: graph.groups ? [...graph.groups] : undefined,
    groupStates,
    ...captureLinksSnapshot(graph.links),
    extra: graph.extra ? cloneJsonSafe(graph.extra) : undefined
  }
}

function restoreNodeStateSnapshot(
  node: EcsHostNodeLike,
  state: NodeStateSnapshot
): void {
  node.title = state.title
  if (state.pos) node.pos = [...state.pos]
  if (state.size) node.size = [...state.size]
  node.mode = state.mode
  node.color = state.color
  node.bgcolor = state.bgcolor
  if (state.flags !== undefined) node.flags = { ...state.flags }
  if (state.widgets) {
    node.widgets = state.widgets.map(({ widget, value }) => {
      widget.value = value
      return widget
    })
  }
  if (state.inputs) node.inputs = state.inputs
  if (state.outputs) node.outputs = state.outputs
  if (state.properties !== undefined) node.properties = state.properties
}

function restoreGroupStateSnapshot(
  group: EcsHostGroupLike,
  state: GroupStateSnapshot
): void {
  group.title = state.title
  if (state.pos) group.pos = [...state.pos]
  if (state.size) group.size = [...state.size]
  group.color = state.color
  if (state._nodes) group._nodes = state._nodes
}

function restoreMapLinksSnapshot(
  links: EcsHostLinksCollection | undefined,
  entries: readonly [number | string, EcsHostLinkLike][] | undefined
): void {
  if (!(links instanceof Map) || !entries) return
  const target = links as Map<number | string, EcsHostLinkLike>
  target.clear()
  for (const [k, v] of entries) {
    target.set(k, v)
  }
}

function restoreArrayLinksSnapshot(
  links: EcsHostLinksCollection | undefined,
  items: readonly EcsHostLinkLike[] | undefined
): void {
  if (!Array.isArray(links) || !items) return
  const mutableLinks = links as EcsHostLinkLike[]
  mutableLinks.splice(0, mutableLinks.length, ...items)
}

function restoreRecordLinksSnapshot(
  links: EcsHostLinksCollection | undefined,
  entries: readonly [number | string, EcsHostLinkLike][] | undefined
): void {
  if (!links || !isPlainRecord(links) || !entries) return
  for (const key of Object.keys(links)) {
    delete links[key]
  }
  for (const [k, v] of entries) {
    links[String(k)] = v
  }
}

function restoreLinksSnapshot(
  graph: EcsHostGraphLike,
  snap: LinksSnapshot
): void {
  switch (snap.linksKind) {
    case 'map':
      restoreMapLinksSnapshot(graph.links, snap.linksEntries)
      break
    case 'array':
      restoreArrayLinksSnapshot(graph.links, snap.linksArray)
      break
    case 'record':
      restoreRecordLinksSnapshot(graph.links, snap.linksEntries)
      break
    case 'none':
      break
  }
}

function restoreFallbackSnapshot(
  graph: EcsHostGraphLike,
  snap: FallbackGraphSnapshot
): void {
  if (Array.isArray(graph.nodes)) {
    const mutableNodes = graph.nodes as EcsHostNodeLike[]
    mutableNodes.splice(0, mutableNodes.length, ...snap.nodes)
  }
  for (const [node, state] of snap.nodeStates) {
    restoreNodeStateSnapshot(node, state)
  }

  if (snap.groups && Array.isArray(graph.groups)) {
    const mutableGroups = graph.groups as EcsHostGroupLike[]
    mutableGroups.splice(0, mutableGroups.length, ...snap.groups)
  }
  for (const [group, state] of snap.groupStates) {
    restoreGroupStateSnapshot(group, state)
  }

  restoreLinksSnapshot(graph, snap)

  if (snap.extra !== undefined) {
    graph.extra = snap.extra
  }
}

// ---------------------------------------------------------------------------
// 4. Atomic Command Buffer Flush (`DeferredCommandOp[] -> Host Graph`)
// ---------------------------------------------------------------------------

function isUiOnlyOp(op: DeferredCommandOp): boolean {
  return (
    op.type === 'notify' ||
    op.type === 'openDialog' ||
    op.type === 'queuePrompt' ||
    op.type === 'centerOn' ||
    op.type === 'selectNodes'
  )
}

function resolveSlotIndex(
  slots: readonly { readonly name: string }[] | undefined,
  slotRef: number | string
): number {
  if (typeof slotRef === 'number') return slotRef
  if (!slots) return -1
  return slots.findIndex((s) => s.name === slotRef)
}

function insertLinkIntoCollection(
  graph: EcsHostGraphLike,
  linkId: number,
  link: EcsHostLinkLike
): void {
  if (graph.links instanceof Map) {
    ;(graph.links as Map<number | string, EcsHostLinkLike>).set(linkId, link)
  } else if (Array.isArray(graph.links)) {
    ;(graph.links as EcsHostLinkLike[]).push(link)
  } else if (graph.links && isPlainRecord(graph.links)) {
    ;(graph.links as Record<string, EcsHostLinkLike>)[String(linkId)] = link
  } else {
    graph.links = new Map<number | string, EcsHostLinkLike>([[linkId, link]])
  }
}

function attachLinkToNodeSlots(
  fromNode: EcsHostNodeLike,
  fromSlot: number,
  toNode: EcsHostNodeLike,
  toSlot: number,
  linkId: number
): void {
  const outSlot = fromNode.outputs?.[fromSlot]
  if (outSlot) {
    outSlot.links = [...(outSlot.links ?? []), linkId]
  }
  const inSlot = toNode.inputs?.[toSlot]
  if (inSlot) {
    inSlot.link = linkId
  }
}

function addLinkToMockGraph(
  graph: EcsHostGraphLike,
  fromNode: EcsHostNodeLike,
  fromSlot: number,
  toNode: EcsHostNodeLike,
  toSlot: number
): void {
  const linkId = computeNextMockLinkId(graph)
  const link: EcsHostLinkLike = {
    id: linkId,
    origin_id: fromNode.id,
    origin_slot: fromSlot,
    target_id: toNode.id,
    target_slot: toSlot,
    type: fromNode.outputs?.[fromSlot]?.type ?? '*'
  }
  insertLinkIntoCollection(graph, linkId, link)
  attachLinkToNodeSlots(fromNode, fromSlot, toNode, toSlot, linkId)
}

function deleteLinkFromMap(
  mutableMap: Map<number | string, EcsHostLinkLike>,
  matches: (id: number | string) => boolean
): EcsHostLinkLike | undefined {
  for (const [key, link] of mutableMap) {
    if (matches(key) || matches(link.id)) {
      mutableMap.delete(key)
      return link
    }
  }
  return undefined
}

function deleteLinkFromRecord(
  record: Record<string, EcsHostLinkLike | undefined>,
  matches: (id: number | string) => boolean
): EcsHostLinkLike | undefined {
  for (const [key, link] of Object.entries(record)) {
    if (link && (matches(key) || matches(link.id))) {
      delete record[key]
      return link
    }
  }
  return undefined
}

function deleteLinkFromCollection(
  links: EcsHostLinksCollection | undefined,
  matches: (id: number | string) => boolean
): EcsHostLinkLike | undefined {
  if (links instanceof Map) {
    return deleteLinkFromMap(
      links as Map<number | string, EcsHostLinkLike>,
      matches
    )
  }
  if (Array.isArray(links)) {
    const mutableLinks = links as EcsHostLinkLike[]
    const idx = mutableLinks.findIndex((l) => matches(l.id))
    if (idx === -1) return undefined
    const [removed] = mutableLinks.splice(idx, 1)
    return removed
  }
  if (links && isPlainRecord(links)) {
    return deleteLinkFromRecord(links, matches)
  }
  return undefined
}

function detachLinkFromOutputs(
  origin: EcsHostNodeLike | undefined,
  matches: (id: number | string) => boolean
): void {
  for (const outSlot of origin?.outputs ?? []) {
    if (outSlot.links) {
      outSlot.links = outSlot.links.filter((id) => !matches(id))
    }
  }
}

function detachLinkFromInputs(
  target: EcsHostNodeLike | undefined,
  matches: (id: number | string) => boolean
): void {
  for (const inSlot of target?.inputs ?? []) {
    if (inSlot.link != null && matches(inSlot.link)) {
      inSlot.link = null
    }
  }
}

function detachLinkFromNodeSlots(
  graph: EcsHostGraphLike,
  removedLink: EcsHostLinkLike,
  matches: (id: number | string) => boolean
): void {
  detachLinkFromOutputs(
    findHostNode(graph, String(removedLink.origin_id) as NodeId),
    matches
  )
  detachLinkFromInputs(
    findHostNode(graph, String(removedLink.target_id) as NodeId),
    matches
  )
}

function removeLinkFromMockGraph(
  graph: EcsHostGraphLike,
  linkId: LinkId
): void {
  const matches = (id: number | string) => String(id) === linkId
  const removedLink = deleteLinkFromCollection(graph.links, matches)
  if (removedLink) {
    detachLinkFromNodeSlots(graph, removedLink, matches)
  }
}

interface GraphOpContext {
  readonly graph: EcsHostGraphLike
  readonly world: EcsWorld
  readonly resolvedNodes: Map<string, NodeId>
  readonly resolvedGroups: Map<string, GroupId>
  readonly services?: EcsHostServices
  resolveNode(ref: string): NodeId
  resolveGroup(ref: GroupId): GroupId
}

function applyWidgetsPatchToNode(
  node: EcsHostNodeLike,
  patch: Readonly<Record<string, WidgetValue>>,
  services?: EcsHostServices
): void {
  const isPlainMockNode = typeof node.computeSize !== 'function'
  for (const [name, value] of Object.entries(patch)) {
    if (services?.setWidgetValue?.(node, name, value)) continue
    const existing = node.widgets?.find((w) => w.name === name)
    if (existing) {
      existing.value = value
      existing.callback?.(value)
    } else if (isPlainMockNode) {
      if (!node.widgets) node.widgets = []
      node.widgets.push({ name, type: inferWidgetType(value), value })
    }
  }
}

function createHostNodeForSpawn(
  graph: EcsHostGraphLike,
  op: Extract<DeferredCommandOp, { type: 'spawnNode' }>,
  services?: EcsHostServices
): EcsHostNodeLike {
  const node = services?.createNode?.(op.nodeType, {
    title: op.title,
    position: op.position
  })
  if (node) {
    if (op.title !== undefined) node.title = op.title
    if (op.position) node.pos = [op.position[0], op.position[1]]
    return node
  }
  return {
    id: computeNextMockNodeId(graph),
    type: op.nodeType,
    title: op.title ?? op.nodeType,
    pos: op.position ? [op.position[0], op.position[1]] : [0, 0],
    size: [200, 100],
    mode: LITEGRAPH_MODE_ALWAYS,
    widgets: [],
    inputs: [],
    outputs: [],
    properties: {}
  }
}

function applySpawnNodeOp(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'spawnNode' }>
): boolean {
  const node = createHostNodeForSpawn(ctx.graph, op, ctx.services)
  if (typeof ctx.graph.add === 'function') {
    ctx.graph.add(node)
  } else if (Array.isArray(ctx.graph.nodes)) {
    ;(ctx.graph.nodes as EcsHostNodeLike[]).push(node)
  }
  if (op.widgets) {
    applyWidgetsPatchToNode(node, op.widgets, ctx.services)
  }
  ctx.resolvedNodes.set(op.pendingId, getHostNodeId(node))
  return true
}

function removeNodeLinksFromMockGraph(
  graph: EcsHostGraphLike,
  targetId: NodeId
): void {
  for (const link of iterateGraphLinks(graph)) {
    if (
      String(link.origin_id) === targetId ||
      String(link.target_id) === targetId
    ) {
      removeLinkFromMockGraph(graph, String(link.id) as LinkId)
    }
  }
}

function applyRemoveNodeOp(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'removeNode' }>
): boolean {
  const targetId = ctx.resolveNode(op.nodeId)
  const node = findHostNode(ctx.graph, targetId)
  if (!node) return false
  if (typeof ctx.graph.remove === 'function') {
    ctx.graph.remove(node)
  } else if (Array.isArray(ctx.graph.nodes)) {
    const mutableNodes = ctx.graph.nodes as EcsHostNodeLike[]
    const idx = mutableNodes.indexOf(node)
    if (idx !== -1) mutableNodes.splice(idx, 1)
    removeNodeLinksFromMockGraph(ctx.graph, targetId)
  }
  return true
}

function applySetWidgetsOp(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'setWidgets' }>
): boolean {
  const node = findHostNode(ctx.graph, ctx.resolveNode(op.nodeId))
  if (!node) return false
  applyWidgetsPatchToNode(node, op.patch, ctx.services)
  return true
}

function applyAddInputOp(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'addInput' }>
): boolean {
  const node = findHostNode(ctx.graph, ctx.resolveNode(op.nodeId))
  if (!node) return false
  if (typeof node.addInput === 'function') {
    node.addInput(
      op.slot.name,
      op.slot.type,
      op.slot.label ? { label: op.slot.label } : undefined
    )
    return true
  }
  if (!node.inputs) node.inputs = []
  node.inputs.push({
    name: op.slot.name,
    type: op.slot.type,
    ...(op.slot.label ? { label: op.slot.label } : {}),
    link: null
  })
  return true
}

function applyRemoveInputOp(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'removeInput' }>
): boolean {
  const node = findHostNode(ctx.graph, ctx.resolveNode(op.nodeId))
  if (!node?.inputs) return false
  const idx = node.inputs.findIndex((slot) => slot.name === op.slotName)
  if (idx === -1) return false
  if (typeof node.removeInput === 'function') {
    node.removeInput(idx)
  } else {
    node.inputs.splice(idx, 1)
  }
  return true
}

function applyAddOutputOp(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'addOutput' }>
): boolean {
  const node = findHostNode(ctx.graph, ctx.resolveNode(op.nodeId))
  if (!node) return false
  if (typeof node.addOutput === 'function') {
    node.addOutput(
      op.slot.name,
      op.slot.type,
      op.slot.label ? { label: op.slot.label } : undefined
    )
    return true
  }
  if (!node.outputs) node.outputs = []
  node.outputs.push({
    name: op.slot.name,
    type: op.slot.type,
    ...(op.slot.label ? { label: op.slot.label } : {}),
    links: []
  })
  return true
}

function applyRemoveOutputOp(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'removeOutput' }>
): boolean {
  const node = findHostNode(ctx.graph, ctx.resolveNode(op.nodeId))
  if (!node?.outputs) return false
  const idx = node.outputs.findIndex((slot) => slot.name === op.slotName)
  if (idx === -1) return false
  if (typeof node.removeOutput === 'function') {
    node.removeOutput(idx)
  } else {
    node.outputs.splice(idx, 1)
  }
  return true
}

function applyConnectOp(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'connect' }>
): boolean {
  const fromNode = findHostNode(ctx.graph, ctx.resolveNode(op.from.nodeId))
  const toNode = findHostNode(ctx.graph, ctx.resolveNode(op.to.nodeId))
  if (!fromNode || !toNode) return false
  const fromIndex = resolveSlotIndex(fromNode.outputs, op.from.slot)
  const toIndex = resolveSlotIndex(toNode.inputs, op.to.slot)
  if (fromIndex < 0 || toIndex < 0) return false
  if (typeof fromNode.connect === 'function') {
    fromNode.connect(fromIndex, toNode, toIndex)
  } else {
    addLinkToMockGraph(ctx.graph, fromNode, fromIndex, toNode, toIndex)
  }
  return true
}

function applyDisconnectOp(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'disconnect' }>
): boolean {
  if (typeof ctx.graph.removeLink === 'function') {
    const numeric = Number(op.linkId)
    const key: number | string =
      Number.isFinite(numeric) && String(numeric) === op.linkId
        ? numeric
        : op.linkId
    ctx.graph.removeLink(key)
  } else {
    removeLinkFromMockGraph(ctx.graph, op.linkId)
  }
  return true
}

function applySetModeOp(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'setMode' }>
): boolean {
  const targetId = ctx.resolveNode(op.nodeId)
  const node = findHostNode(ctx.graph, targetId)
  if (!node) return false
  node.mode = toHostMode(op.mode)
  ctx.world.set(targetId, NodeMode, op.mode, { allowPersisted: true })
  return true
}

function applySetNodeTitleOp(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'setNodeTitle' }>
): boolean {
  const node = findHostNode(ctx.graph, ctx.resolveNode(op.nodeId))
  if (!node) return false
  node.title = op.title
  return true
}

function applySetNodePositionOp(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'setNodePosition' }>
): boolean {
  const node = findHostNode(ctx.graph, ctx.resolveNode(op.nodeId))
  if (!node) return false
  node.pos = [op.x, op.y]
  return true
}

function applySetNodeSizeOp(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'setNodeSize' }>
): boolean {
  const node = findHostNode(ctx.graph, ctx.resolveNode(op.nodeId))
  if (!node) return false
  if (typeof node.setSize === 'function') {
    node.setSize([op.width, op.height])
  } else {
    node.size = [op.width, op.height]
  }
  return true
}

function applySetNodeColorsOp(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'setNodeColors' }>
): boolean {
  const node = findHostNode(ctx.graph, ctx.resolveNode(op.nodeId))
  if (!node) return false
  if (op.colors.color !== undefined) {
    node.color = op.colors.color ?? ''
  }
  if (op.colors.bgcolor !== undefined) {
    node.bgcolor = op.colors.bgcolor ?? ''
  }
  return true
}

function applyNodePinnedFlag(node: EcsHostNodeLike, pinned: boolean): void {
  if (typeof node.pin === 'function') {
    node.pin(pinned)
    return
  }
  if (!node.flags) node.flags = {}
  node.flags.pinned = pinned ? true : undefined
}

function applyNodeCollapsedFlag(
  node: EcsHostNodeLike,
  collapsed: boolean
): void {
  const currentlyCollapsed = Boolean(node.flags?.collapsed ?? node.collapsed)
  if (currentlyCollapsed === collapsed) return
  if (typeof node.collapse === 'function') {
    node.collapse(true)
    return
  }
  if (!node.flags) node.flags = {}
  node.flags.collapsed = collapsed ? true : undefined
}

function applySetNodeMetaOp(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'setNodeMeta' }>
): boolean {
  const node = findHostNode(ctx.graph, ctx.resolveNode(op.nodeId))
  if (!node) return false
  if (op.patch.title !== undefined) node.title = op.patch.title
  if (op.patch.color !== undefined) node.color = op.patch.color ?? ''
  if (op.patch.bgcolor !== undefined) node.bgcolor = op.patch.bgcolor ?? ''
  if (op.patch.pinned !== undefined) {
    applyNodePinnedFlag(node, op.patch.pinned)
  }
  if (op.patch.collapsed !== undefined) {
    applyNodeCollapsedFlag(node, op.patch.collapsed)
  }
  return true
}

function resolveComponentEntity(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'setComponent' }>
): EntityId {
  if (op.token.target === 'node') return ctx.resolveNode(op.entity)
  if (op.token.target === 'group') return ctx.resolveGroup(op.entity as GroupId)
  return WORKSPACE
}

function applyComponentOp(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'setComponent' }>
): boolean {
  const resolvedEntity = resolveComponentEntity(ctx, op)
  ctx.world.set(
    resolvedEntity as never,
    op.token as ComponentToken<unknown, boolean, 'node'>,
    op.value,
    { allowPersisted: true }
  )
  if (op.token.persist) {
    writePersistedValueToHost(
      ctx.graph,
      resolvedEntity,
      op.token.id,
      op.value,
      op.token.target
    )
  }
  return false
}

function applyDeleteLegacyPropertyOp(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'deleteLegacyProperty' }>
): boolean {
  const node = findHostNode(ctx.graph, ctx.resolveNode(op.nodeId))
  if (!node?.properties || op.key === EXT_ECS_STORAGE_KEY) return false
  delete node.properties[op.key]
  return false
}

function applySpawnGroupOp(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'spawnGroup' }>
): boolean {
  const group: EcsHostGroupLike = ctx.services?.createGroup?.({
    title: op.title,
    x: op.x,
    y: op.y,
    width: op.width,
    height: op.height,
    color: op.color
  }) ?? {
    id: computeNextMockGroupId(ctx.graph),
    title: op.title,
    pos: [op.x, op.y],
    size: [op.width, op.height],
    color: op.color,
    _nodes: []
  }
  if (typeof ctx.graph.add === 'function') {
    ctx.graph.add(group)
  } else {
    if (!ctx.graph.groups) ctx.graph.groups = []
    ;(ctx.graph.groups as EcsHostGroupLike[]).push(group)
  }
  ctx.resolvedGroups.set(op.groupId, getHostGroupId(group))
  return true
}

function collectDirectGroupChildren(
  group: EcsHostGroupLike
): EcsHostNodeLike[] {
  const childrenSource = group.children ?? group._children
  if (childrenSource) {
    const nodes: EcsHostNodeLike[] = []
    for (const child of childrenSource) {
      if (isHostNodeLike(child)) nodes.push(child)
    }
    if (nodes.length > 0) return nodes
  }
  return group._nodes ? [...group._nodes] : []
}

function collectWorldGroupMemberNodes(
  ctx: GraphOpContext,
  groupId: GroupId
): EcsHostNodeLike[] {
  const nodes: EcsHostNodeLike[] = []
  const worldMembers = ctx.world.get(groupId, GroupMembers)
  for (const nodeId of worldMembers?.nodeIds ?? []) {
    const found = findHostNode(ctx.graph, nodeId)
    if (found) nodes.push(found)
  }
  return nodes
}

function collectFitGroupMemberNodes(
  ctx: GraphOpContext,
  groupId: GroupId,
  group: EcsHostGroupLike
): EcsHostNodeLike[] {
  const direct = collectDirectGroupChildren(group)
  return direct.length > 0 ? direct : collectWorldGroupMemberNodes(ctx, groupId)
}

function computeNodesBoundingBox(nodes: readonly EcsHostNodeLike[]): {
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
} {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const node of nodes) {
    const [x, y] = readPair(node.pos, 0, 0)
    const [w, h] = readPair(node.size, 200, 100)
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x + w)
    maxY = Math.max(maxY, y + h)
  }
  return { minX, minY, maxX, maxY }
}

function applyFitGroupOp(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'fitGroup' }>
): boolean {
  const groupId = ctx.resolveGroup(op.groupId)
  const group = findHostGroup(ctx.graph, groupId)
  if (!group) return false

  const memberNodes = collectFitGroupMemberNodes(ctx, groupId, group)
  if (memberNodes.length === 0) return false

  const padding = op.padding ?? 20
  const { minX, minY, maxX, maxY } = computeNodesBoundingBox(memberNodes)
  group.pos = [minX - padding, minY - padding]
  group.size = [maxX - minX + padding * 2, maxY - minY + padding * 2]
  group.recomputeInsideNodes?.()
  return true
}

function applySetGroupNodesOp(
  ctx: GraphOpContext,
  op: Extract<DeferredCommandOp, { type: 'setGroupNodes' }>
): boolean {
  const groupId = ctx.resolveGroup(op.groupId)
  const group = findHostGroup(ctx.graph, groupId)
  if (!group) return false
  const targetNodes: EcsHostNodeLike[] = []
  for (const rawId of op.nodeIds) {
    const found = findHostNode(ctx.graph, ctx.resolveNode(rawId))
    if (found) targetNodes.push(found)
  }
  group._nodes = targetNodes
  if (group._children instanceof Set) {
    group._children.clear()
    for (const node of targetNodes) {
      group._children.add(node)
    }
  }
  return true
}

function applyNoopUiOp(): boolean {
  return false
}

type GraphOpHandlerMap = {
  readonly [K in DeferredCommandOp['type']]: (
    ctx: GraphOpContext,
    op: Extract<DeferredCommandOp, { type: K }>
  ) => boolean
}

const GRAPH_OP_HANDLERS: GraphOpHandlerMap = {
  spawnNode: applySpawnNodeOp,
  removeNode: applyRemoveNodeOp,
  setWidgets: applySetWidgetsOp,
  addInput: applyAddInputOp,
  removeInput: applyRemoveInputOp,
  addOutput: applyAddOutputOp,
  removeOutput: applyRemoveOutputOp,
  connect: applyConnectOp,
  disconnect: applyDisconnectOp,
  setMode: applySetModeOp,
  setNodeTitle: applySetNodeTitleOp,
  setNodePosition: applySetNodePositionOp,
  setNodeSize: applySetNodeSizeOp,
  setNodeColors: applySetNodeColorsOp,
  setNodeMeta: applySetNodeMetaOp,
  setComponent: applyComponentOp,
  deleteLegacyProperty: applyDeleteLegacyPropertyOp,
  spawnGroup: applySpawnGroupOp,
  fitGroup: applyFitGroupOp,
  setGroupNodes: applySetGroupNodesOp,
  centerOn: applyNoopUiOp,
  selectNodes: applyNoopUiOp,
  notify: applyNoopUiOp,
  openDialog: applyNoopUiOp,
  queuePrompt: applyNoopUiOp
}

function applySingleGraphOp(
  ctx: GraphOpContext,
  op: DeferredCommandOp
): boolean {
  const handler = GRAPH_OP_HANDLERS[op.type] as (
    context: GraphOpContext,
    commandOp: DeferredCommandOp
  ) => boolean
  return handler(ctx, op)
}

export interface ApplyCommandBufferOptions {
  /** Undo transaction label (defaults to `'ECS Extension Edit'`). */
  readonly label?: string
  /** Optional coalesce key forwarded to `services.runUndoTransaction`. */
  readonly coalesceKey?: string
  /** When `false`, skips `services.runUndoTransaction` (used during Phase 1 `load`). */
  readonly recordUndo?: boolean
}

interface GraphRollbackState {
  readonly serializedSnapshot?: unknown
  readonly fallbackSnapshot?: FallbackGraphSnapshot
}

function partitionCommandOps(
  ops: readonly DeferredCommandOp[],
  explicitCoalesceKey?: string
): {
  readonly graphOps: DeferredCommandOp[]
  readonly uiOps: DeferredCommandOp[]
  readonly inferredCoalesceKey?: string
} {
  const graphOps: DeferredCommandOp[] = []
  const uiOps: DeferredCommandOp[] = []
  let inferredCoalesceKey = explicitCoalesceKey

  for (const op of ops) {
    if (isUiOnlyOp(op)) {
      uiOps.push(op)
      continue
    }
    graphOps.push(op)
    if (
      inferredCoalesceKey === undefined &&
      op.type === 'setWidgets' &&
      op.coalesceKey
    ) {
      inferredCoalesceKey = op.coalesceKey
    }
  }
  return { graphOps, uiOps, inferredCoalesceKey }
}

function captureGraphRollbackState(
  graph: EcsHostGraphLike
): GraphRollbackState {
  const canSerializeRestore =
    typeof graph.serialize === 'function' &&
    typeof graph.configure === 'function'
  try {
    if (canSerializeRestore) {
      return { serializedSnapshot: graph.serialize?.() }
    }
    return { fallbackSnapshot: captureFallbackSnapshot(graph) }
  } catch {
    return { fallbackSnapshot: captureFallbackSnapshot(graph) }
  }
}

function restoreGraphRollbackState(
  graph: EcsHostGraphLike,
  rollbackState: GraphRollbackState
): void {
  try {
    if (
      rollbackState.serializedSnapshot !== undefined &&
      typeof graph.configure === 'function'
    ) {
      graph.configure(rollbackState.serializedSnapshot)
    } else if (rollbackState.fallbackSnapshot) {
      restoreFallbackSnapshot(graph, rollbackState.fallbackSnapshot)
    }
  } catch {
    // Best-effort rollback completed.
  }
}

function runGraphOpList(
  ctx: GraphOpContext,
  graphOps: readonly DeferredCommandOp[]
): boolean {
  let changedAnyVisual = false
  for (const op of graphOps) {
    if (applySingleGraphOp(ctx, op)) changedAnyVisual = true
  }
  return changedAnyVisual
}

function runWithOptionalUndo(
  services: EcsHostServices | undefined,
  execute: () => boolean,
  opts?: ApplyCommandBufferOptions,
  inferredCoalesceKey?: string
): boolean {
  const runUndo = services?.runUndoTransaction
  if (opts?.recordUndo === false || typeof runUndo !== 'function') {
    return execute()
  }
  return runUndo(
    opts?.label ?? 'ECS Extension Edit',
    execute,
    inferredCoalesceKey ? { coalesceKey: inferredCoalesceKey } : undefined
  )
}

function executeGraphOpsAtomically(
  ctx: GraphOpContext,
  graphOps: readonly DeferredCommandOp[],
  opts?: ApplyCommandBufferOptions,
  inferredCoalesceKey?: string
):
  | { readonly ok: true; readonly visualChanged: boolean }
  | { readonly ok: false; readonly message: string } {
  const rollbackState = captureGraphRollbackState(ctx.graph)
  try {
    const visualChanged = runWithOptionalUndo(
      ctx.services,
      () => runGraphOpList(ctx, graphOps),
      opts,
      inferredCoalesceKey
    )
    return { ok: true, visualChanged }
  } catch (error) {
    restoreGraphRollbackState(ctx.graph, rollbackState)
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error)
    }
  }
}

function applySelectNodesUiOp(
  graph: EcsHostGraphLike,
  resolvedIds: readonly NodeId[],
  services?: EcsHostServices
): void {
  if (services?.selectNodes) {
    services.selectNodes(resolvedIds)
    return
  }
  const selectedSet = new Set<NodeId>(resolvedIds)
  for (const node of graph.nodes) {
    node.selected = selectedSet.has(getHostNodeId(node))
  }
}

function forwardQueuePromptUiOp(
  targetNodeIds: readonly NodeId[] | undefined,
  resolvedNodes: ReadonlyMap<string, NodeId>,
  services?: EcsHostServices
): void {
  const resolvedTargets = targetNodeIds?.map(
    (id) => resolvedNodes.get(id) ?? id
  )
  void services?.queuePrompt?.(
    resolvedTargets ? { targetNodeIds: resolvedTargets } : undefined
  )
}

function forwardViewportUiOp(
  op: DeferredCommandOp,
  graph: EcsHostGraphLike,
  resolvedNodes: ReadonlyMap<string, NodeId>,
  services?: EcsHostServices
): void {
  if (op.type === 'centerOn') {
    const targetId = resolvedNodes.get(op.nodeId) ?? (op.nodeId as NodeId)
    services?.centerOnNode?.(targetId)
  } else if (op.type === 'selectNodes') {
    const resolvedIds = op.nodeIds.map(
      (id) => resolvedNodes.get(id) ?? (id as NodeId)
    )
    applySelectNodesUiOp(graph, resolvedIds, services)
  }
}

function forwardSingleUiOp(
  op: DeferredCommandOp,
  graph: EcsHostGraphLike,
  resolvedNodes: ReadonlyMap<string, NodeId>,
  services?: EcsHostServices
): void {
  if (op.type === 'notify') {
    services?.notify?.(op.message)
    return
  }
  if (op.type === 'openDialog') {
    services?.openDialog?.(op.spec)
    return
  }
  if (op.type === 'queuePrompt') {
    forwardQueuePromptUiOp(op.targetNodeIds, resolvedNodes, services)
    return
  }
  forwardViewportUiOp(op, graph, resolvedNodes, services)
}

function forwardUiOpsToServices(
  uiOps: readonly DeferredCommandOp[],
  graph: EcsHostGraphLike,
  resolvedNodes: ReadonlyMap<string, NodeId>,
  services?: EcsHostServices
): void {
  for (const op of uiOps) {
    forwardSingleUiOp(op, graph, resolvedNodes, services)
  }
}

function mapToRecord<V>(map: ReadonlyMap<string, V>): Record<string, V> {
  const record: Record<string, V> = {}
  for (const [key, value] of map) {
    record[key] = value
  }
  return record
}

/**
 * Preflights and atomically flushes deferred ECS command ops onto the host graph
 * inside a single undo transaction. Guarantees zero partial writes on validation
 * failure or unexpected mid-apply host errors.
 */
export function applyCommandBufferToGraph(
  graph: EcsHostGraphLike,
  world: EcsWorld,
  ops: readonly DeferredCommandOp[],
  services?: EcsHostServices,
  opts?: ApplyCommandBufferOptions
): ApplyCommandBufferResult {
  if (ops.length === 0) {
    return {
      ok: true,
      applied: 0,
      visualChanged: false,
      resolvedNodeIds: {},
      resolvedGroupIds: {}
    }
  }

  const validation = validateCommandBuffer(world, ops)
  if (!validation.ok) {
    return {
      ok: false,
      code: validation.code,
      message: validation.message,
      applied: 0
    }
  }

  const { graphOps, uiOps, inferredCoalesceKey } = partitionCommandOps(
    ops,
    opts?.coalesceKey
  )
  const resolvedNodes = new Map<string, NodeId>()
  const resolvedGroups = new Map<string, GroupId>()
  const ctx: GraphOpContext = {
    graph,
    world,
    resolvedNodes,
    resolvedGroups,
    services,
    resolveNode: (ref) => resolvedNodes.get(ref) ?? (ref as NodeId),
    resolveGroup: (ref) => resolvedGroups.get(ref) ?? ref
  }

  let visualChanged = false
  if (graphOps.length > 0) {
    const execResult = executeGraphOpsAtomically(
      ctx,
      graphOps,
      opts,
      inferredCoalesceKey
    )
    if (!execResult.ok) {
      return {
        ok: false,
        code: 'host_apply_error',
        message: execResult.message,
        applied: 0
      }
    }
    visualChanged = execResult.visualChanged
  }

  if (visualChanged) {
    graph.setDirtyCanvas?.(true, true)
  }
  forwardUiOpsToServices(uiOps, graph, resolvedNodes, services)

  return {
    ok: true,
    applied: ops.length,
    visualChanged,
    resolvedNodeIds: mapToRecord(resolvedNodes),
    resolvedGroupIds: mapToRecord(resolvedGroups)
  }
}

export function clearMigrationTrackingForWorld(world: EcsWorld): void {
  migrationAttemptedByWorld.delete(world)
}

export function isGraphMutatingOp(op: DeferredCommandOp): boolean {
  return !isUiOnlyOp(op)
}
