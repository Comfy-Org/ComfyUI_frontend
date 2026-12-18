import type {
  ExtApiHost,
  HostCommitEvent,
  HostDocumentBackend
} from '@/platform/extApi/host'
import { createExtensionRuntime } from '@/platform/extApi/runtime'
import type { ExtensionRuntime } from '@/platform/extApi/runtime'
import { buildSlotRecords, resolveSlotRef } from '@/platform/extApi/slotRef'
import type {
  CommitSource,
  ComponentTarget,
  DocumentInfo,
  DocumentLifecyclePhase,
  DocumentUid,
  ExecutionStartEvent,
  GraphOp,
  GraphScopeId,
  GroupId,
  GroupRecord,
  JsonValue,
  LinkId,
  LinkRecord,
  NodeDefInfo,
  NodeExecutedEvent,
  NodeExecutingEvent,
  NodeId,
  NodeMode,
  NodeRecord,
  NodeStatusOverlay,
  PackId,
  SettingDefinition,
  SlotId,
  SlotRecord,
  SlotSide,
  ThemeTokens,
  WidgetBinding,
  WidgetId
} from '@/platform/extApi/types'

const DEFAULT_THEME: ThemeTokens = {
  surface: '#18181b',
  surfaceHover: '#27272a',
  border: '#3f3f46',
  text: '#f4f4f5',
  textMuted: '#a1a1aa',
  accent: '#3b82f6'
}

interface MutableSlot {
  name: string
  type: string
  isConnected: boolean
  isWidgetInput: boolean
}

interface MutableWidget {
  name: string
  type: string
  value: JsonValue
  label?: string
  disabled: boolean
  hidden: boolean
}

interface MutableNode {
  id: NodeId
  graphId: GraphScopeId
  type: string
  title: string
  mode: NodeMode
  collapsed: boolean
  pinned: boolean
  color: string | undefined
  bgColor: string | undefined
  position: { x: number; y: number }
  size: { width: number; height: number }
  inputs: MutableSlot[]
  outputs: MutableSlot[]
  widgets: MutableWidget[]
}

interface TestNodeInput {
  readonly id: string
  readonly type: string
  readonly title?: string
  readonly graphId?: GraphScopeId
  readonly mode?: NodeMode
  readonly collapsed?: boolean
  readonly pinned?: boolean
  readonly color?: string
  readonly bgColor?: string
  readonly position?: { readonly x: number; readonly y: number }
  readonly size?: { readonly width: number; readonly height: number }
  readonly inputs?: readonly {
    readonly name: string
    readonly type: string
    readonly isConnected?: boolean
    readonly isWidgetInput?: boolean
  }[]
  readonly outputs?: readonly {
    readonly name: string
    readonly type: string
    readonly isConnected?: boolean
  }[]
  readonly widgets?: readonly {
    readonly name: string
    readonly type?: string
    readonly value: JsonValue
    readonly label?: string
  }[]
  readonly legacyProperties?: Readonly<Record<string, unknown>>
}

interface TestDocumentOptions {
  readonly uid?: DocumentUid
  readonly name?: string
  readonly path?: string
  readonly rootGraphId?: GraphScopeId
  readonly subgraphs?: readonly {
    readonly id: GraphScopeId
    readonly name: string
  }[]
  readonly nodes?: readonly TestNodeInput[]
  readonly groups?: readonly GroupRecord[]
  readonly links?: readonly LinkRecord[]
  readonly selection?: readonly NodeId[]
  readonly defs?: ReadonlyMap<string, NodeDefInfo>
}

interface TestDocumentState {
  readonly docUid: DocumentUid
  readonly rootGraphId: GraphScopeId
  readonly nodes: Map<NodeId, MutableNode>
  readonly groups: GroupRecord[]
  readonly links: LinkRecord[]
  readonly legacyFields: Map<string, Record<string, unknown>>
  readonly persistedComponents: Map<string, JsonValue>
  readonly statuses: Map<NodeId, Map<PackId, NodeStatusOverlay>>
  readonly progress: Map<NodeId, Map<PackId, number>>
  readonly defs: ReadonlyMap<string, NodeDefInfo>
  selection: NodeId[]
  isOpen: boolean
  isShared: boolean
  nextNodeSeq: number
  nextLinkSeq: number
  undoSteps: number
  rawUndoCalls: number
  lastCoalesceKey: string | undefined
  readonly coalesceKeys: (string | undefined)[]
}

function toMutableSlots(
  raw:
    | readonly {
        readonly name: string
        readonly type: string
        readonly isConnected?: boolean
        readonly isWidgetInput?: boolean
      }[]
    | undefined
): MutableSlot[] {
  return (raw ?? []).map((s) => ({
    name: s.name,
    type: s.type,
    isConnected: s.isConnected ?? false,
    isWidgetInput: s.isWidgetInput ?? false
  }))
}

function toMutableWidgets(raw: TestNodeInput['widgets']): MutableWidget[] {
  return (raw ?? []).map((w) => ({
    name: w.name,
    type: w.type ?? 'text',
    value: w.value,
    label: w.label,
    disabled: false,
    hidden: false
  }))
}

function toMutableNode(
  input: TestNodeInput,
  defaultGraphId: GraphScopeId
): MutableNode {
  return {
    id: input.id as NodeId,
    graphId: input.graphId ?? defaultGraphId,
    type: input.type,
    title: input.title ?? input.type,
    mode: input.mode ?? 'always',
    collapsed: input.collapsed ?? false,
    pinned: input.pinned ?? false,
    color: input.color,
    bgColor: input.bgColor,
    position: input.position ? { ...input.position } : { x: 0, y: 0 },
    size: input.size ? { ...input.size } : { width: 220, height: 120 },
    inputs: toMutableSlots(input.inputs),
    outputs: toMutableSlots(input.outputs),
    widgets: toMutableWidgets(input.widgets)
  }
}

/** Slot records as a fake host gives them, with ids made from the node id, side and index. */
export function fakeSlotRecords(
  nodeId: NodeId,
  side: SlotSide,
  raw: Parameters<typeof buildSlotRecords>[0]
): readonly SlotRecord[] {
  return buildSlotRecords(raw).map((shape) => ({
    ...shape,
    id: `${nodeId}:${side}:${shape.index}` as SlotId,
    nodeId,
    side
  }))
}

function widgetValueOf(
  node: NodeRecord | undefined,
  name: string
): JsonValue | undefined {
  return node?.widgets.find((w) => w.name === name)?.value
}

function toNodeRecord(node: MutableNode): NodeRecord {
  return {
    id: node.id,
    savedId: node.id,
    graphId: node.graphId,
    type: node.type,
    title: node.title,
    mode: node.mode,
    collapsed: node.collapsed,
    pinned: node.pinned,
    color: node.color,
    bgColor: node.bgColor,
    position: { ...node.position },
    size: { ...node.size },
    inputs: fakeSlotRecords(node.id, 'input', node.inputs),
    outputs: fakeSlotRecords(node.id, 'output', node.outputs),
    widgets: node.widgets.map((w) => ({
      id: `${node.id}:${w.name}` as WidgetId,
      nodeId: node.id,
      name: w.name,
      type: w.type,
      label: w.label,
      value: w.value,
      disabled: w.disabled,
      hidden: w.hidden
    }))
  }
}

function resolveId(
  id: string,
  resolvedNodes: ReadonlyMap<string, NodeId>
): NodeId {
  return resolvedNodes.get(id) ?? (id as NodeId)
}

function applyNodeStyleFields(
  node: MutableNode,
  op: Extract<GraphOp, { readonly op: 'setNodeFields' }>
): void {
  if (op.color !== undefined) node.color = op.color ?? undefined
  if (op.bgColor !== undefined) node.bgColor = op.bgColor ?? undefined
}

function applyNodeFieldOp(
  state: TestDocumentState,
  op: Extract<GraphOp, { readonly op: 'setNodeFields' }>,
  resolvedNodes: ReadonlyMap<string, NodeId>
): void {
  const node = state.nodes.get(resolveId(op.nodeId, resolvedNodes))
  if (!node) return
  if (op.title !== undefined) node.title = op.title
  if (op.mode !== undefined) node.mode = op.mode
  if (op.collapsed !== undefined) node.collapsed = op.collapsed
  if (op.pinned !== undefined) node.pinned = op.pinned
  applyNodeStyleFields(node, op)
}

function applySlotMutationOp(
  state: TestDocumentState,
  op: Extract<
    GraphOp,
    { readonly op: 'addInput' | 'removeInput' | 'addOutput' | 'removeOutput' }
  >,
  resolvedNodes: ReadonlyMap<string, NodeId>
): void {
  const node = state.nodes.get(resolveId(op.nodeId, resolvedNodes))
  if (!node) return
  if (op.op === 'addInput') {
    node.inputs.push({
      name: op.name,
      type: op.type,
      isConnected: false,
      isWidgetInput: false
    })
    return
  }
  if (op.op === 'addOutput') {
    node.outputs.push({
      name: op.name,
      type: op.type,
      isConnected: false,
      isWidgetInput: false
    })
    return
  }
  const list = op.op === 'removeInput' ? node.inputs : node.outputs
  const resolved = resolveSlotRef(buildSlotRecords(list), op.slot)
  if (resolved.ok) list.splice(resolved.slot.index, 1)
}

function markSlotConnection(
  slots: MutableSlot[] | undefined,
  ref: Parameters<typeof resolveSlotRef>[1],
  connected: boolean
): string | undefined {
  if (!slots) return undefined
  const resolved = resolveSlotRef(buildSlotRecords(slots), ref)
  if (!resolved.ok) return undefined
  slots[resolved.slot.index].isConnected = connected
  return resolved.slot.type
}

function applyConnectOp(
  state: TestDocumentState,
  op: Extract<GraphOp, { readonly op: 'connect' }>,
  resolvedNodes: ReadonlyMap<string, NodeId>
): void {
  const srcId = resolveId(op.source.nodeId, resolvedNodes)
  const dstId = resolveId(op.target.nodeId, resolvedNodes)
  const slotType = markSlotConnection(
    state.nodes.get(srcId)?.outputs,
    op.source.slot,
    true
  )
  markSlotConnection(state.nodes.get(dstId)?.inputs, op.target.slot, true)
  state.links.push({
    id: `l:${state.nextLinkSeq++}` as LinkId,
    graphId: state.rootGraphId,
    source: { nodeId: srcId, slot: op.source.slot },
    target: { nodeId: dstId, slot: op.target.slot },
    type: slotType ?? '*',
    isFloating: false
  })
}

function applyDisconnectOp(
  state: TestDocumentState,
  op: Extract<GraphOp, { readonly op: 'disconnect' }>,
  resolvedNodes: ReadonlyMap<string, NodeId>
): void {
  if (op.linkId !== undefined) {
    const idx = state.links.findIndex((l) => l.id === op.linkId)
    if (idx !== -1) state.links.splice(idx, 1)
    return
  }
  if (!op.target) return
  const targetId = resolveId(op.target.nodeId, resolvedNodes)
  markSlotConnection(state.nodes.get(targetId)?.inputs, op.target.slot, false)
}

function applyGroupOp(
  state: TestDocumentState,
  op: Extract<
    GraphOp,
    { readonly op: 'addGroup' | 'removeGroup' | 'setGroupBounds' }
  >
): void {
  if (op.op === 'addGroup') {
    state.groups.push({
      id: `grp:${state.groups.length + 1}` as GroupId,
      graphId: op.graphId ?? state.rootGraphId,
      title: op.title,
      color: op.color,
      bounds: { ...op.bounds },
      nodeIds: []
    })
    return
  }
  const idx = state.groups.findIndex((g) => g.id === op.groupId)
  if (idx === -1) return
  if (op.op === 'removeGroup') {
    state.groups.splice(idx, 1)
    return
  }
  const cur = state.groups[idx]
  state.groups[idx] = {
    ...cur,
    bounds: { ...op.bounds },
    title: op.title ?? cur.title,
    color: op.color === null ? undefined : (op.color ?? cur.color)
  }
}

function applyWidgetValuesOp(
  state: TestDocumentState,
  op: Extract<GraphOp, { readonly op: 'setWidgetValues' }>,
  resolvedNodes: ReadonlyMap<string, NodeId>
): void {
  const node = state.nodes.get(resolveId(op.nodeId, resolvedNodes))
  if (!node) return
  for (const [name, value] of Object.entries(op.values)) {
    const widget = node.widgets.find((w) => w.name === name)
    if (widget) {
      widget.value = value
    } else {
      node.widgets.push({
        name,
        type: typeof value === 'number' ? 'number' : 'text',
        value,
        disabled: false,
        hidden: false
      })
    }
  }
}

function applyMoveOrResizeOp(
  state: TestDocumentState,
  op: Extract<GraphOp, { readonly op: 'moveNodes' | 'resizeNodes' }>,
  resolvedNodes: ReadonlyMap<string, NodeId>
): void {
  if (op.op === 'moveNodes') {
    for (const move of op.moves) {
      const node = state.nodes.get(resolveId(move.nodeId, resolvedNodes))
      if (node) node.position = { ...move.position }
    }
    return
  }
  for (const resize of op.resizes) {
    const node = state.nodes.get(resolveId(resize.nodeId, resolvedNodes))
    if (node) node.size = { ...resize.size }
  }
}

function applyDeleteLegacyOp(
  state: TestDocumentState,
  op: Extract<GraphOp, { readonly op: 'deleteLegacyProperty' }>,
  resolvedNodes: ReadonlyMap<string, NodeId>
): void {
  const targetId = resolveId(op.nodeId, resolvedNodes)
  const fields = state.legacyFields.get(`node:${targetId}`)
  if (!fields) return
  delete fields[op.key]
  if (Object.keys(fields).length === 0) {
    state.legacyFields.delete(`node:${targetId}`)
  }
}

type TestOpApplierMap = {
  [K in Exclude<GraphOp['op'], 'addNode'>]: (
    state: TestDocumentState,
    op: Extract<GraphOp, { readonly op: K }>,
    resolvedNodes: ReadonlyMap<string, NodeId>
  ) => void
}

const TEST_OP_APPLIERS: TestOpApplierMap = {
  removeNode: (state, op, resolvedNodes) => {
    state.nodes.delete(resolveId(op.nodeId, resolvedNodes))
  },
  setNodeFields: applyNodeFieldOp,
  moveNodes: applyMoveOrResizeOp,
  resizeNodes: applyMoveOrResizeOp,
  setWidgetValues: applyWidgetValuesOp,
  addInput: applySlotMutationOp,
  removeInput: applySlotMutationOp,
  addOutput: applySlotMutationOp,
  removeOutput: applySlotMutationOp,
  connect: applyConnectOp,
  disconnect: applyDisconnectOp,
  addGroup: (state, op) => applyGroupOp(state, op),
  removeGroup: (state, op) => applyGroupOp(state, op),
  setGroupBounds: (state, op) => applyGroupOp(state, op),
  deleteLegacyProperty: applyDeleteLegacyOp,
  setComponent: () => {},
  setProperty: () => {},
  removeWidget: () => {},
  setWidgetOptions: () => {},
  patchSlot: () => {}
}

function applyTestGraphOp(
  state: TestDocumentState,
  op: Exclude<GraphOp, { readonly op: 'addNode' }>,
  resolvedNodes: ReadonlyMap<string, NodeId>
): void {
  const applier = TEST_OP_APPLIERS[op.op] as (
    docState: TestDocumentState,
    operation: Exclude<GraphOp, { readonly op: 'addNode' }>,
    resolved: ReadonlyMap<string, NodeId>
  ) => void
  applier(state, op, resolvedNodes)
}

function createNodeFromDef(
  state: TestDocumentState,
  op: Extract<GraphOp, { readonly op: 'addNode' }>
): NodeId {
  const def = state.defs.get(op.type)
  const id = `n:${state.nextNodeSeq++}` as NodeId
  state.nodes.set(
    id,
    toMutableNode(
      {
        id,
        graphId: op.graphId ?? state.rootGraphId,
        type: op.type,
        title: op.title ?? def?.title ?? op.type,
        position: op.position,
        inputs: def?.inputs,
        outputs: def?.outputs
      },
      state.rootGraphId
    )
  )
  return id
}

function setPackEntry<T>(
  byNode: Map<NodeId, Map<PackId, T>>,
  nodeId: NodeId,
  packId: PackId,
  value: T | null
): void {
  const byPack = byNode.get(nodeId) ?? new Map<PackId, T>()
  if (value === null) byPack.delete(packId)
  else byPack.set(packId, value)
  if (byPack.size > 0) byNode.set(nodeId, byPack)
  else byNode.delete(nodeId)
}

/**
 * Creates a lightweight in-memory `HostDocumentBackend` with full undo coalescing,
 * legacy property storage, and component persistence for pack unit tests.
 */
export function createTestDocument(options: TestDocumentOptions = {}) {
  const docUid = options.uid ?? ('doc:test' as DocumentUid)
  const rootGraphId = options.rootGraphId ?? ('graph:root' as GraphScopeId)
  const subgraphs = [...(options.subgraphs ?? [])]
  const commitListeners = new Set<(event: HostCommitEvent) => void>()
  let version = 1

  const state: TestDocumentState = {
    docUid,
    rootGraphId,
    nodes: new Map(),
    groups: [...(options.groups ?? [])],
    links: [...(options.links ?? [])],
    legacyFields: new Map(),
    persistedComponents: new Map(),
    statuses: new Map(),
    progress: new Map(),
    defs: options.defs ?? new Map(),
    selection: [...(options.selection ?? [])],
    isOpen: true,
    isShared: false,
    nextNodeSeq: 100,
    nextLinkSeq: 1,
    undoSteps: 0,
    rawUndoCalls: 0,
    lastCoalesceKey: undefined,
    coalesceKeys: []
  }

  for (const input of options.nodes ?? []) {
    const node = toMutableNode(input, rootGraphId)
    state.nodes.set(node.id, node)
    if (input.legacyProperties) {
      state.legacyFields.set(`node:${node.id}`, { ...input.legacyProperties })
    }
  }

  const info: DocumentInfo = {
    uid: docUid,
    name: options.name ?? 'test.json',
    path: options.path ?? 'workflows/test.json',
    rootGraphId
  }

  const backend: HostDocumentBackend = {
    info,
    isOpen: () => state.isOpen,
    isSharedDoc: () => state.isShared,
    activeGraphId: () => rootGraphId,
    subgraphs: () => [...subgraphs],
    getNode(nodeId) {
      const found = state.nodes.get(nodeId)
      return found ? toNodeRecord(found) : undefined
    },
    getAllNodes: () => [...state.nodes.values()].map(toNodeRecord),
    getLinks: () => [...state.links],
    getGroups: (graphId) =>
      graphId
        ? state.groups.filter((g) => g.graphId === graphId)
        : [...state.groups],
    getSelection: () => [...state.selection],
    select(nodeIds) {
      state.selection = [...nodeIds]
      return true
    },
    setStatus: (packId, nodeId, status) =>
      setPackEntry(state.statuses, nodeId, packId, status),
    setProgress: (packId, nodeId, fraction) =>
      setPackEntry(state.progress, nodeId, packId, fraction),
    snapshot: () => ({ nodes: state.nodes.size, links: state.links.length }),
    readPersistedComponent: (target, targetId, key) =>
      state.persistedComponents.get(`${target}:${targetId}:${key}`),
    writePersistedComponent(target, targetId, key, value) {
      const k = `${target}:${targetId}:${key}`
      if (value === undefined) state.persistedComponents.delete(k)
      else state.persistedComponents.set(k, value)
      return true
    },
    readLegacyFields(target, targetId) {
      const fields = state.legacyFields.get(`${target}:${targetId}`)
      return fields ? { ...fields } : undefined
    },
    runUndoStep(fn, stepOptions) {
      state.rawUndoCalls += 1
      const key = stepOptions?.coalesceKey
      state.coalesceKeys.push(key)
      const coalesced = Boolean(key) && key === state.lastCoalesceKey
      if (!coalesced) {
        state.undoSteps += 1
      }
      state.lastCoalesceKey = key
      return fn()
    },
    createNode(op) {
      return { ok: true, nodeId: createNodeFromDef(state, op) }
    },
    applyOp(op, resolvedNodes) {
      applyTestGraphOp(state, op, resolvedNodes)
      return undefined
    },
    onCommit(listener) {
      commitListeners.add(listener)
      return () => commitListeners.delete(listener)
    }
  }

  return {
    uid: docUid,
    rootGraphId,
    info,
    backend,
    get undoSteps() {
      return state.undoSteps
    },
    get rawUndoCalls() {
      return state.rawUndoCalls
    },
    coalesceKeys: state.coalesceKeys,
    /** Each pack's status on the node, in the order the packs first set one. */
    statusesOf: (nodeId: NodeId) => [
      ...(state.statuses.get(nodeId)?.values() ?? [])
    ],
    /** Each pack's progress on the node, in the order the packs first set one. */
    progressOf: (nodeId: NodeId) => [
      ...(state.progress.get(nodeId)?.values() ?? [])
    ],
    setSharedDoc(shared: boolean) {
      state.isShared = shared
    },
    setOpen(open: boolean) {
      state.isOpen = open
    },
    setLegacyFields(
      target: ComponentTarget,
      targetId: string,
      fields: Record<string, unknown>
    ) {
      state.legacyFields.set(`${target}:${targetId}`, { ...fields })
    },
    getLegacyFields(target: ComponentTarget, targetId: string) {
      return state.legacyFields.get(`${target}:${targetId}`)
    },
    getPersistedComponent(
      target: ComponentTarget,
      targetId: string,
      key: string
    ) {
      return state.persistedComponents.get(`${target}:${targetId}:${key}`)
    },
    emitCommit(source: CommitSource, ops: readonly GraphOp[] = []) {
      version++
      for (const listener of commitListeners) {
        listener({
          documentUid: docUid,
          version,
          source,
          ops,
          addedNodeIds: [],
          changedNodeIds: [],
          removedNodeIds: [],
          changedWidgets: [],
          changedLinks: [],
          pass: 1
        })
      }
    }
  }
}

interface TestExtApiHostOptions {
  readonly nodes?: readonly TestNodeInput[]
  readonly defs?: readonly NodeDefInfo[]
  readonly groups?: readonly GroupRecord[]
  readonly selection?: readonly NodeId[]
  readonly settings?: Readonly<Record<string, JsonValue>>
  readonly storage?: Readonly<Record<string, string>>
  readonly models?: Readonly<Record<string, readonly string[]>>
  readonly doc?: ReturnType<typeof createTestDocument>
}

function buildDefaultNodeDefs(
  nodes: readonly TestNodeInput[],
  explicit: readonly NodeDefInfo[]
): Map<string, NodeDefInfo> {
  const defs = new Map<string, NodeDefInfo>()
  for (const def of explicit) defs.set(def.type, def)
  for (const node of nodes) {
    if (defs.has(node.type)) continue
    defs.set(node.type, {
      type: node.type,
      title: node.title ?? node.type,
      category: 'test',
      description: '',
      isOutputNode: false,
      inputs: (node.inputs ?? []).map((i) => ({
        name: i.name,
        type: i.type,
        options: {}
      })),
      outputs: (node.outputs ?? []).map((o) => ({
        name: o.name,
        type: o.type
      }))
    })
  }
  return defs
}

/**
 * Official lightweight in-memory test harness for Proposal H (`@comfyorg/ext`).
 * Lets pack authors unit-test real extensions in ~15 lines with a real
 * `ExtensionRuntime` + `HostDocumentBackend`.
 */
export function createTestExtApiHost(options: TestExtApiHostOptions = {}) {
  const defs = buildDefaultNodeDefs(options.nodes ?? [], options.defs ?? [])
  const doc =
    options.doc ??
    createTestDocument({
      nodes: options.nodes,
      groups: options.groups,
      selection: options.selection,
      defs
    })

  const lifecycleListeners = new Set<
    (event: {
      readonly phase: DocumentLifecyclePhase
      readonly doc: DocumentInfo
    }) => void
  >()
  const executionStartListeners = new Set<
    (event: ExecutionStartEvent) => void
  >()
  const executingListeners = new Set<(event: NodeExecutingEvent) => void>()
  const executedListeners = new Set<(event: NodeExecutedEvent) => void>()
  const previewListeners = new Set<
    (event: {
      readonly docUid: DocumentUid
      readonly nodeId: NodeId
      readonly blob: Blob
    }) => void
  >()
  const settingListeners = new Map<
    string,
    Set<(value: JsonValue | undefined, previous: JsonValue | undefined) => void>
  >()
  const backendListeners = new Map<string, Set<(payload: JsonValue) => void>>()

  const settingsMap = new Map<string, JsonValue>(
    Object.entries(options.settings ?? {})
  )
  const storageFiles = new Map<string, string>(
    Object.entries(options.storage ?? {})
  )
  const modelsByFolder = new Map<string, readonly string[]>(
    Object.entries(options.models ?? {})
  )
  const declaredSettings = new Map<string, SettingDefinition>()
  const commands = new Map<string, () => void | Promise<void>>()
  const failures: { packId: PackId; area: string; error: unknown }[] = []
  const deprecations: { packId: PackId; feature: string; detail: string }[] = []
  const notifications: {
    severity?: string
    summary: string
    detail?: string
  }[] = []

  function fireSettingChange(
    id: string,
    next: JsonValue | undefined,
    prev: JsonValue | undefined
  ): void {
    const set = settingListeners.get(id)
    if (!set) return
    for (const listener of set) listener(next, prev)
  }

  const host: ExtApiHost = {
    documents: {
      active: () => doc.backend,
      get: (uid) => (uid === doc.uid ? doc.backend : undefined),
      all: () => [doc.info],
      open: async () => doc.uid,
      onLifecycle(listener) {
        lifecycleListeners.add(listener)
        return () => lifecycleListeners.delete(listener)
      },
      onCommit: (listener) => doc.backend.onCommit(listener)
    },
    defs: {
      get: (type) => defs.get(type),
      has: (type) => defs.has(type),
      isNodeType: (type) => defs.has(type),
      all: () => [...defs.values()],
      isTypeCompatible: (a, b) => a === b || a === '*' || b === '*',
      refresh: async () => true,
      onRefreshed: () => () => {}
    },
    queue: {
      run: async () => true,
      interrupt: async () => {},
      pending: () => 0,
      onAfterRun: () => () => {},
      onRejected: () => () => {},
      onPendingChanged: () => () => {},
      onExecutionStart(listener) {
        executionStartListeners.add(listener)
        return () => executionStartListeners.delete(listener)
      },
      onNodeExecuting(listener) {
        executingListeners.add(listener)
        return () => executingListeners.delete(listener)
      },
      onNodeExecuted(listener) {
        executedListeners.add(listener)
        return () => executedListeners.delete(listener)
      },
      onNodePreview(listener) {
        previewListeners.add(listener)
        return () => previewListeners.delete(listener)
      }
    },
    ui: {
      addSidebarTab: () => () => {},
      addBottomPanel: () => () => {},
      addTopBarBadge: () => ({ update: () => {}, remove: () => {} }),
      addActionBarButton: () => ({ remove: () => {} }),
      openDialog: () => ({ close: () => {} }),
      prompt: async () => undefined,
      notify(opts) {
        notifications.push({
          severity: opts.severity,
          summary: opts.summary,
          detail: opts.detail
        })
      }
    },
    commands: {
      register(_packId, cmd) {
        commands.set(cmd.id, () => cmd.run())
        return () => commands.delete(cmd.id)
      },
      async run(id) {
        const fn = commands.get(id)
        if (!fn) return false
        await fn()
        return true
      }
    },
    settings: {
      declare(_packId, def) {
        declaredSettings.set(def.id, def)
        if (!settingsMap.has(def.id)) {
          settingsMap.set(def.id, def.defaultValue)
        }
      },
      get: (id) => settingsMap.get(id),
      async set(id, value) {
        const prev = settingsMap.get(id)
        settingsMap.set(id, value)
        fireSettingChange(id, value, prev)
      },
      onChange(id, listener) {
        let set = settingListeners.get(id)
        if (!set) {
          set = new Set()
          settingListeners.set(id, set)
        }
        set.add(listener)
        return () => set.delete(listener)
      }
    },
    storage: {
      get: async (scopedPath) => storageFiles.get(scopedPath),
      set: async (scopedPath, text) => {
        storageFiles.set(scopedPath, text)
        return true
      },
      remove: async (scopedPath) => storageFiles.delete(scopedPath),
      list: async (scopedFolder) =>
        [...storageFiles.keys()].filter((k) => k.startsWith(`${scopedFolder}/`))
    },
    backend: {
      url: (route) => `/api/${route.replace(/^\//, '')}`,
      assetUrl: (route) => `/view?filename=${route}`,
      fetch: async () => new Response('{}'),
      on(event, listener) {
        let set = backendListeners.get(event)
        if (!set) {
          set = new Set()
          backendListeners.set(event, set)
        }
        set.add(listener)
        return () => set.delete(listener)
      },
      getApiVersion: async () => undefined,
      hasFeature: async () => false
    },
    models: {
      list: async (folder) => modelsByFolder.get(folder) ?? []
    },
    assets: {
      async upload(_blob, opts) {
        return {
          name: opts.filename,
          subfolder: opts.subfolder ?? '',
          type: opts.type,
          url: `/view?filename=${opts.filename}&type=${opts.type}`
        }
      }
    },
    reportDeprecation(packId, feature, detail) {
      deprecations.push({ packId, feature, detail })
    },
    reportFailure(packId, area, error) {
      failures.push({ packId, area, error })
    }
  }

  const runtime: ExtensionRuntime = createExtensionRuntime(host)

  function createWidgetBinding(
    nodeId: NodeId,
    widgetName: string,
    bindingOptions?: { readonly packId?: PackId }
  ): WidgetBinding {
    const listeners = new Set<(next: JsonValue | undefined) => void>()
    return {
      documentUid: doc.uid,
      nodeId,
      widgetId: `${nodeId}:${widgetName}` as WidgetId,
      name: widgetName,
      options: {},
      theme: DEFAULT_THEME,
      get ephemeral() {
        return bindingOptions?.packId
          ? runtime.getEphemeralWriter(bindingOptions.packId, doc.uid)
          : undefined
      },
      getValue: () => widgetValueOf(doc.backend.getNode(nodeId), widgetName),
      getSiblingValue: (sibling) =>
        widgetValueOf(doc.backend.getNode(nodeId), sibling),
      setValue(value, setOptions) {
        const reader = runtime.getActiveDocumentReader()
        if (!reader) return false
        const res = reader.edit((tx) => {
          tx.node(nodeId).widgets({ [widgetName]: value })
        }, setOptions)
        if (!res.ok) return false
        for (const listener of listeners) listener(value)
        return true
      },
      onChange(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      onThemeChange: () => () => {}
    }
  }

  return {
    host,
    runtime,
    doc,
    failures,
    deprecations,
    notifications,
    settingsMap,
    storageFiles,
    async setSetting(id: string, value: JsonValue): Promise<void> {
      await host.settings.set(id, value)
    },
    emitExecutionStart(promptId?: string): void {
      const event: ExecutionStartEvent = { docUid: doc.uid, promptId }
      for (const listener of executionStartListeners) listener(event)
    },
    emitNodeExecuting(
      nodeId: NodeId,
      extra?: { readonly nodeType?: string; readonly at?: number }
    ): void {
      const event: NodeExecutingEvent = {
        docUid: doc.uid,
        nodeId,
        nodeType: extra?.nodeType ?? doc.backend.getNode(nodeId)?.type,
        at: extra?.at ?? Date.now()
      }
      for (const listener of executingListeners) listener(event)
    },
    emitNodeExecuted(
      nodeId: NodeId,
      output: Readonly<Record<string, JsonValue>> = {},
      extra?: { readonly nodeType?: string; readonly at?: number }
    ): void {
      const event: NodeExecutedEvent = {
        docUid: doc.uid,
        nodeId,
        nodeType: extra?.nodeType ?? doc.backend.getNode(nodeId)?.type,
        at: extra?.at ?? Date.now(),
        output
      }
      for (const listener of executedListeners) listener(event)
    },
    emitNodePreview(nodeId: NodeId): void {
      const event = { docUid: doc.uid, nodeId, blob: new Blob() }
      for (const listener of previewListeners) listener(event)
    },
    emitCommit(source: CommitSource, ops?: readonly GraphOp[]): void {
      doc.emitCommit(source, ops)
    },
    createWidgetBinding,
    dispose(): void {
      runtime.dispose()
    }
  }
}
