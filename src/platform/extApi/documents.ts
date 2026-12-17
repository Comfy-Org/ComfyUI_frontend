import { recordApplied } from '@/platform/nodeApi/shared/commits'
import { PACK_PROPERTIES } from '@/platform/nodeApi/shared/packProperties'
import {
  editRefusal,
  runningUpdate,
  remoteCheckpoint,
  viewRefusal
} from '@/platform/nodeApi/shared/runningAs'

import type { ComponentsRegistry } from './components'
import { createEdit } from './edits'
import type { ExtApiHost, HostCommitEvent, HostDocumentBackend } from './host'
import type { ExtensionRegistries } from './registries'
import { readOperations } from './graphOpInput'
import { resolveSlotRef } from './slotRef'
import type { SlotShape } from './slotRef'
import type {
  Bounds,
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
  NodeId,
  NodeRecord,
  PackId,
  PendingNodeId,
  SlotSide,
  Unsubscribe,
  WidgetId
} from './types'

interface PendingNodeInfo {
  readonly type: string
  readonly graphId: GraphScopeId
  readonly inputs: readonly SlotShape[]
  readonly outputs: readonly SlotShape[]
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
  readonly resolvedNodes: ReadonlyMap<string, NodeId>
  readonly slotsChanged: Set<string>
  readonly checkedAtTurn: Set<number>
  readonly removedWidgets: Map<string, Set<string>>
  readonly removedNodes: Set<string>
  readonly removedGroups: Set<string>
  readonly validatedComponents: Map<number, ValidatedComponentWrite>
}

function fail(
  failedIndex: number,
  { reason, message }: PreflightFailure,
  stage: 'check' | 'apply' = 'check',
  createdNodes: Readonly<Record<string, NodeId>> = {}
): DispatchResult {
  return { ok: false, failedIndex, reason, message, stage, createdNodes }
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

function liveNodeId(ctx: PreflightContext, nodeId: string): NodeId {
  return ctx.resolvedNodes.get(nodeId) ?? (nodeId as NodeId)
}

function resolvePreflightNode(
  ctx: PreflightContext,
  nodeIdOrTemp: string
): PendingNodeInfo | undefined {
  if (ctx.removedNodes.has(nodeIdOrTemp)) return undefined
  const pending = ctx.pendingNodes.get(nodeIdOrTemp)
  if (pending) return pending
  const existing = ctx.backend.getNode(liveNodeId(ctx, nodeIdOrTemp))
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
  if (!ctx.host.defs.isNodeType(op.type)) {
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
      type: op.type,
      graphId: targetGraph,
      inputs: [],
      outputs: []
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
  if (srcCheck.node.graphId !== dstCheck.node.graphId) {
    return {
      reason: 'invalid_edit',
      message: 'A link joins two nodes of one graph'
    }
  }
  const srcSlot = resolveSlotRef(srcCheck.node.outputs, op.source.slot)
  if (!srcSlot.ok) return srcSlot
  const dstSlot = resolveSlotRef(dstCheck.node.inputs, op.target.slot)
  return dstSlot.ok ? undefined : dstSlot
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

function parseSetComponent(
  ctx: PreflightContext,
  op: Extract<GraphOp, { readonly op: 'setComponent' }>,
  index: number
): GraphOp | PreflightFailure {
  const validation = ctx.components.validateWrite(op.componentKey, op.value)
  if (!validation.ok) {
    return { reason: 'invalid_component_value', message: validation.message }
  }
  ctx.validatedComponents.set(index, {
    parsed: validation.parsed,
    persist: validation.persist,
    target: validation.target
  })
  return { ...op, value: validation.parsed }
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
  const validation = ctx.validatedComponents.get(index)
  if (
    validation?.target === 'node' &&
    !resolvePreflightNode(ctx, op.targetId)
  ) {
    return {
      reason: 'entity_not_found',
      message: `Node "${op.targetId}" not found`
    }
  }
  if (
    validation?.target === 'document' &&
    op.targetId !== ctx.backend.info.uid
  ) {
    return {
      reason: 'entity_not_found',
      message: `Document "${op.targetId}" does not match target document "${ctx.backend.info.uid}"`
    }
  }
  return undefined
}

function isPropertyKey(key: string): boolean {
  return key.trim() !== '' && key !== '__proto__'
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
  return check.ok ? undefined : check.failure
}

function refusedInSharedDoc(
  ctx: PreflightContext,
  opName: string
): PreflightFailure | undefined {
  return ctx.shared
    ? {
        reason: 'unsupported_in_shared_doc',
        message: `${opName} is not supported in a shared CRDT document`
      }
    : undefined
}

function slotsOf(node: PendingNodeInfo, side: SlotSide) {
  return side === 'input' ? node.inputs : node.outputs
}

function requireSlotEditableNode(
  ctx: PreflightContext,
  nodeId: string,
  opName: string
):
  | { readonly ok: true; readonly node: PendingNodeInfo }
  | { readonly ok: false; readonly failure: PreflightFailure } {
  const check = requireEditableNode(ctx, nodeId, opName)
  if (!check.ok) return check
  const shared = refusedInSharedDoc(ctx, opName)
  if (shared) return { ok: false, failure: shared }
  if (ctx.validSubgraphs.has(check.node.type as GraphScopeId)) {
    return {
      ok: false,
      failure: {
        reason: 'not_editable',
        message: `${opName} cannot change the slots of a subgraph node`
      }
    }
  }
  return check
}

function nameTaken(
  slots: readonly SlotShape[],
  name: string
): PreflightFailure | undefined {
  return name !== '' && slots.some((slot) => slot.name === name)
    ? { reason: 'name_taken', message: `A slot is already named "${name}"` }
    : undefined
}

function validateAddSlot(
  ctx: PreflightContext,
  op: Extract<GraphOp, { readonly op: 'addInput' | 'addOutput' }>,
  side: SlotSide
): PreflightFailure | undefined {
  const check = requireSlotEditableNode(ctx, op.nodeId, op.op)
  return check.ok
    ? nameTaken(slotsOf(check.node, side), op.name)
    : check.failure
}

function validateSlotEdit(
  ctx: PreflightContext,
  op: Extract<GraphOp, { readonly op: 'removeInput' | 'removeOutput' }>,
  side: SlotSide
): PreflightFailure | undefined {
  const check = requireSlotEditableNode(ctx, op.nodeId, op.op)
  if (!check.ok) return check.failure
  const resolved = resolveSlotRef(slotsOf(check.node, side), op.slot)
  return resolved.ok ? undefined : resolved
}

function validatePatchSlot(
  ctx: PreflightContext,
  op: Extract<GraphOp, { readonly op: 'patchSlot' }>
): PreflightFailure | undefined {
  const check = requireSlotEditableNode(ctx, op.nodeId, 'patchSlot')
  if (!check.ok) return check.failure
  const slots = slotsOf(check.node, op.side)
  const resolved = resolveSlotRef(slots, op.slot)
  if (!resolved.ok) return resolved
  const { name } = op.patch
  return name === undefined || name === resolved.slot.name
    ? undefined
    : nameTaken(slots, name)
}

function validateSetProperty(
  ctx: PreflightContext,
  op: Extract<GraphOp, { readonly op: 'setProperty' }>
): PreflightFailure | undefined {
  const check = requireEditableNode(ctx, op.nodeId, 'setProperty')
  return check.ok ? refusedInSharedDoc(ctx, 'setProperty') : check.failure
}

function shiftsSavedWidget(
  ctx: PreflightContext,
  nodeId: string,
  name: string,
  widgets: NodeRecord['widgets']
): boolean {
  const removed = ctx.removedWidgets.get(nodeId)
  const index = widgets.findIndex((widget) => widget.name === name)
  if (!widgets.slice(index + 1).some((widget) => !removed?.has(widget.name)))
    return false
  return (
    ctx.backend.removalShiftsSavedWidget?.(
      liveNodeId(ctx, nodeId),
      name,
      removed
    ) ?? true
  )
}

function validateWidgetEdit(
  ctx: PreflightContext,
  op: Extract<
    GraphOp,
    { readonly op: 'removeWidget' | 'setWidgetOptions' | 'setWidgetValues' }
  >
): PreflightFailure | undefined {
  const check = requireEditableNode(ctx, op.nodeId, op.op)
  if (!check.ok) return check.failure
  const widgets = ctx.backend.getNode(liveNodeId(ctx, op.nodeId))?.widgets
  const removed = ctx.removedWidgets.get(op.nodeId)
  const names = op.op === 'setWidgetValues' ? Object.keys(op.values) : [op.name]
  for (const name of names) {
    if (
      removed?.has(name) ||
      !widgets?.some((widget) => widget.name === name)
    ) {
      return {
        reason: 'entity_not_found',
        message: `Widget "${name}" not found`
      }
    }
  }
  if (op.op === 'removeWidget') {
    if (ctx.shared && shiftsSavedWidget(ctx, op.nodeId, op.name, widgets ?? []))
      return refusedInSharedDoc(ctx, 'removeWidget')
    ctx.removedWidgets.set(op.nodeId, (removed ?? new Set()).add(op.name))
  }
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
  setWidgetValues: validateWidgetEdit,
  addInput: (ctx, op) => validateAddSlot(ctx, op, 'input'),
  removeInput: (ctx, op) => validateSlotEdit(ctx, op, 'input'),
  addOutput: (ctx, op) => validateAddSlot(ctx, op, 'output'),
  removeOutput: (ctx, op) => validateSlotEdit(ctx, op, 'output'),
  patchSlot: (ctx, op) => validatePatchSlot(ctx, op),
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
  deleteLegacyProperty: (ctx, op) => validateDeleteLegacyProperty(ctx, op),
  setProperty: (ctx, op) => validateSetProperty(ctx, op),
  removeWidget: validateWidgetEdit,
  setWidgetOptions: validateWidgetEdit
}

function invalid(message: string): PreflightFailure {
  return { reason: 'invalid_edit', message }
}

function parseOp(
  ctx: PreflightContext,
  op: GraphOp,
  index: number
): GraphOp | PreflightFailure {
  switch (op.op) {
    case 'setProperty':
      return isPropertyKey(op.name) && !PACK_PROPERTIES.has(op.name)
        ? op
        : invalid(`Property "${op.name}" cannot be set by a pack`)
    case 'setWidgetOptions':
      return Object.keys(op.patch).every(isPropertyKey)
        ? op
        : invalid('Widget options must have plain keys')
    case 'deleteLegacyProperty':
      return isPropertyKey(op.key)
        ? op
        : invalid(`Invalid legacy property key "${op.key}"`)
    case 'setComponent':
      return parseSetComponent(ctx, op, index)
    default:
      return op
  }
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

function namedNodeIds(op: GraphOp): readonly string[] {
  switch (op.op) {
    case 'moveNodes':
      return op.moves.map(({ nodeId }) => nodeId)
    case 'resizeNodes':
      return op.resizes.map(({ nodeId }) => nodeId)
    case 'connect':
      return [op.source.nodeId, op.target.nodeId]
    case 'disconnect':
      return op.target ? [op.target.nodeId] : []
    case 'setComponent':
      return [op.targetId]
    case 'addNode':
    case 'addGroup':
    case 'removeGroup':
    case 'setGroupBounds':
      return []
    default:
      return [op.nodeId]
  }
}

const SLOT_OPS: ReadonlySet<GraphOp['op']> = new Set([
  'addInput',
  'addOutput',
  'removeInput',
  'removeOutput',
  'patchSlot'
])

function removedOnList(
  ctx: PreflightContext,
  named: readonly string[]
): PreflightFailure | undefined {
  const removed = named.find((id) => ctx.removedNodes.has(id))
  return removed === undefined
    ? undefined
    : { reason: 'entity_not_found', message: `Node "${removed}" not found` }
}

function checkOnList(
  ctx: PreflightContext,
  op: GraphOp,
  index: number
): PreflightFailure | undefined {
  const named = namedNodeIds(op)
  const atTurn = named.some(
    (id) => ctx.pendingNodes.has(id) || ctx.slotsChanged.has(id)
  )
  const failure = atTurn
    ? removedOnList(ctx, named)
    : validateOp(ctx, op, index)
  if (failure) return failure
  if (atTurn) ctx.checkedAtTurn.add(index)
  if (atTurn && op.op === 'removeNode') ctx.removedNodes.add(op.nodeId)
  if (SLOT_OPS.has(op.op)) for (const id of named) ctx.slotsChanged.add(id)
  return undefined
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
    resolvedNodes: new Map(),
    slotsChanged: new Set(),
    checkedAtTurn: new Set(),
    removedWidgets: new Map(),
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

function notOnScreen(
  host: ExtApiHost,
  backend: HostDocumentBackend
): PreflightFailure {
  return host.documents.get(backend.info.uid)
    ? { reason: 'document_inactive', message: 'The document is not on screen' }
    : { reason: 'document_closed', message: 'Document is closed' }
}

interface TurnContext {
  readonly preflight: PreflightContext
  readonly atTurn: PreflightContext
  readonly resolvedNodes: Map<string, NodeId>
  cause?: unknown
}

function turnOf(preflight: PreflightContext): TurnContext {
  const resolvedNodes = new Map<string, NodeId>()
  const atTurn: PreflightContext = {
    ...preflight,
    resolvedNodes,
    pendingNodes: new Map(),
    removedWidgets: new Map(),
    removedNodes: new Set(),
    removedGroups: new Set()
  }
  return { preflight, atTurn, resolvedNodes }
}

interface ReaderScope {
  readonly packId: PackId
  readonly signal: AbortSignal
  readonly reported: Set<DispatchFailureReason>
}

const REPORTED_REASONS: ReadonlySet<DispatchFailureReason> = new Set([
  'invalid_edit',
  'unsupported_in_shared_doc',
  'node_creation_failed',
  'apply_failed'
])

function reportOnce(
  host: ExtApiHost,
  { packId, reported }: ReaderScope,
  result: DispatchResult,
  cause?: unknown
): DispatchResult {
  if (result.ok || !REPORTED_REASONS.has(result.reason)) return result
  if (reported.has(result.reason)) return result
  reported.add(result.reason)
  host.reportFailure(
    packId,
    'documents.dispatch',
    cause ?? new Error(`${result.reason}: ${result.message}`)
  )
  return result
}

function normalizedWidgetValues(
  { preflight, atTurn }: TurnContext,
  op: Extract<GraphOp, { op: 'setWidgetValues' }>
): Extract<GraphOp, { op: 'setWidgetValues' }> {
  const nodeId = liveNodeId(atTurn, op.nodeId)
  const node = preflight.backend.getNode(nodeId)
  if (!node) return op
  const values = Object.fromEntries(
    Object.entries(op.values).map(([widgetName, value]) => [
      widgetName,
      preflight.registries.normalizeWidgetValue({
        doc: preflight.reader,
        nodeId,
        nodeType: node.type,
        widgetName,
        value
      })
    ])
  )
  return { ...op, values }
}

function addNodeAtTurn(
  turn: TurnContext,
  op: Extract<GraphOp, { op: 'addNode' }>
): PreflightFailure | undefined {
  const { preflight, resolvedNodes } = turn
  const outcome = preflight.backend.createNode({
    ...op,
    graphId: op.graphId ?? preflight.activeGraphId
  })
  if (!outcome.ok) {
    turn.cause = outcome.cause
    return { reason: 'node_creation_failed', message: outcome.message }
  }
  if (op.tempId !== undefined) resolvedNodes.set(op.tempId, outcome.nodeId)
  return undefined
}

function checkAtTurn(
  { preflight, atTurn }: TurnContext,
  op: GraphOp,
  index: number
): PreflightFailure | undefined {
  return preflight.checkedAtTurn.has(index)
    ? validateOp(atTurn, op, index)
    : undefined
}

function applyAtTurn(
  turn: TurnContext,
  op: GraphOp,
  index: number
): PreflightFailure | undefined {
  const refused = checkAtTurn(turn, op, index)
  if (refused) return refused
  const applied =
    op.op === 'setWidgetValues' ? normalizedWidgetValues(turn, op) : op
  const failure = applyChecked(turn, applied, index)
  if (!failure) recordApplied(turn.preflight.backend.transaction, applied)
  return failure
}

function applyChecked(
  turn: TurnContext,
  op: GraphOp,
  index: number
): PreflightFailure | undefined {
  if (op.op === 'addNode') return addNodeAtTurn(turn, op)
  if (op.op === 'setComponent')
    return applyComponentWrite(turn.preflight, op, index, turn.resolvedNodes)
  return turn.preflight.backend.applyOp(op, turn.resolvedNodes)
}

function caughtAtTurn(
  turn: TurnContext,
  op: GraphOp,
  index: number
): PreflightFailure | undefined {
  try {
    return applyAtTurn(turn, op, index)
  } catch (error) {
    turn.cause = error
    return {
      reason: 'apply_failed',
      message: `${op.op} failed: ${String(error)}`
    }
  }
}

function applyOps(turn: TurnContext, ops: readonly GraphOp[]): DispatchResult {
  for (const [index, op] of ops.entries()) {
    const failure = caughtAtTurn(turn, op, index)
    if (failure) {
      return fail(
        index,
        failure,
        'apply',
        Object.fromEntries(turn.resolvedNodes)
      )
    }
  }
  return { ok: true, createdNodes: Object.fromEntries(turn.resolvedNodes) }
}

function planOperations(
  preflight: PreflightContext,
  inputs: readonly GraphOp[]
): GraphOp[] | DispatchResult {
  const planned: GraphOp[] = []
  for (const [index, op] of inputs.entries()) {
    const parsed = parseOp(preflight, op, index)
    if ('reason' in parsed) return fail(index, parsed)
    const failure = checkOnList(preflight, parsed, index)
    if (failure) return fail(index, failure)
    planned.push(parsed)
  }
  return planned
}

function localLayout(op: GraphOp): boolean {
  return (
    op.op === 'moveNodes' ||
    op.op === 'resizeNodes' ||
    op.op === 'setWidgetOptions'
  )
}

function deliverCommit(
  host: ExtApiHost,
  packId: PackId,
  area: string,
  event: HostCommitEvent,
  deliver: () => void
): void {
  try {
    const returned: unknown = runningUpdate(event, packId, deliver)
    if (returned instanceof Promise) {
      returned.catch((error: unknown) =>
        host.reportFailure(packId, area, error)
      )
    }
  } catch (error) {
    host.reportFailure(packId, area, error)
  }
}

function createDocumentReader(
  backend: HostDocumentBackend,
  host: ExtApiHost,
  components: ComponentsRegistry,
  registries: ExtensionRegistries,
  pack: ReaderScope
): DocumentReader {
  const { packId, signal } = pack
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
    queryNodes,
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
    getComponent<T = JsonValue>(
      ref: ComponentRef<T>,
      targetId: NodeId | WidgetId | DocumentUid
    ): T | undefined {
      return components.readComponent(backend, ref, targetId)
    },
    select: (nodeIds) => !viewRefusal('select') && backend.select(nodeIds),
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
      const remote = remoteCheckpoint()
      const locked = !remote && editRefusal('documents.dispatch')
      if (locked) return fail(0, locked)
      if (!backend.isOpen()) return fail(0, notOnScreen(host, backend))
      const preflight = createPreflightContext(
        backend,
        host,
        components,
        registries,
        reader
      )
      const inputs = readOperations(ops)
      if ('failedIndex' in inputs)
        return reportOnce(
          host,
          pack,
          fail(inputs.failedIndex, invalid('Malformed graph operation'))
        )
      if (
        remote &&
        (remote.documentUid !== backend.info.uid || !inputs.every(localLayout))
      ) {
        return fail(0, {
          reason: 'unsupported_in_shared_doc',
          message:
            'A remote update can only refresh the layout of its own document.'
        })
      }
      const planned = planOperations(preflight, inputs)
      if (!Array.isArray(planned)) return reportOnce(host, pack, planned)
      const turn = turnOf(preflight)
      const apply = () => applyOps(turn, planned)
      const result = remote
        ? (backend.applyRemoteLayout?.(remote.version, apply) ??
          fail(0, {
            reason: 'unsupported_in_shared_doc',
            message: 'The remote checkpoint has passed.'
          }))
        : backend.runUndoStep(apply, options)
      return reportOnce(host, pack, result, turn.cause)
    },

    onCommit(listener) {
      if (typeof listener !== 'function') {
        host.reportFailure(
          packId,
          'documents.onCommit',
          new TypeError('A commit listener must be a function')
        )
        return () => {}
      }
      return bindScopedUnsubscribe(signal, () =>
        backend.onCommit((event) =>
          deliverCommit(host, packId, 'documents.onCommit', event, () =>
            listener({ ...event, doc: reader })
          )
        )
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
  const pack: ReaderScope = { packId, signal, reported: new Set() }
  const wrap = (
    backend: HostDocumentBackend | undefined
  ): DocumentReader | undefined =>
    backend
      ? createDocumentReader(backend, host, components, registries, pack)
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
    onLocalCommit(listener) {
      if (typeof listener !== 'function') {
        host.reportFailure(
          packId,
          'documents.onLocalCommit',
          new TypeError('A commit listener must be a function')
        )
        return () => {}
      }
      return bindScopedUnsubscribe(signal, () =>
        host.documents.onCommit((event) => {
          const doc = wrap(host.documents.get(event.documentUid))
          if (event.source !== 'local' || !doc) return
          deliverCommit(host, packId, 'documents.onLocalCommit', event, () =>
            listener({ ...event, source: 'local', doc })
          )
        })
      )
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
