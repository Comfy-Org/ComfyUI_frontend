import type { ComponentsRegistry } from './components'
import { createEdit } from './edits'
import type { ExtApiHost, HostDocumentBackend } from './host'
import type { ExtensionRegistries } from './registries'
import { isSavableJsonValue, toFrozenSavable } from './schema'
import { buildSlotRecords, resolveSlotRef } from './slotRef'
import type {
  Bounds,
  CommitEvent,
  ComponentRef,
  ComponentTarget,
  DispatchFailureReason,
  DispatchResult,
  DocumentInfo,
  DocumentLifecyclePhase,
  DocumentReader,
  DocumentsService,
  DocumentUid,
  GraphOp,
  GraphScopeId,
  JsonValue,
  LocalCommitEvent,
  NodeId,
  NodeRecord,
  PackId,
  PendingNodeId,
  SlotRecord,
  Unsubscribe,
  WidgetId
} from './types'

/** Host re-entry cap for reactive `onLocalCommit` mutators (Overlap Rule 4). */
const MAX_LOCAL_COMMIT_PASSES = 4

interface PendingNodeInfo {
  readonly type: string
  readonly graphId: GraphScopeId
  readonly inputs: readonly SlotRecord[]
  readonly outputs: readonly SlotRecord[]
}

function isPendingNodeId(id: string): id is PendingNodeId {
  return id.startsWith('pending:')
}

interface ValidatedComponentWrite {
  readonly parsed: JsonValue | undefined
  readonly persist: boolean
  readonly target: ComponentTarget
}

interface PreflightFailure {
  readonly reason: DispatchFailureReason
  readonly message: string
}

interface PreflightContext {
  readonly backend: HostDocumentBackend
  readonly host: ExtApiHost
  readonly components: ComponentsRegistry
  readonly registries: ExtensionRegistries
  readonly reader: DocumentReader
  readonly shared: boolean
  readonly rootGraphId: GraphScopeId
  readonly activeGraphId: GraphScopeId
  readonly validSubgraphs: ReadonlySet<GraphScopeId>
  readonly existingGroupIds: ReadonlySet<string>
  readonly existingLinkIds: ReadonlySet<string>
  readonly pendingNodes: Map<string, PendingNodeInfo>
  readonly removedNodes: Set<string>
  readonly removedGroups: Set<string>
  readonly validatedComponents: Map<number, ValidatedComponentWrite>
}

function fail(
  failedIndex: number,
  reason: DispatchFailureReason,
  message: string
): DispatchResult {
  return { ok: false, failedIndex, reason, message }
}

function bindScopedUnsubscribe(
  signal: AbortSignal,
  subscribe: () => Unsubscribe
): Unsubscribe {
  if (signal.aborted) return () => {}
  const unsubscribe = subscribe()
  let active = true
  const stop = () => {
    if (!active) return
    active = false
    signal.removeEventListener('abort', stop)
    unsubscribe()
  }
  signal.addEventListener('abort', stop, { once: true })
  return stop
}

function resolvePreflightNode(
  ctx: PreflightContext,
  nodeIdOrTemp: string
): PendingNodeInfo | undefined {
  if (ctx.removedNodes.has(nodeIdOrTemp)) return undefined
  const pending = ctx.pendingNodes.get(nodeIdOrTemp)
  if (pending) return pending
  const existing = ctx.backend.getNode(nodeIdOrTemp as NodeId)
  if (!existing) return undefined
  return {
    type: existing.type,
    graphId: existing.graphId,
    inputs: existing.inputs,
    outputs: existing.outputs
  }
}

function requireEditableNode(
  ctx: PreflightContext,
  nodeId: string,
  opName: string
):
  | { readonly ok: true; readonly node: PendingNodeInfo }
  | { readonly ok: false; readonly failure: PreflightFailure } {
  const node = resolvePreflightNode(ctx, nodeId)
  if (!node) {
    return {
      ok: false,
      failure: {
        reason: 'entity_not_found',
        message: `Node "${nodeId}" not found`
      }
    }
  }
  if (ctx.shared && node.graphId !== ctx.rootGraphId) {
    return {
      ok: false,
      failure: {
        reason: 'unsupported_in_shared_doc',
        message: `Subgraph-interior ${opName} is not supported in a shared CRDT document`
      }
    }
  }
  return { ok: true, node }
}

function isAvailableTemporaryNodeId(
  ctx: PreflightContext,
  id: string
): boolean {
  return (
    id !== '' && !ctx.pendingNodes.has(id) && !ctx.backend.getNode(id as NodeId)
  )
}

function validateAddNode(
  ctx: PreflightContext,
  op: Extract<GraphOp, { readonly op: 'addNode' }>
): PreflightFailure | undefined {
  const targetGraph = op.graphId ?? ctx.activeGraphId
  if (!ctx.validSubgraphs.has(targetGraph)) {
    return {
      reason: 'entity_not_found',
      message: `Graph scope "${targetGraph}" not found`
    }
  }
  if (ctx.shared && targetGraph !== ctx.rootGraphId) {
    return {
      reason: 'unsupported_in_shared_doc',
      message:
        'Subgraph-interior addNode is not supported in a shared CRDT document'
    }
  }
  const def = ctx.host.defs.get(op.type)
  if (!def) {
    return {
      reason: 'unknown_node_type',
      message: `Unknown node type "${op.type}"`
    }
  }
  if (op.tempId !== undefined) {
    if (!isAvailableTemporaryNodeId(ctx, op.tempId)) {
      return {
        reason: 'invalid_edit',
        message:
          'Temporary node IDs must be nonempty and unique within the batch'
      }
    }
    ctx.pendingNodes.set(op.tempId, {
      type: def.type,
      graphId: targetGraph,
      inputs: buildSlotRecords(
        def.inputs.map((inp) => ({
          name: inp.name,
          type: inp.type,
          isWidgetInput: false,
          isConnected: false
        }))
      ),
      outputs: buildSlotRecords(
        def.outputs.map((out) => ({
          name: out.name,
          type: out.type,
          isWidgetInput: false,
          isConnected: false
        }))
      )
    })
  }
  return undefined
}

function validateRemoveNode(
  ctx: PreflightContext,
  op: Extract<GraphOp, { readonly op: 'removeNode' }>
): PreflightFailure | undefined {
  const check = requireEditableNode(ctx, op.nodeId, 'removeNode')
  if (!check.ok) return check.failure
  ctx.removedNodes.add(op.nodeId)
  return undefined
}

function validateSetNodeFields(
  ctx: PreflightContext,
  op: Extract<GraphOp, { readonly op: 'setNodeFields' }>
): PreflightFailure | undefined {
  const check = requireEditableNode(ctx, op.nodeId, 'setNodeFields')
  if (!check.ok) return check.failure
  if (ctx.shared && (op.color !== undefined || op.bgColor !== undefined)) {
    return {
      reason: 'unsupported_in_shared_doc',
      message:
        'color and bgColor edits are not supported in a shared CRDT document'
    }
  }
  return undefined
}

function validateNodeBatch(
  ctx: PreflightContext,
  nodeIds: readonly string[],
  opName: string
): PreflightFailure | undefined {
  for (const nodeId of nodeIds) {
    const check = requireEditableNode(ctx, nodeId, opName)
    if (!check.ok) return check.failure
  }
  return undefined
}

function validateConnect(
  ctx: PreflightContext,
  op: Extract<GraphOp, { readonly op: 'connect' }>
): PreflightFailure | undefined {
  const srcCheck = requireEditableNode(ctx, op.source.nodeId, 'connect')
  if (!srcCheck.ok) return srcCheck.failure
  const dstCheck = requireEditableNode(ctx, op.target.nodeId, 'connect')
  if (!dstCheck.ok) return dstCheck.failure

  const srcSlot = resolveSlotRef(srcCheck.node.outputs, op.source.slot)
  if (!srcSlot.ok) return { reason: srcSlot.reason, message: srcSlot.message }
  const dstSlot = resolveSlotRef(dstCheck.node.inputs, op.target.slot)
  if (!dstSlot.ok) return { reason: dstSlot.reason, message: dstSlot.message }

  if (!ctx.host.defs.isTypeCompatible(srcSlot.slot.type, dstSlot.slot.type)) {
    return {
      reason: 'incompatible_connection',
      message: `Output type "${srcSlot.slot.type}" is not compatible with input type "${dstSlot.slot.type}"`
    }
  }

  const allowed = ctx.registries.evaluateConnectionRules({
    doc: ctx.reader,
    source: {
      nodeId: op.source.nodeId as NodeId,
      type: srcCheck.node.type,
      slot: op.source.slot,
      slotType: srcSlot.slot.type
    },
    target: {
      nodeId: op.target.nodeId as NodeId,
      type: dstCheck.node.type,
      slot: op.target.slot,
      slotType: dstSlot.slot.type
    }
  })
  return allowed
    ? undefined
    : {
        reason: 'connection_vetoed',
        message: `Connection from "${op.source.nodeId}" to "${op.target.nodeId}" was vetoed`
      }
}

function validateDisconnect(
  ctx: PreflightContext,
  op: Extract<GraphOp, { readonly op: 'disconnect' }>
): PreflightFailure | undefined {
  if (op.linkId !== undefined) {
    return ctx.existingLinkIds.has(op.linkId)
      ? undefined
      : { reason: 'entity_not_found', message: `Link "${op.linkId}" not found` }
  }
  if (!op.target) {
    return {
      reason: 'entity_not_found',
      message: 'disconnect requires either linkId or target'
    }
  }
  const dst = resolvePreflightNode(ctx, op.target.nodeId)
  if (!dst) {
    return {
      reason: 'entity_not_found',
      message: `Target node "${op.target.nodeId}" not found`
    }
  }
  const slot = resolveSlotRef(dst.inputs, op.target.slot)
  return slot.ok ? undefined : { reason: slot.reason, message: slot.message }
}

function validateAddGroup(
  ctx: PreflightContext,
  op: Extract<GraphOp, { readonly op: 'addGroup' }>
): PreflightFailure | undefined {
  const targetGraph = op.graphId ?? ctx.backend.activeGraphId()
  if (!ctx.validSubgraphs.has(targetGraph)) {
    return {
      reason: 'entity_not_found',
      message: `Graph scope "${targetGraph}" not found`
    }
  }
  if (ctx.shared && targetGraph !== ctx.rootGraphId) {
    return {
      reason: 'unsupported_in_shared_doc',
      message:
        'Subgraph-interior addGroup is not supported in a shared CRDT document'
    }
  }
  return undefined
}

function validateExistingGroup(
  ctx: PreflightContext,
  groupId: string
): PreflightFailure | undefined {
  if (!ctx.existingGroupIds.has(groupId) || ctx.removedGroups.has(groupId)) {
    return {
      reason: 'entity_not_found',
      message: `Group "${groupId}" not found`
    }
  }
  return undefined
}

function validateSetComponent(
  ctx: PreflightContext,
  op: Extract<GraphOp, { readonly op: 'setComponent' }>,
  index: number
): PreflightFailure | undefined {
  if (ctx.shared) {
    return {
      reason: 'unsupported_in_shared_doc',
      message: 'setComponent is not yet supported in a shared CRDT document'
    }
  }
  const validation = ctx.components.validateWrite(op.componentKey, op.value)
  if (!validation.ok) {
    return { reason: 'invalid_component_value', message: validation.message }
  }
  if (validation.target === 'node' && !resolvePreflightNode(ctx, op.targetId)) {
    return {
      reason: 'entity_not_found',
      message: `Node "${op.targetId}" not found`
    }
  }
  if (
    validation.target === 'document' &&
    op.targetId !== ctx.backend.info.uid
  ) {
    return {
      reason: 'entity_not_found',
      message: `Document "${op.targetId}" does not match target document "${ctx.backend.info.uid}"`
    }
  }
  ctx.validatedComponents.set(index, {
    parsed: validation.parsed,
    persist: validation.persist,
    target: validation.target
  })
  return undefined
}

function validateDeleteLegacyProperty(
  ctx: PreflightContext,
  op: Extract<GraphOp, { readonly op: 'deleteLegacyProperty' }>
): PreflightFailure | undefined {
  if (ctx.shared) {
    return {
      reason: 'unsupported_in_shared_doc',
      message: 'deleteLegacyProperty is not supported in a shared CRDT document'
    }
  }
  const check = requireEditableNode(ctx, op.nodeId, 'deleteLegacyProperty')
  if (!check.ok) return check.failure
  if (!op.key.trim() || op.key === '__proto__') {
    return {
      reason: 'invalid_edit',
      message: `Invalid legacy property key "${op.key}"`
    }
  }
  return undefined
}

type OpValidatorMap = {
  [K in GraphOp['op']]: (
    ctx: PreflightContext,
    op: Extract<GraphOp, { readonly op: K }>,
    index: number
  ) => PreflightFailure | undefined
}

const OP_VALIDATORS: OpValidatorMap = {
  addNode: (ctx, op) => validateAddNode(ctx, op),
  removeNode: (ctx, op) => validateRemoveNode(ctx, op),
  setNodeFields: (ctx, op) => validateSetNodeFields(ctx, op),
  moveNodes: (ctx, op) =>
    validateNodeBatch(
      ctx,
      op.moves.map((m) => m.nodeId),
      'moveNodes'
    ),
  resizeNodes: (ctx, op) =>
    validateNodeBatch(
      ctx,
      op.resizes.map((r) => r.nodeId),
      'resizeNodes'
    ),
  setWidgetValues: (ctx, op) => {
    const check = requireEditableNode(ctx, op.nodeId, 'setWidgetValues')
    if (!check.ok) return check.failure
    for (const [name, value] of Object.entries(op.values)) {
      if (!isSavableJsonValue(value)) {
        return {
          reason: 'invalid_edit',
          message: `Widget "${name}" value must be savable JSON`
        }
      }
    }
    return undefined
  },
  addInput: (ctx, op) => {
    const check = requireEditableNode(ctx, op.nodeId, 'addInput')
    if (!check.ok) return check.failure
    if (!op.name.trim()) {
      return { reason: 'invalid_edit', message: 'Input slot name is required' }
    }
    return undefined
  },
  removeInput: (ctx, op) => {
    const check = requireEditableNode(ctx, op.nodeId, 'removeInput')
    if (!check.ok) return check.failure
    const resolved = resolveSlotRef(check.node.inputs, op.slot)
    return resolved.ok
      ? undefined
      : { reason: resolved.reason, message: resolved.message }
  },
  addOutput: (ctx, op) => {
    const check = requireEditableNode(ctx, op.nodeId, 'addOutput')
    if (!check.ok) return check.failure
    if (!op.name.trim()) {
      return { reason: 'invalid_edit', message: 'Output slot name is required' }
    }
    return undefined
  },
  removeOutput: (ctx, op) => {
    const check = requireEditableNode(ctx, op.nodeId, 'removeOutput')
    if (!check.ok) return check.failure
    const resolved = resolveSlotRef(check.node.outputs, op.slot)
    return resolved.ok
      ? undefined
      : { reason: resolved.reason, message: resolved.message }
  },
  connect: (ctx, op) => validateConnect(ctx, op),
  disconnect: (ctx, op) => validateDisconnect(ctx, op),
  addGroup: (ctx, op) => validateAddGroup(ctx, op),
  removeGroup: (ctx, op) => {
    const failure = validateExistingGroup(ctx, op.groupId)
    if (!failure) ctx.removedGroups.add(op.groupId)
    return failure
  },
  setGroupBounds: (ctx, op) => validateExistingGroup(ctx, op.groupId),
  setComponent: (ctx, op, index) => validateSetComponent(ctx, op, index),
  deleteLegacyProperty: (ctx, op) => validateDeleteLegacyProperty(ctx, op)
}

function validateOp(
  ctx: PreflightContext,
  op: GraphOp,
  index: number
): PreflightFailure | undefined {
  const validator = OP_VALIDATORS[op.op] as (
    context: PreflightContext,
    operation: GraphOp,
    opIndex: number
  ) => PreflightFailure | undefined
  return validator(ctx, op, index)
}

function createPreflightContext(
  backend: HostDocumentBackend,
  host: ExtApiHost,
  components: ComponentsRegistry,
  registries: ExtensionRegistries,
  reader: DocumentReader
): PreflightContext {
  const rootGraphId = backend.info.rootGraphId
  return {
    backend,
    host,
    components,
    registries,
    reader,
    shared: backend.isSharedDoc(),
    rootGraphId,
    activeGraphId: backend.activeGraphId(),
    validSubgraphs: new Set<GraphScopeId>([
      rootGraphId,
      ...backend.subgraphs().map((sg) => sg.id)
    ]),
    existingGroupIds: new Set(backend.getGroups().map((g) => g.id)),
    existingLinkIds: new Set(backend.getLinks().map((l) => l.id)),
    pendingNodes: new Map(),
    removedNodes: new Set(),
    removedGroups: new Set(),
    validatedComponents: new Map()
  }
}

function applyComponentWrite(
  ctx: PreflightContext,
  op: Extract<GraphOp, { op: 'setComponent' }>,
  index: number,
  resolvedNodes: ReadonlyMap<string, NodeId>
): PreflightFailure | undefined {
  const validated = ctx.validatedComponents.get(index)
  if (!validated) return undefined
  const targetId =
    resolvedNodes.get(op.targetId) ??
    (isPendingNodeId(op.targetId) ? undefined : op.targetId)
  if (!targetId) {
    return {
      reason: 'entity_not_found',
      message: 'Pending component target was not created'
    }
  }
  ctx.components.writeComponent(
    ctx.backend,
    op.componentKey,
    targetId,
    validated.parsed,
    validated.persist,
    validated.target
  )
  return undefined
}

function createDocumentReader(
  backend: HostDocumentBackend,
  host: ExtApiHost,
  components: ComponentsRegistry,
  registries: ExtensionRegistries,
  packId: PackId,
  signal: AbortSignal
): DocumentReader {
  function queryNodes(query?: {
    readonly scope?: 'active' | 'all' | GraphScopeId
    readonly type?: string | readonly string[]
  }): readonly NodeRecord[] {
    const scope = query?.scope ?? 'active'
    const targetGraphId =
      scope === 'active'
        ? backend.activeGraphId()
        : scope === 'all'
          ? undefined
          : scope
    const allowedTypes =
      query?.type === undefined
        ? undefined
        : new Set(typeof query.type === 'string' ? [query.type] : query.type)

    return backend.getAllNodes().filter((node) => {
      if (targetGraphId !== undefined && node.graphId !== targetGraphId) {
        return false
      }
      return !allowedTypes || allowedTypes.has(node.type)
    })
  }

  const reader: DocumentReader = {
    info: backend.info,
    activeGraphId: () => backend.activeGraphId(),
    subgraphs: () => backend.subgraphs(),
    getNode: (nodeId) => backend.getNode(nodeId),
    queryNodes,
    getScreenRect: (nodeId) => backend.getScreenRect(nodeId),
    getLinks(filter) {
      const links = backend.getLinks()
      if (!filter) return links
      return links.filter(
        (link) =>
          (filter.graphId === undefined || link.graphId === filter.graphId) &&
          (filter.sourceNodeId === undefined ||
            link.source.nodeId === filter.sourceNodeId) &&
          (filter.targetNodeId === undefined ||
            link.target.nodeId === filter.targetNodeId)
      )
    },
    getGroups: (graphId) => backend.getGroups(graphId),
    getGroupNodeIds(groupId) {
      const group = backend.getGroups().find((g) => g.id === groupId)
      return group ? [...group.nodeIds] : []
    },
    measureNodesBounds(nodeIds, options): Bounds | undefined {
      const padding = options?.padding ?? 0
      let minX = Number.POSITIVE_INFINITY
      let minY = Number.POSITIVE_INFINITY
      let maxX = Number.NEGATIVE_INFINITY
      let maxY = Number.NEGATIVE_INFINITY
      let count = 0
      for (const id of nodeIds) {
        const node = backend.getNode(id)
        if (!node) continue
        count += 1
        minX = Math.min(minX, node.position.x)
        minY = Math.min(minY, node.position.y)
        maxX = Math.max(maxX, node.position.x + node.size.width)
        maxY = Math.max(maxY, node.position.y + node.size.height)
      }
      if (count === 0) return undefined
      return {
        x: minX - padding,
        y: minY - padding,
        width: maxX - minX + padding * 2,
        height: maxY - minY + padding * 2
      }
    },
    getSelection: () => backend.getSelection(),
    getWidgetValue: (nodeId, widgetName) => {
      const val = backend.getWidgetValue(nodeId, widgetName)
      return val === undefined ? undefined : (toFrozenSavable(val) ?? val)
    },
    getComponent<T = JsonValue>(
      ref: ComponentRef<T>,
      targetId: NodeId | WidgetId | DocumentUid
    ): T | undefined {
      return components.readComponent(backend, ref, targetId)
    },
    select: (nodeIds) => backend.select(nodeIds),
    centerOn: (nodeId) => backend.centerOn(nodeId),
    snapshot: () => backend.snapshot(),

    edit(build, options) {
      const edit = createEdit(build, (cause) =>
        host.reportFailure(packId, 'documents.edit', cause)
      )
      return edit.ok ? reader.dispatch(edit.ops, options) : edit
    },

    dispatch(
      ops: readonly GraphOp[],
      options?: { readonly coalesceKey?: string }
    ): DispatchResult {
      if (!backend.isOpen()) {
        return fail(0, 'document_closed', 'Document is closed')
      }

      const preflight = createPreflightContext(
        backend,
        host,
        components,
        registries,
        reader
      )
      for (let i = 0; i < ops.length; i++) {
        const failure = validateOp(preflight, ops[i], i)
        if (failure) return fail(i, failure.reason, failure.message)
      }

      const resolvedNodes = new Map<string, NodeId>()

      function applyNormalizedWidgetOp(
        op: Extract<GraphOp, { op: 'setWidgetValues' }>
      ): void {
        const targetId = resolvedNodes.get(op.nodeId) ?? (op.nodeId as NodeId)
        const node = backend.getNode(targetId)
        if (!node) {
          backend.applyOp(op, resolvedNodes)
          return
        }
        const normalizedValues: Record<string, JsonValue> = {}
        for (const [widgetName, rawVal] of Object.entries(op.values)) {
          normalizedValues[widgetName] = registries.normalizeWidgetValue({
            doc: reader,
            nodeId: targetId,
            nodeType: node.type,
            widgetName,
            value: rawVal
          })
        }
        backend.applyOp({ ...op, values: normalizedValues }, resolvedNodes)
      }

      function executeOp(
        op: GraphOp,
        index: number
      ): DispatchResult | undefined {
        if (op.op === 'addNode') {
          const outcome = backend.createNode({
            ...op,
            graphId: op.graphId ?? preflight.activeGraphId
          })
          if (!outcome.ok) {
            host.reportFailure(
              packId,
              'documents.dispatch',
              outcome.cause ?? new Error(outcome.message)
            )
            return {
              ok: false,
              reason: 'node_creation_failed',
              failedIndex: index,
              message: outcome.message,
              createdNodes: Object.fromEntries(resolvedNodes)
            }
          }
          if (op.tempId !== undefined) {
            resolvedNodes.set(op.tempId, outcome.nodeId)
          }
          return undefined
        }
        if (op.op === 'setWidgetValues') {
          applyNormalizedWidgetOp(op)
          return undefined
        }
        if (op.op === 'setComponent') {
          const failure = applyComponentWrite(
            preflight,
            op,
            index,
            resolvedNodes
          )
          return failure
            ? fail(index, failure.reason, failure.message)
            : undefined
        }
        backend.applyOp(op, resolvedNodes)
        return undefined
      }

      return backend.runUndoStep(() => {
        for (let i = 0; i < ops.length; i++) {
          const earlyFailure = executeOp(ops[i], i)
          if (earlyFailure) return earlyFailure
        }
        return { ok: true, createdNodes: Object.fromEntries(resolvedNodes) }
      }, options)
    },

    onCommit(listener: (event: CommitEvent) => void): Unsubscribe {
      return bindScopedUnsubscribe(signal, () =>
        backend.onCommit((event) => {
          try {
            listener(event)
          } catch (error) {
            host.reportFailure(packId, 'documents.onCommit', error)
          }
        })
      )
    }
  }

  return reader
}

/** Creates a pack-scoped `DocumentsService` facade. */
export function createDocumentsService(
  host: ExtApiHost,
  components: ComponentsRegistry,
  registries: ExtensionRegistries,
  packId: PackId,
  signal: AbortSignal
): DocumentsService {
  const wrap = (
    backend: HostDocumentBackend | undefined
  ): DocumentReader | undefined =>
    backend
      ? createDocumentReader(
          backend,
          host,
          components,
          registries,
          packId,
          signal
        )
      : undefined

  return {
    createEdit: (build) =>
      createEdit(build, (cause) =>
        host.reportFailure(packId, 'documents.createEdit', cause)
      ),
    active: () => wrap(host.documents.active()),
    get: (uid) => wrap(host.documents.get(uid)),
    all: () => host.documents.all(),
    open: (workflow) => host.documents.open(workflow),
    registerImporter: (importer) =>
      registries.registerImporter(packId, importer, signal),
    onLocalCommit(listener: (event: LocalCommitEvent) => void): Unsubscribe {
      const passDepth = new Map<DocumentUid, number>()
      const docUnsubs = new Map<DocumentUid, Unsubscribe>()

      const attach = (backend: HostDocumentBackend | undefined) => {
        if (!backend || docUnsubs.has(backend.info.uid)) return
        const uid = backend.info.uid
        const docReader = createDocumentReader(
          backend,
          host,
          components,
          registries,
          packId,
          signal
        )
        const unsub = backend.onCommit((event) => {
          // Ben H1: strictly ignore 'undo', 'redo', 'remote', and 'load' commits!
          if (event.source !== 'local') return
          const pass = (passDepth.get(uid) ?? 0) + 1
          // Overlap Rule 4: cap re-entrant follow-up commits at 4 passes
          if (pass > MAX_LOCAL_COMMIT_PASSES) {
            host.reportFailure(
              packId,
              'documents.onLocalCommit.reentryCap',
              new Error(
                `Exceeded ${MAX_LOCAL_COMMIT_PASSES}-pass local commit re-entry cap`
              )
            )
            return
          }
          passDepth.set(uid, pass)
          try {
            listener({
              ...event,
              source: 'local',
              doc: docReader,
              pass
            })
          } catch (error) {
            host.reportFailure(packId, 'documents.onLocalCommit', error)
          } finally {
            const nextDepth = (passDepth.get(uid) ?? 1) - 1
            if (nextDepth <= 0) passDepth.delete(uid)
            else passDepth.set(uid, nextDepth)
          }
        })
        docUnsubs.set(uid, unsub)
      }

      attach(host.documents.active())
      for (const info of host.documents.all()) {
        attach(host.documents.get(info.uid))
      }

      const stopLifecycle = host.documents.onLifecycle((event) => {
        if (event.phase === 'open' || event.phase === 'activate') {
          attach(host.documents.get(event.doc.uid))
        } else if (event.phase === 'close') {
          const stop = docUnsubs.get(event.doc.uid)
          if (stop) {
            docUnsubs.delete(event.doc.uid)
            stop()
          }
        }
      })

      return bindScopedUnsubscribe(signal, () => () => {
        stopLifecycle()
        for (const stop of docUnsubs.values()) stop()
        docUnsubs.clear()
      })
    },
    onLifecycle(
      listener: (event: {
        readonly phase: DocumentLifecyclePhase
        readonly doc: DocumentInfo
      }) => void
    ): Unsubscribe {
      return bindScopedUnsubscribe(signal, () =>
        host.documents.onLifecycle((event) => {
          try {
            listener(event)
          } catch (error) {
            host.reportFailure(packId, 'documents.onLifecycle', error)
          }
        })
      )
    }
  }
}
