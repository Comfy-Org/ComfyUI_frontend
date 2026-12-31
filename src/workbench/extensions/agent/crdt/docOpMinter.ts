import type {
  NodeId as WireNodeId,
  PromotedHostWrite,
  SubgraphDefinition,
  WorkflowNode,
} from '@comfyorg/comfy-multi-player'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ISerialisedNode } from '@comfyorg/graph-model/serialisation'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { isWidgetValue } from '@comfyorg/graph-model/widgets'
import { reportError } from '@comfyorg/telemetry/reportError'
import { isEqual } from 'es-toolkit'
/**
 * Mints the bound document's semantic operations from graph intents: the
 * commands litegraph announces at its own API funnels (`graphIntents.ts`),
 * each tagged with provenance. Only `local` intents mint; `load` and
 * `agent-remote` are skipped by that field, never inferred.
 *
 * Intents are collected synchronously and enqueued together at the end of
 * the tick, in command order. Only `add_node` reads anything at that point:
 * paste adds a node and then configures it, so the snapshot waits for the
 * command's own tick to finish. A node added and removed in one tick mints
 * nothing, and neither do the links it was wired with in between; a widget
 * write on a node whose add is still pending is already in that snapshot.
 */
import { toRaw } from 'vue'

import { isAutomaticWidgetWrite } from '@/core/graph/widgets/automaticWidgetWrite'
import type { DocumentSlotNames } from '@/core/graph/widgets/documentSlots'
import {
  documentInputBindingSlots,
  ensureDocumentInputBinding,
  hasDocumentInputBinding,
  isNumberedBlankGrow,
  documentInputIndex,
  documentInputSlot,
  restoreDocumentInputBinding,
} from '@/core/graph/widgets/documentSlots'
import {
  getNodeWidgetValue,
  setNodeWidgetValue,
} from '@/core/graph/widgets/nodeWidgetValues'
import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'
import { registerDocBoundRootGraphProbe } from '@/lib/litegraph/src/docBoundGraphs'
import {
  onGraphIntent,
  withGraphIntentSource,
} from '@/lib/litegraph/src/graphIntents'
import type {
  GraphIntentEvent,
  NodeFieldWrite,
} from '@/lib/litegraph/src/graphIntents'
import type { LGraph } from '@/lib/litegraph/src/LGraph'
import { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type { LLink } from '@/lib/litegraph/src/LLink'
import type { Subgraph } from '@/lib/litegraph/src/subgraph/Subgraph'
import type { SubgraphNode } from '@/lib/litegraph/src/subgraph/SubgraphNode'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { onGraphRestored, onGraphStateCaptured } from '@/scripts/graphRestore'
import type { GraphRestore, GraphStateCapture } from '@/scripts/graphRestore'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import type { DynamicComboSelection } from '@/stores/nodeDefStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import {
  findNodeInHierarchy,
  findSubgraphByUuid,
  findSubgraphNodePathById,
  traverseSubgraphPath,
} from '@/utils/graphTraversalUtil'

import type { DocPromotedWidgets } from './agentSubgraphDefinitions'
import {
  docIndexesPastUnbacked,
  uniqueUnbackedNames,
} from './agentSubgraphDefinitions'
import type { GraphOperation } from './graphOperations'
import {
  SUBSCRIBE_ACK_MAX_TIMEOUTS,
  SUBSCRIBE_ACK_TIMEOUT_MS,
} from './lifecycleTiming'
import { omitDocumentBookkeeping } from './omitDocumentBookkeeping'
import { promotedHostInputs } from './promotedHostInputs'
import { isReplicatedValueWidget } from './replicatedValueWidget'
import { reportLostEdit } from './reportLostEdit'
import {
  isValueWidget,
  provenWidgetValuesForm,
  replicatedWidgetValues,
} from './widgetValuesForm'

export interface DocOpMinterDeps {
  /** Slice 00's product gate. */
  isEnabled(): boolean
  /** A semantic doc is bound for the active workflow. */
  isDocBound(): boolean
  /** Records a local edit that cannot yet enter the semantic document. */
  onUnboundLocalIntent?(reason?: 'held' | 'dropped'): void
  /** Records a local edit to the visible workflow while another one, or none, is bound. */
  onUnboundVisibleIntent?(rootGraph: LGraph, reason?: 'dropped'): void
  /** Whether `workflow` is the one whose document the panel is bound to. */
  isBoundWorkflow(workflow: ComfyWorkflow): boolean
  /** Receives minted semantic operations (the sender's inbox). */
  enqueue(operations: GraphOperation[]): void
  /** The live root graph, or null when no workflow is open. */
  getGraph(): LGraph | null
  /**
   * The bound workflow's own stored root graph id, or null when no workflow
   * is bound. Read from the workflow's serialized state rather than the live
   * canvas graph, so it names the bound document's graph even while a tab
   * switch is loading another workflow into the shared canvas graph.
   */
  boundRootGraphId(): RootGraphId | null
  /** Whether a widget write's node lives only in background, non-bound tabs. */
  isBackgroundWorkflowWrite?(graphId: string, nodeId: NodeId): boolean
  /** The bound workflow's own live root graph, on the canvas or not. */
  boundGraph?(): LGraph | null
  /** Whether an open tab other than the bound workflow holds this node. */
  isHeldByUnboundTab?(graphId: string, nodeId: NodeId): boolean
  /**
   * The bound document's input slot names for a node, in document order, or
   * null when the document holds no such node (its `add_node` is still in
   * flight, or no document is subscribed).
   */
  docInputNames(nodeId: NodeId): readonly (string | undefined)[] | null
  /**
   * The document input slot that link `linkId` enters on node `nodeId`, once
   * that exact link has arrived; undefined when the document holds no such
   * link into that node.
   */
  docGrowSlot?(nodeId: NodeId, linkId: string): number | undefined
  /**
   * The bound document's value for a node's widget. The dynamic-combo
   * selection gate cannot tell a stale document from one that lacks the
   * widget without it, so every caller supplies it.
   */
  docWidgetValue(nodeId: NodeId, widgetName: string): unknown
  /**
   * The bound document's view of a node's promoted widget layout, or null
   * when the document holds no such node.
   */
  docPromotedWidgets(nodeId: NodeId): DocPromotedWidgets | null
  /**
   * False until the bound document has caught up, unless this tab already
   * sent the root host's `add_node` into the same document. Every resubscribe
   * (stale probe, reconnect, gap resync, ack-timeout retry) makes it false
   * again until its catch-up lands, so a false answer holds the write (see
   * {@link PROMOTED_WRITE_CATCH_UP_DEADLINE_MS}) rather than refusing it.
   */
  mayWritePromotedHost(nodeId: NodeId): boolean
  /**
   * True while the bound workflow has no document yet (subscribe acknowledged
   * at seq 0, nothing integrated). A promoted write still held at the
   * deadline then stays on the canvas instead of being refused: the turn-start
   * mint seeds from the canvas, so the edit is not lost.
   */
  isPreMintBinding?(): boolean
  /** Whether the bound document holds a subgraph definition by this id. */
  docHasSubgraphDefinition(definitionId: string): boolean
  /** See `docRoutesInteriorThroughHost`; absent mints no interior route. */
  docRoutesInteriorThroughHost?(
    hostId: NodeId,
    definitionId: string,
    interiorNodeId: NodeId | string,
    interiorLinkIds?: readonly WireNodeId[],
  ): boolean
  /**
   * The document id outbound ops address a live interior under: `same` when
   * the live id is the document id, the document id when LiteGraph
   * renumbered the node and the document accepts the routed op (with
   * `interiorLinkIds` all incident to it), or null when the recorded pairing
   * cannot tell which document node it is. Absent addresses every interior
   * by its live id.
   */
  docRenumberedInteriorId?(
    address: InteriorNodeAddress,
    liveType: string | undefined,
    interiorLinkIds?: readonly WireNodeId[],
  ): RenumberedInteriorId
  /** See `docAddsInteriorThroughHost`; absent mints no interior add. */
  docAddsInteriorThroughHost?(address: InteriorNodeAddress): boolean
  /**
   * Whether the bound document is still owed the echo of this tab's routed
   * `add_node` for that node; `take` also forgets it.
   */
  unechoedInteriorAdd?(address: InteriorNodeAddress, take?: boolean): boolean
  /** The bound document's input names for an interior node, or null when it holds none. */
  docInteriorInputNames?(
    address: InteriorNodeAddress,
  ): readonly (string | undefined)[] | null
  /** Whether the bound document feeds that interior input slot from the definition's input node. */
  docFeedsInteriorInputFromIo?(
    address: InteriorNodeAddress,
    targetSlot: number,
  ): boolean
  /**
   * The bound document's identity, or null when none is subscribed.
   * `caughtUp`: nothing more is owed before an edit is judged. `integrated`:
   * the subscribe baseline is in, so the document can answer route queries.
   */
  boundDoc?(): BoundDoc | null
  onWidgetWriteRefused(nodeId: NodeId, widgetName: string): void
  /**
   * A deferred link edit on a grown input ended without reaching the host:
   * dropped, or minted nothing once released. Document links held back for
   * that input must be read again.
   */
  onDeferredLinkIntentEnded?(input: DeferredLinkInput): void
  /** The bound workflow's id, or null when no workflow is bound. */
  boundWorkflowId?(): string | null
  /**
   * Local link edits on `input` of `workflowId`'s canvas were dropped before
   * reaching its document, so the canvas holds edits the document lacks.
   */
  onWorkflowEditsDropped?(workflowId: string, input: DeferredLinkInput): void
}

/** The grown input a deferred link edit addressed. */
export interface DeferredLinkInput {
  rootGraphId: string
  nodeId: string
  inputName: string
}

/** An interior node addressed through a root host of its definition. */
export interface InteriorNodeAddress {
  hostId: NodeId
  definitionId: string
  interiorNodeId: NodeId | string
}

/**
 * How long a promoted-host write waits for the bound document to catch up
 * before it is refused: as long as the subscribe lifecycle keeps retrying.
 */
export const PROMOTED_WRITE_CATCH_UP_DEADLINE_MS =
  SUBSCRIBE_ACK_MAX_TIMEOUTS * SUBSCRIBE_ACK_TIMEOUT_MS
/** How often a held promoted-host write rechecks the catch-up gate. */
export const PROMOTED_WRITE_RETRY_MS = 100

type PromotedWriteRefusal =
  | { reason: 'unpromoted_widget'; liveNames: readonly string[] }
  | { reason: 'doc_not_synced' }
  | { reason: 'workflow_changed' }
  | {
      reason: 'layout_drift'
      liveNames: readonly string[]
      doc: DocPromotedWidgets
    }
  | {
      reason: 'layout_changed'
      mintedNames: readonly string[]
      liveNames: readonly string[]
    }

export interface DocOpMinter {
  /** Sends held undo/redo restore operations once the document can receive them; drops them if the binding moved. */
  deliverHeldRestores(): void
  /**
   * True while a local connect or disconnect on this input of root graph
   * `graphId` waits for the bound document to learn the grown slot. The live
   * graph already shows that edit, so a remote frame must not rewrite the
   * input before it mints. `inputSlot` is the live index; it tells apart
   * inputs that share the empty name.
   */
  defersLinkIntent(
    graphId: string,
    nodeId: NodeId | string,
    inputName: string,
    inputSlot: number,
  ): boolean
  detach(): void
}

type IntentOf<T extends GraphIntentEvent['type']> = Extract<
  GraphIntentEvent,
  { type: T }
>

interface HeldPromotedWrite {
  event: IntentOf<'set_widget'>
  rootGraphId: string
  heldSince: number
}

function heldWriteKey(event: IntentOf<'set_widget'>): string {
  return JSON.stringify([event.graphId, String(event.nodeId), event.name])
}

interface LinkTarget {
  nodeId: NodeId
  node: LGraphNode | undefined
  input: INodeInputSlot | undefined
  liveSlot: number
}

type DisconnectTarget = Omit<LinkTarget, 'input'> & {
  input: Pick<INodeInputSlot, 'name'> | undefined
  layout?: readonly Pick<INodeInputSlot, 'name'>[]
}

type PendingLinkOp =
  | {
      kind: 'connect'
      operation: Omit<
        Extract<GraphOperation, { op: 'connect' }>,
        'to_slot' | 'grow'
      >
      target: LinkTarget
      interior?: InteriorConnect
    }
  | {
      kind: 'disconnect'
      operation: Omit<Extract<GraphOperation, { op: 'disconnect' }>, 'to_slot'>
      target: DisconnectTarget
    }

type BoundDoc = { identity: object; caughtUp: boolean; integrated: boolean }

type InteriorRefusal =
  | 'subgraph_io_endpoint'
  | 'no_sole_host'
  | 'missing_endpoint'
  | 'nested_subgraph'
  | 'endpoint_not_in_doc'
  | 'input_not_in_doc'
  | 'input_fed_from_io'
  | 'doc_refused'
  | 'doc_unbound'
  | 'doc_unread'
  | 'doc_replaced'
  | 'root_switched'
  | 'catch_up_timeout'

/** See {@link DocOpMinterDeps.docRenumberedInteriorId}. */
export type RenumberedInteriorId = 'same' | string | null

type InteriorConnect = {
  path: [string]
  fromNode: NodeId | string
  toNode: NodeId | string
  toSlot: number
  graphId: string
  link: LLink
  sourcePending: boolean
  targetPending: boolean
}

type HeldInteriorDelete = {
  graph: LGraph
  rootGraphId: string
  nodeId: NodeId | string
  type: string | undefined
  removedLinks: readonly WireNodeId[]
  doc: object
  heldSince: number
}

type DeleteTarget = { route: string[]; nodeId: WireNodeId }

type PendingAdd = {
  kind: 'add_node'
  graph: LGraph
  node: LGraphNode
  route: string[]
}

type PendingOp =
  | PendingAdd
  | { kind: 'op'; operation: GraphOperation }
  | PendingPromotedWrite
  | PendingLinkOp

type PromotedSetWidget = Extract<GraphOperation, { op: 'set_widget' }> & {
  promoted: PromotedHostWrite
}

function isPromotedSetWidget(
  operation: GraphOperation,
): operation is PromotedSetWidget {
  return operation.op === 'set_widget' && 'promoted' in operation
}

interface PendingPromotedWrite {
  kind: 'promoted_write'
  operation: PromotedSetWidget
  host: LGraphNode
  mintedNames: readonly string[]
  rootGraphId: string
  event: IntentOf<'set_widget'>
}

interface PendingGrownSlot {
  key: string
  rootGraphId: string
  nodeId: NodeId
  inputName: string
  input: INodeInputSlot
  /** How many inputs the document held when the grow was minted. */
  documentInputCount: number
  growLinkId: WireNodeId
  /** The link's source; a document without it applies the grow as a no-op. */
  sourceNodeId: NodeId
  since: number
  sent: boolean
  deferred: PendingLinkOp[]
  workflowId: string | null
}

interface PendingWidgetValue {
  nodeId: NodeId
  widgetName: string
  value: unknown
  documentValueAtWrite: unknown
}

export function wireNodeSnapshot(
  node: LGraphNode,
  onPositionalDropped?: (counts: { positional: number; named: number }) => void,
): WorkflowNode | null {
  let serialized: ISerialisedNode
  try {
    serialized = node.serialize()
  } catch {
    return null
  }
  const wireSerialized = omitDocumentBookkeeping(serialized)
  Reflect.deleteProperty(wireSerialized, 'widgets_values_form')
  const {
    widgets_values_named: named,
    flags: { ghost: _ghost, ...flags },
    ...rest
  } = wireSerialized
  const snapshot = { ...rest, flags } satisfies WorkflowNode
  if (!named || node.isSubgraphNode()) return snapshot
  const positional = serialized.widgets_values
  const values = replicatedWidgetValues(node, named)
  if (isPlaceholderWithoutValueWidgets(node, values))
    return Array.isArray(positional)
      ? {
          ...snapshot,
          widgets_values: positional,
          widgets_values_named: named,
        }
      : (() => {
          const { widgets_values: _nonPositional, ...withoutWidgetValues } =
            snapshot
          return { ...withoutWidgetValues, widgets_values_named: named }
        })()
  const form = provenWidgetValuesForm(node, values, serialized)
  if (!form && node.isVirtualNode) return snapshot
  const namedCount = Object.keys(named).length
  if (Array.isArray(positional) && positional.length > namedCount)
    onPositionalDropped?.({ positional: positional.length, named: namedCount })
  const wireValues =
    form && hasDynamicComboInput(node)
      ? form.order.map((name) => values[name])
      : values
  return form
    ? { ...snapshot, widgets_values: wireValues, widgets_values_form: form }
    : { ...snapshot, widgets_values: values }
}

/**
 * A placeholder for a node type this session cannot construct has no value
 * widget to prove a form against, so its saved values travel as saved: the
 * positional array the host keeps opaque, as it does for a fresh import, and
 * the named map beside it. Neither is a widget write.
 */
function isPlaceholderWithoutValueWidgets(
  node: LGraphNode,
  replicated: Record<string, unknown>,
): boolean {
  return (
    node.constructor === LGraphNode &&
    node.last_serialization !== undefined &&
    Object.keys(replicated).length === 0
  )
}

function hasDynamicComboInput(node: LGraphNode): boolean {
  const definition = useNodeDefStore().fromLGraphNode(node)
  return Object.values(definition?.inputs ?? {}).some(
    (spec) => spec.type === 'COMFY_DYNAMICCOMBO_V3',
  )
}

function nodeKey(graphId: string, nodeId: NodeId | string): string {
  return `${graphId}:${String(nodeId)}`
}

function slotDivergenceShape(
  node: LGraphNode | undefined,
  input: Pick<INodeInputSlot, 'name'>,
  docInputNames: readonly (string | undefined)[] | null,
): Record<string, unknown> {
  const store = useNodeDefStore()
  const definition = node ? store.fromLGraphNode(node) : null
  return {
    classType: node?.type,
    declared:
      node && definition
        ? store.getInputSpecForWidget(node, input.name) !== undefined
        : null,
    liveInputs: node?.inputs.map((slot) => slot.name) ?? null,
    docInputs: docInputNames ? [...docInputNames] : null,
  }
}

/**
 * Coarse, privacy-safe class of a slot-not-in-doc divergence. Sent as a tag so
 * Desktop, which forwards only allowlisted token-valued keys, can still say
 * which case fired. `any_type_rename` means the document carries an any-type
 * (`*`) slot that the live node no longer has, and the missing undeclared input
 * is named otherwise; it is a heuristic for the extension rename case.
 */
export type SlotDivergenceKind =
  | 'subgraph_host'
  | 'grow_timeout'
  | 'any_type_rename'
  | 'declared'
  | 'undeclared'
  | 'unknown'

export function slotDivergenceKind(
  node: LGraphNode | undefined,
  input: Pick<INodeInputSlot, 'name'>,
  shape: Record<string, unknown>,
): SlotDivergenceKind {
  if (!node) return 'unknown'
  if (node.isSubgraphNode()) return 'subgraph_host'
  if (shape.declared === true) return 'declared'
  if (isAnyTypeRename(input, shape)) return 'any_type_rename'
  if (shape.declared === false) return 'undeclared'
  return 'unknown'
}

function isAnyTypeRename(
  input: Pick<INodeInputSlot, 'name'>,
  shape: Record<string, unknown>,
): boolean {
  const { docInputs, liveInputs } = shape
  if (input.name === '*' || !Array.isArray(docInputs)) return false
  if (Array.isArray(liveInputs) && liveInputs.includes('*')) return false
  return docInputs.includes('*')
}

function reachableIntentGraph(
  graph: LGraph,
  graphId: string,
): LGraph | Subgraph | null {
  if (graphId === graph.id) return graph
  const registered = findSubgraphByUuid(graph, graphId)
  if (registered) return registered
  const path = findSubgraphNodePathById(graph, graphId)
  return path ? traverseSubgraphPath(graph, path) : null
}

function isValueWidgetWrite(
  owner: LGraphNode | null,
  event: IntentOf<'set_widget'>,
): boolean {
  const rootGraphId = owner?.graph?.rootGraph.id ?? event.graphId
  const stored = useWidgetValueStore().getWidget(
    widgetId(rootGraphId, event.nodeId, event.name),
  )
  const widget = owner?.widgets?.find(
    (candidate) => candidate.name === event.name,
  )
  if (owner?.isSubgraphNode()) return isValueWidget(widget, stored)
  return isReplicatedValueWidget(widget, stored)
}

function promotedHostWrite(
  node: LGraphNode,
  event: IntentOf<'set_widget'>,
  deps: Pick<DocOpMinterDeps, 'docPromotedWidgets' | 'mayWritePromotedHost'>,
): PromotedHostWrite | PromotedWriteRefusal {
  const hostInputs = promotedHostInputs(node)
  const valueIndex = hostInputs.findIndex(
    ({ input }) => input.name === event.name,
  )
  const liveNames = hostInputs.map(({ input }) => input.name)
  if (valueIndex === -1) return { reason: 'unpromoted_widget', liveNames }
  if (!deps.mayWritePromotedHost(event.nodeId))
    return { reason: 'doc_not_synced' }
  const doc = deps.docPromotedWidgets(event.nodeId)
  if (doc === null) return promotedHostPayload(node, event.nodeId, valueIndex)
  return (
    documentPromotedPayload(node, event.nodeId, valueIndex, liveNames, doc) ?? {
      reason: 'layout_drift',
      liveNames,
      doc,
    }
  )
}

function documentPromotedPayload(
  node: LGraphNode,
  nodeId: NodeId,
  valueIndex: number,
  liveNames: readonly string[],
  doc: DocPromotedWidgets,
): PromotedHostWrite | null {
  if (documentAcceptsLiveIndex(doc, liveNames))
    return promotedHostPayload(node, nodeId, valueIndex)
  const docIndexes = indexesPastDeletedInteriors(node, doc, liveNames)
  if (docIndexes === null || doc.valueCount === null) return null
  return promotedHostPayload(node, nodeId, valueIndex, {
    docIndexes,
    valueCount: doc.valueCount,
  })
}

function indexesPastDeletedInteriors(
  node: LGraphNode,
  doc: DocPromotedWidgets,
  liveNames: readonly string[],
): number[] | null {
  if (!node.isSubgraphNode()) return null
  const docUnbacked = new Set(doc.unbackedNames ?? [])
  const liveUnbacked = uniqueUnbackedNames(node.subgraph.inputs)
  return docIndexesPastUnbacked(
    doc.promotedNames,
    doc.valueCount,
    liveNames,
    (name) => docUnbacked.has(name) && liveUnbacked.has(name),
  )
}

function promotedHostPayload(
  node: LGraphNode,
  nodeId: NodeId,
  valueIndex: number,
  mapping?: { docIndexes: readonly number[]; valueCount: number },
): PromotedHostWrite {
  const live = promotedHostInputs(node).map((input, index) => {
    if (index === valueIndex) return undefined
    const value = input.readValue()
    return isWidgetValue(value) ? value : undefined
  })
  if (!mapping)
    return {
      value_index: valueIndex,
      instance_path: [String(nodeId)],
      host_widgets_values: live,
    }
  const { docIndexes, valueCount } = mapping
  const host_widgets_values: unknown[] = Array.from({ length: valueCount })
  for (const [index, docIndex] of docIndexes.entries())
    host_widgets_values[docIndex] = live[index]
  return {
    value_index: docIndexes[valueIndex],
    instance_path: [String(nodeId)],
    host_widgets_values,
  }
}

/**
 * Whether a live index is a safe index into the document's array.
 *
 * Two independent ways it is not, and the document answers both:
 *
 * - The array is sized for a different set of widgets. Checked against
 *   `valueCount`, the same cardinality invariant `applyHostWidgets` enforces
 *   on the way in.
 * - The promoted name sequence is different. Definition order combined with
 *   the instance's stored input mirror identifies the exact names behind the
 *   positional array, catching same-cardinality demote/promote swaps as well
 *   as `reorderSubgraphInputsByWidgetOrder` permutations.
 *
 * A document holding no array yet is sized by nothing, but it is NOT ordered
 * by nothing: the first write seeds the whole array from `host_widgets_values`
 * in live order, and a reload reads it back in the DEFINITION's order
 * (`_applyPromotedWidgetValues`). A reorder permutes the live definition
 * without minting, so the document's copy still holds the old order — seeding
 * against it would land every value on a neighbor. Only a document that
 * declares no definition at all leaves the live order unopposed.
 *
 * A refused write is dropped before enqueue so its `opaque_widgets` rejection
 * cannot abort unrelated operations in the same batch.
 */
function documentAcceptsLiveIndex(
  doc: DocPromotedWidgets | null,
  liveNames: readonly string[],
): boolean {
  if (doc === null) return true
  const namesMatch =
    doc.promotedNames != null &&
    doc.promotedNames.length === liveNames.length &&
    doc.promotedNames.every((name, index) => name === liveNames[index])
  if (doc.valueCount === 0) return doc.promotedNames === undefined || namesMatch
  return doc.valueCount === liveNames.length && namesMatch
}

interface UnresolvedOwnerRoots {
  boundRootGraphId: string | null
  visibleRootGraphId: string
  ownerRootGraphId: string | null
  ownerResolved: boolean
  intentGraphRegistered: boolean
}

function routedWidgetOperation(
  graph: LGraph,
  rootGraphId: string,
  event: IntentOf<'set_widget'>,
  node: LGraphNode | null,
  deps: Pick<DocOpMinterDeps, 'docPromotedWidgets' | 'mayWritePromotedHost'>,
): GraphOperation | PromotedWriteRefusal | { unresolvedGraphId: string } {
  const operation = {
    op: 'set_widget',
    node_id: event.nodeId,
    widget: event.name,
    value: event.value,
  } as const
  const owningGraphId = node?.graph?.id ?? event.graphId
  if (owningGraphId === rootGraphId) {
    if (!node?.isSubgraphNode()) return operation
    const promoted = promotedHostWrite(node, event, deps)
    return 'reason' in promoted ? promoted : { ...operation, promoted }
  }
  const subgraphNodePath = findSubgraphNodePathById(graph, owningGraphId)
  if (subgraphNodePath === null || subgraphNodePath.length === 0)
    return { unresolvedGraphId: owningGraphId }
  const [head, ...rest] = subgraphNodePath
  return {
    ...operation,
    path: [head, ...rest, String(event.nodeId)],
    inner_widget: event.name,
  }
}

function isInteriorRoute(route: string[]): route is [string, ...string[]] {
  return route.length > 0
}

function withoutCanceledAdd<Op extends PendingOp>(
  pending: Op[],
  nodeId: NodeId,
  interior = false,
): Op[] {
  const canceledLinkIds = new Set<WireNodeId>()
  for (const entry of pending) {
    if (entry.kind !== 'connect' || !!entry.interior !== interior) continue
    const { from_node, to_node, link_id } = entry.operation
    if (from_node === nodeId || to_node === nodeId) canceledLinkIds.add(link_id)
  }
  return pending.filter((entry) => {
    switch (entry.kind) {
      case 'add_node':
        return (
          entry.node.id !== nodeId || isInteriorRoute(entry.route) !== interior
        )
      case 'connect':
        return !canceledLinkIds.has(entry.operation.link_id)
      case 'disconnect':
        return (
          interior ||
          (entry.operation.to_node !== nodeId &&
            !canceledLinkIds.has(entry.operation.link_id))
        )
      case 'op':
      case 'promoted_write':
        return true
    }
  })
}

function isQueuedConnect(entry: PendingOp, linkId: WireNodeId): boolean {
  return entry.kind === 'connect' && entry.operation.link_id === linkId
}

function canvasReplaced(graph: LGraph, event: IntentOf<'set_widget'>): boolean {
  const eventGraph = reachableIntentGraph(graph, event.graphId)
  const host = eventGraph ? findNodeInHierarchy(eventGraph, event.nodeId) : null
  const input = host?.inputs.find((slot) => slot.name === event.name)
  const stored = input?.widgetId
    ? useWidgetValueStore().getWidget(input.widgetId)
    : undefined
  return stored !== undefined && !isEqual(stored.value, event.value)
}

type RestoredGraph = GraphRestore['previous']
type RestoredScope = Pick<RestoredGraph, 'nodes' | 'links'>
type SerializedNode = RestoredGraph['nodes'][number]

interface SerializedLink {
  id: number
  origin_id: string
  target_id: string
  target_slot: number
}

interface SerializedGraph {
  nodes: ReadonlyMap<string, SerializedNode>
  links: ReadonlyMap<number, SerializedLink>
}

function serializedGraph(state: RestoredScope): SerializedGraph {
  const links = (state.links ?? []).map((link): SerializedLink => {
    const [id, originId, targetId, targetSlot] = Array.isArray(link)
      ? [link[0], link[1], link[3], link[4]]
      : [link.id, link.origin_id, link.target_id, link.target_slot]
    return {
      id,
      origin_id: String(originId),
      target_id: String(targetId),
      target_slot: targetSlot,
    }
  })
  return {
    nodes: new Map(state.nodes.map((node) => [String(node.id), node])),
    links: new Map(links.map((link) => [link.id, link])),
  }
}

function subgraphInteriors(state: RestoredGraph): Map<string, RestoredScope> {
  return new Map(
    (state.definitions?.subgraphs ?? []).flatMap(
      (definition): [string, RestoredScope][] =>
        hasRestoredScope(definition) ? [[definition.id, definition]] : [],
    ),
  )
}

function hasRestoredScope<T extends object>(
  definition: T,
): definition is T & RestoredScope {
  return 'nodes' in definition && Array.isArray(definition.nodes)
}

function sameLinkEnds(
  link: SerializedLink,
  other: SerializedLink | undefined,
): boolean {
  return (
    other !== undefined &&
    link.origin_id === other.origin_id &&
    link.target_id === other.target_id &&
    link.target_slot === other.target_slot
  )
}

function serializedInput(
  graph: SerializedGraph,
  link: SerializedLink,
): Pick<INodeInputSlot, 'name'> | undefined {
  return graph.nodes.get(link.target_id)?.inputs?.[link.target_slot]
}

function nodeFieldWrites(
  previous: SerializedNode,
  next: SerializedNode,
  liveTitle: string,
): NodeFieldWrite[] {
  const writes: NodeFieldWrite[] = []
  if (previous.title !== next.title)
    writes.push({ field: 'title', value: liveTitle })
  if (previous.mode !== next.mode)
    writes.push({ field: 'mode', value: next.mode })
  for (const flag of ['collapsed', 'pinned'] as const) {
    const value = next.flags[flag] ?? null
    if ((previous.flags[flag] ?? null) !== value)
      writes.push({ field: `flags.${flag}`, value })
  }
  return writes
}

function namedWidgetValues(node: SerializedNode): ReadonlyMap<string, unknown> {
  const named: unknown = node.widgets_values_named
  return new Map(
    named !== null && typeof named === 'object' ? Object.entries(named) : [],
  )
}

export function attachDocOpMinter(deps: DocOpMinterDeps): DocOpMinter {
  let pending: PendingOp[] = []
  let heldRestores: {
    workflow: ComfyWorkflow
    operations: GraphOperation[]
  } | null = null
  const pendingAdds = new Map<string, LGraphNode>()
  const pendingGrownSlots = new Map<string, PendingGrownSlot>()
  const confirmedBlankSlots = new WeakMap<PendingLinkOp, number>()
  const releasedLinkOps = new WeakMap<PendingLinkOp, DeferredLinkInput>()
  const pendingWidgetValues = new Map<string, PendingWidgetValue>()
  const reported = new Set<string>()
  const reportedRefusals = new Set<string>()
  const reportedPositionalDrops = new Set<string>()
  const heldPromotedWrites = new Map<string, HeldPromotedWrite>()
  let heldRetryTimer: ReturnType<typeof setTimeout> | null = null
  let heldInteriorDeletes: HeldInteriorDelete[] = []
  let heldDeleteRetryTimer: ReturnType<typeof setTimeout> | null = null
  let grownSlotRetryTimer: ReturnType<typeof setTimeout> | null = null
  let flushScheduled = false
  let detached = false

  // A blank name can repeat, and a live index can be reused before the
  // host confirms the grow. Keep the key stable across both changes.
  const blankInputIds = new WeakMap<Pick<INodeInputSlot, 'name'>, number>()
  let nextBlankInputId = 0

  function grownSlotKey(
    rootGraphId: string,
    nodeId: NodeId,
    input: Pick<INodeInputSlot, 'name'>,
  ): string {
    const key = [rootGraphId, String(nodeId), input.name]
    if (input.name !== '') return JSON.stringify(key)
    let id = blankInputIds.get(input)
    if (id === undefined) {
      id = nextBlankInputId++
      blankInputIds.set(input, id)
    }
    return JSON.stringify([...key, id])
  }

  function uniqueBlankSlot(
    node: LGraphNode | undefined | null,
    input: Pick<INodeInputSlot, 'name'> | undefined,
  ): number | undefined {
    if (!node || input?.name !== '') return undefined
    const inputs = node.inputs
    const slot = inputs.indexOf(input as INodeInputSlot)
    return slot >= 0 && inputs.lastIndexOf(input as INodeInputSlot) === slot
      ? slot
      : undefined
  }

  function addressesGrownInput(
    state: PendingGrownSlot,
    inputName: string,
    inputSlot: number,
  ): boolean {
    if (state.inputName !== inputName) return false
    if (inputName !== '') return true
    const node = deps.getGraph()?.getNodeById(state.nodeId)
    return uniqueBlankSlot(node, state.input) === inputSlot
  }

  function isBlankGrowName(name: string | undefined): boolean {
    return name === '' || isNumberedBlankGrow(name)
  }

  // Several blank grows can be in flight. A new blank alone cannot
  // identify which one arrived, or its document index after a live shift.
  function confirmedGrowSlot(state: PendingGrownSlot): number | undefined {
    const names = deps.docInputNames(state.nodeId)
    if (!names) return undefined
    if (state.inputName !== '') {
      const slot = names.indexOf(state.inputName)
      return slot < 0 ? undefined : slot
    }
    const slot = deps.docGrowSlot?.(state.nodeId, String(state.growLinkId))
    return slot !== undefined &&
      slot >= state.documentInputCount &&
      isBlankGrowName(names[slot])
      ? slot
      : undefined
  }

  function widgetValueKey(nodeId: NodeId, widgetName: string): string {
    return JSON.stringify([String(nodeId), widgetName])
  }

  /**
   * True while the document still reads what it read when the write was
   * minted, which is the only state in which that write can still be the
   * next one to land. A document that reflects the written value has settled
   * it; any other value superseded it.
   */
  function widgetWriteInFlight(pending: PendingWidgetValue): boolean {
    const documentValue = deps.docWidgetValue(
      pending.nodeId,
      pending.widgetName,
    )
    return (
      isEqual(documentValue, pending.documentValueAtWrite) &&
      !isEqual(documentValue, pending.value)
    )
  }

  /** Drops recorded writes the document has settled or superseded. */
  function retireSettledWidgetValues(): void {
    for (const [key, pending] of pendingWidgetValues)
      if (!widgetWriteInFlight(pending)) pendingWidgetValues.delete(key)
  }

  /**
   * Whether the bound document will carry this selector value by the time the
   * grow lands. An in-flight selector write decides it, because that write is
   * what the document reads next; otherwise the document's own value does.
   */
  function documentMatchesSelection(
    nodeId: NodeId,
    selection: DynamicComboSelection,
  ): boolean {
    const key = widgetValueKey(nodeId, selection.widget)
    const pending = pendingWidgetValues.get(key)
    if (pending && !widgetWriteInFlight(pending))
      pendingWidgetValues.delete(key)
    const inFlight = pendingWidgetValues.get(key)
    if (inFlight) return isEqual(inFlight.value, selection.value)
    return isEqual(
      deps.docWidgetValue(nodeId, selection.widget),
      selection.value,
    )
  }

  function releaseGrownSlot(state: PendingGrownSlot): boolean {
    const slot = confirmedGrowSlot(state)
    if (slot === undefined) return false
    pendingGrownSlots.delete(state.key)
    for (const deferred of state.deferred) {
      if (state.inputName === '') confirmedBlankSlots.set(deferred, slot)
      releasedLinkOps.set(deferred, deferredLinkInput(state))
      schedule(deferred)
    }
    return true
  }

  function deferredLinkInput(state: PendingGrownSlot): DeferredLinkInput {
    return {
      rootGraphId: state.rootGraphId,
      nodeId: String(state.nodeId),
      inputName: state.inputName,
    }
  }

  function endDeferredLinkIntent(state: PendingGrownSlot): void {
    if (state.deferred.length > 0)
      deps.onDeferredLinkIntentEnded?.(deferredLinkInput(state))
  }

  function noteDroppedEdits(state: PendingGrownSlot): void {
    if (state.deferred.length > 0 && state.workflowId !== null)
      deps.onWorkflowEditsDropped?.(state.workflowId, deferredLinkInput(state))
  }

  function dropRetargetedGrownSlot(state: PendingGrownSlot): boolean {
    const boundRootGraphId =
      deps.boundRootGraphId() ?? deps.getGraph()?.rootGraph.id ?? null
    if (boundRootGraphId === null || boundRootGraphId === state.rootGraphId)
      return false
    const key = state.key
    pendingGrownSlots.delete(key)
    endDeferredLinkIntent(state)
    const sameWorkflow =
      state.workflowId !== null &&
      state.workflowId === (deps.boundWorkflowId?.() ?? null)
    if (sameWorkflow) noteDroppedEdits(state)
    reportOnce(
      `dynamic_slot_workflow_changed:${key}`,
      `Grown input ${state.inputName} of node ${String(state.nodeId)} belongs to graph ${state.rootGraphId}, which is no longer bound; dropping its deferred link operations rather than replaying them into ${boundRootGraphId}`,
      'agent_crdt_link_slot_workflow_changed',
      {
        nodeId: state.nodeId,
        input: state.inputName,
        rootGraphId: state.rootGraphId,
        boundRootGraphId,
        operations: state.deferred.map(({ kind }) => kind),
      },
      reported,
      {
        slot_divergence: 'workflow_changed',
        same_workflow:
          state.workflowId === null ? 'unknown' : String(sameWorkflow),
      },
    )
    return true
  }

  function dropExpiredGrownSlot(state: PendingGrownSlot): boolean {
    if (performance.now() - state.since < PROMOTED_WRITE_CATCH_UP_DEADLINE_MS)
      return false
    const key = state.key
    pendingGrownSlots.delete(key)
    endDeferredLinkIntent(state)
    noteDroppedEdits(state)
    // The host applies a grow whose source it lacks as a delete-wins no-op,
    // so the slot never appears; that differs from a grow still in transit.
    const sourceInDocument = deps.docInputNames(state.sourceNodeId) !== null
    reportOnce(
      `dynamic_slot_timeout:${key}`,
      `Grown input ${state.inputName} of node ${String(state.nodeId)} never reached the bound document; dropping its deferred link operations`,
      'agent_crdt_link_slot_not_in_doc',
      {
        nodeId: state.nodeId,
        input: state.inputName,
        sourceNodeId: state.sourceNodeId,
        sent: state.sent,
        operations: state.deferred.map(({ kind }) => kind),
      },
      reported,
      {
        slot_divergence: 'grow_timeout',
        grow_source: sourceInDocument ? 'in_document' : 'missing',
        grow_followups: state.deferred.length > 0 ? 'dropped' : 'none',
      },
    )
    return true
  }

  function retryGrownSlots(): void {
    grownSlotRetryTimer = null
    if (detached) return
    if (!deps.isDocBound()) {
      holdGrownSlotsWhileUndeliverable()
      return
    }
    let waiting = false
    for (const state of pendingGrownSlots.values()) {
      if (dropRetargetedGrownSlot(state)) continue
      if (releaseGrownSlot(state) || dropExpiredGrownSlot(state)) continue
      waiting = true
    }
    if (waiting)
      grownSlotRetryTimer = setTimeout(retryGrownSlots, PROMOTED_WRITE_RETRY_MS)
  }

  function holdGrownSlotsWhileUndeliverable(): void {
    if (deps.boundRootGraphId() === null) {
      pendingGrownSlots.clear()
      return
    }
    const now = performance.now()
    for (const state of pendingGrownSlots.values()) state.since = now
    retryGrownSlotsSoon()
  }

  function retryGrownSlotsSoon(): void {
    if (grownSlotRetryTimer !== null) return
    grownSlotRetryTimer = setTimeout(retryGrownSlots, PROMOTED_WRITE_RETRY_MS)
  }

  function schedule(op: PendingOp): void {
    pending.push(op)
    if (flushScheduled) return
    flushScheduled = true
    queueMicrotask(flush)
  }

  function mintAddNodeOperation({
    graph,
    node,
    route,
  }: PendingAdd): GraphOperation | null {
    if (node.graph !== graph) return null
    const snapshot = wireNodeSnapshot(node, (counts) =>
      reportOnce(
        `positional:${node.type}`,
        'agent_wire_positional_values_dropped',
        'agent_wire_positional_values_dropped',
        { nodeType: node.type, ...counts },
        reportedPositionalDrops,
      ),
    )
    if (!snapshot) {
      const key = `snapshot:${nodeKey(graph.id, node.id)}`
      if (reported.has(key)) return null
      reported.add(key)
      reportLostEdit('mint_divergence', [{ op: 'add_node' }], {
        code: 'missing_node_snapshot',
        errorType: 'agent_crdt_node_snapshot_missing',
        graphId: graph.id,
        nodeId: node.id,
      })
      return null
    }
    return {
      op: 'add_node',
      ...(isInteriorRoute(route) ? { path: route } : {}),
      node_id: node.id,
      class_type: snapshot.type,
      pos: [node.pos[0], node.pos[1]],
      node: snapshot,
    }
  }

  function serializedDefinition(subgraph: Subgraph): SubgraphDefinition | null {
    try {
      const definition: SubgraphDefinition = JSON.parse(
        JSON.stringify(subgraph.asSerialisable()),
      )
      return {
        ...definition,
        nodes: definition.nodes.map((node) =>
          typeof node === 'object' && node !== null
            ? omitDocumentBookkeeping(node)
            : node,
        ),
      }
    } catch (error) {
      reportError(error, {
        surface: 'agent',
        errorType: 'agent_crdt_subgraph_definition_unserializable',
        context: { definitionId: subgraph.id },
      })
      return null
    }
  }

  function mintMissingDefinitions(
    hosts: readonly SubgraphNode[],
  ): GraphOperation[] {
    const operations: GraphOperation[] = []
    const available = new Map<string, boolean>()
    const define = (subgraph: Subgraph): boolean => {
      const settled = available.get(subgraph.id)
      if (settled !== undefined) return settled
      available.set(subgraph.id, false)
      const dependenciesAvailable = subgraph.nodes
        .filter((node) => node.isSubgraphNode())
        .map((node) => define(node.subgraph))
        .every(Boolean)
      if (deps.docHasSubgraphDefinition(subgraph.id)) {
        available.set(subgraph.id, true)
        return true
      }
      const definition = dependenciesAvailable
        ? serializedDefinition(subgraph)
        : null
      if (!definition) return false
      operations.push({
        op: 'define_subgraph',
        subgraph_id: subgraph.id,
        subgraph_definition: definition,
      })
      available.set(subgraph.id, true)
      return true
    }
    for (const host of hosts) define(host.subgraph)
    return operations
  }

  function flush(): void {
    flushScheduled = false
    reported.clear()
    const batch = pending
    pending = []
    pendingAdds.clear()
    if (detached) return
    const unminted = new Map<string, DeferredLinkInput>()
    const operations = resolvePendingOps(batch, unminted)
    for (const state of pendingGrownSlots.values()) {
      if (state.sent) continue
      state.sent = operations.some(
        (operation) =>
          operation.op === 'connect' &&
          operation.link_id === state.growLinkId &&
          'grow' in operation,
      )
    }
    if (operations.length > 0) deps.enqueue(operations)
    for (const input of unminted.values())
      deps.onDeferredLinkIntentEnded?.(input)
  }

  function addressReleasedLinkOperation(
    entry: PendingLinkOp,
    unminted: Map<string, DeferredLinkInput> | undefined,
  ): GraphOperation[] {
    const minted = addressLinkOperation(entry)
    const released = releasedLinkOps.get(entry)
    if (minted.length === 0 && released !== undefined)
      unminted?.set(
        JSON.stringify([
          released.rootGraphId,
          released.nodeId,
          released.inputName,
        ]),
        released,
      )
    return minted
  }

  function resolvePendingOps(
    batch: readonly PendingOp[],
    unminted?: Map<string, DeferredLinkInput>,
  ): GraphOperation[] {
    const hosts: SubgraphNode[] = []
    const unmintedAdds = new Set<string>()
    const operations = batch.flatMap((entry): GraphOperation[] => {
      switch (entry.kind) {
        case 'op':
          return [entry.operation]
        case 'promoted_write':
          return settledPromotedWrite(entry)
        case 'connect':
          if (entry.interior && dependsOnUnmintedAdd(entry, unmintedAdds))
            return []
          return addressLinkOperation(entry)
        case 'disconnect':
          return addressReleasedLinkOperation(entry, unminted)
        case 'add_node': {
          const operation = mintAddNodeOperation(entry)
          if (!operation) {
            unmintedAdds.add(nodeKey(entry.graph.id, entry.node.id))
            return []
          }
          if (entry.node.isSubgraphNode()) hosts.push(entry.node)
          return [operation]
        }
      }
    })
    operations.push(...mintMissingDefinitions(hosts))
    return operations
  }

  function dependsOnUnmintedAdd(
    { operation, interior }: Extract<PendingLinkOp, { kind: 'connect' }>,
    unmintedAdds: ReadonlySet<string>,
  ): boolean {
    if (!interior) return false
    return [operation.from_node, operation.to_node].some((nodeId) =>
      unmintedAdds.has(nodeKey(interior.graphId, String(nodeId))),
    )
  }

  function reportOnce(
    key: string,
    message: string,
    errorType: string,
    context: Record<string, unknown>,
    budget: Set<string> = reported,
    tags?: Record<string, string>,
  ): void {
    if (budget.has(key)) return
    budget.add(key)
    reportError(new Error(message), {
      surface: 'agent',
      errorType,
      context,
      ...(tags ? { tags } : {}),
    })
  }

  function noteVisibleUnboundEdit(eventRootGraphId: string): void {
    const rootGraph = deps.getGraph()?.rootGraph
    if (eventRootGraphId === rootGraph?.id)
      deps.onUnboundVisibleIntent?.(rootGraph)
  }

  function isBoundRootGraph(
    graph: LGraph,
    action: string,
    entityId: NodeId | string | number,
  ): boolean {
    const boundRootGraphId = deps.boundRootGraphId()
    const rootGraphId = graph.rootGraph.id
    if (boundRootGraphId === null || rootGraphId === boundRootGraphId)
      return true
    noteVisibleUnboundEdit(rootGraphId)
    reportOnce(
      `${action}:${rootGraphId}:${boundRootGraphId}`,
      `${action} targets graph ${rootGraphId}, not the bound document's root graph ${boundRootGraphId}; refusing to mint`,
      'agent_crdt_op_for_unbound_graph',
      { graphId: rootGraphId, boundRootGraphId, entityId },
    )
    return false
  }

  function reportUnrepresentableInterior(
    graph: LGraph,
    action: string,
    entityId: NodeId | string | number,
    reason?: InteriorRefusal,
  ): void {
    reportOnce(
      `${action}:${graph.id}:interior${reason ? `:${reason}` : ''}`,
      `Subgraph-interior ${action} has no wire op; the bound doc diverges from the local graph`,
      `agent_crdt_unrepresentable_subgraph_${action}`,
      { graphId: graph.rootGraph.id, ownerGraphId: graph.id, entityId },
      reported,
      reason ? { reason } : undefined,
    )
  }

  /** True when `graph` is the bound document's root graph. */
  function isMintableRootScope(
    graph: LGraph,
    action: string,
    entityId: NodeId | string | number,
  ): boolean {
    if (!isBoundRootGraph(graph, action, entityId)) return false
    if (graph.isRootGraph) return true
    reportUnrepresentableInterior(graph, action, entityId)
    return false
  }

  function hostsOfDefinition(graph: LGraph): LGraphNode[] {
    const definitionId = graph.id
    const rootGraph = graph.rootGraph
    const hosts: LGraphNode[] = []
    const count = (scope: LGraph) => {
      for (const node of scope.nodes)
        if (node.isSubgraphNode() && node.subgraph.id === definitionId)
          hosts.push(node)
    }
    count(rootGraph)
    for (const subgraph of rootGraph.subgraphs.values()) count(subgraph)
    return hosts
  }

  const pendingRefusedRestores = new Map<
    string,
    { previous: unknown; value: unknown; timer: ReturnType<typeof setTimeout> }
  >()
  let restoringIntents = false

  function refusedRestoreKey(event: IntentOf<'set_widget'>): string {
    return `${event.graphId}:${event.nodeId}:${event.name}`
  }

  function rebaseRefusedRestore(event: IntentOf<'set_widget'>): void {
    const key = refusedRestoreKey(event)
    const queued = pendingRefusedRestores.get(key)
    if (!queued) return
    if (isWidgetValue(event.value)) {
      queued.previous = event.value
      return
    }
    clearTimeout(queued.timer)
    pendingRefusedRestores.delete(key)
  }

  function scheduleRefusedRestore(
    owner: LGraphNode,
    event: IntentOf<'set_widget'>,
  ): void {
    const { name, value, previous } = event
    if (previous === undefined || !isWidgetValue(previous)) return
    const graph = owner.graph
    const key = refusedRestoreKey(event)
    const queued = pendingRefusedRestores.get(key)
    if (queued) {
      queued.value = value
      return
    }
    const entry = {
      previous,
      value,
      timer: setTimeout(() => {
        pendingRefusedRestores.delete(key)
        if (detached || !deps.isEnabled() || !deps.isDocBound()) return
        if (owner.graph !== graph) return
        if (
          !Object.is(toRaw(getNodeWidgetValue(owner, name)), toRaw(entry.value))
        )
          return
        try {
          withGraphIntentSource('agent-remote', () =>
            setNodeWidgetValue(owner, name, entry.previous),
          )
        } catch (error) {
          reportError(error, {
            surface: 'agent',
            errorType: 'agent_crdt_refused_widget_restore_failed',
            context: { nodeId: owner.id, name },
          })
        }
      }),
    }
    pendingRefusedRestores.set(key, entry)
  }

  function refusedSharedInteriorWrite(
    routed: GraphOperation,
    owner: LGraphNode | null,
    event: IntentOf<'set_widget'>,
  ): boolean {
    if (!('path' in routed) || !owner?.graph) return false
    if (hostsOfDefinition(owner.graph).length < 2) return false
    refuseInteriorWidgetWrite(owner, owner.graph, event)
    return true
  }

  function refuseInteriorWidgetWrite(
    owner: LGraphNode,
    graph: LGraph,
    event: IntentOf<'set_widget'>,
    reason?: InteriorRefusal,
  ): void {
    reportUnrepresentableInterior(graph, 'set_widget', event.nodeId, reason)
    if (!isAutomaticWidgetWrite()) {
      if (!restoringIntents) scheduleRefusedRestore(owner, event)
      deps.onWidgetWriteRefused(event.nodeId, event.name)
    }
  }

  function soleRootHost(graph: LGraph): LGraphNode | null {
    const hosts = hostsOfDefinition(graph)
    return hosts.length === 1 && hosts[0].graph === graph.rootGraph
      ? hosts[0]
      : null
  }

  function soleInteriorRoute(
    graph: LGraph,
    interiorNodeId: NodeId | string,
    interiorLinkIds: readonly WireNodeId[],
  ): [string] | null {
    const host = soleRootHost(graph)
    if (!host) return null
    const accepts = deps.docRoutesInteriorThroughHost?.(
      host.id,
      graph.id,
      interiorNodeId,
      interiorLinkIds,
    )
    return accepts ? [String(host.id)] : null
  }

  function addNodeRoute(graph: LGraph, node: LGraphNode): string[] | null {
    if (!isBoundRootGraph(graph, 'node_create', node.id)) return null
    if (graph.isRootGraph) return []
    const host = node.isSubgraphNode() ? null : soleRootHost(graph)
    if (
      host &&
      deps.docAddsInteriorThroughHost?.({
        hostId: host.id,
        definitionId: graph.id,
        interiorNodeId: node.id,
      }) === true
    )
      return [String(host.id)]
    const reason: InteriorRefusal = node.isSubgraphNode()
      ? 'nested_subgraph'
      : host
        ? 'doc_refused'
        : 'no_sole_host'
    reportUnrepresentableInterior(graph, 'node_create', node.id, reason)
    return null
  }

  function deleteNodeRoute(
    graph: LGraph,
    nodeId: NodeId | string,
    removedLinks: readonly WireNodeId[],
    type: string | undefined,
  ): DeleteTarget | null {
    if (!isBoundRootGraph(graph, 'node_delete', nodeId)) return null
    if (graph.isRootGraph) return { route: [], nodeId }
    const target = interiorDeleteRoute(graph, nodeId, removedLinks, type)
    if (target) return target
    const doc = deps.boundDoc?.()
    if (doc && !doc.caughtUp) {
      holdInteriorDelete({
        graph,
        rootGraphId: graph.rootGraph.id,
        nodeId,
        type,
        removedLinks,
        doc: doc.identity,
        heldSince: performance.now(),
      })
      return null
    }
    reportUnrepresentableInterior(
      graph,
      'node_delete',
      nodeId,
      routeRefusal(graph, doc ?? null),
    )
    return null
  }

  /** The first gate of `interiorDeleteRoute` that refused. */
  function routeRefusal(graph: LGraph, doc: BoundDoc | null): InteriorRefusal {
    if (!soleRootHost(graph)) return 'no_sole_host'
    if (!doc) return 'doc_unbound'
    return doc.integrated && deps.docRoutesInteriorThroughHost
      ? 'doc_refused'
      : 'doc_unread'
  }

  function heldDeleteRefusal(
    graph: LGraph,
    doc: BoundDoc | null,
    held: HeldInteriorDelete,
  ): InteriorRefusal {
    if (!doc) return 'doc_unbound'
    if (doc.identity !== held.doc) return 'doc_replaced'
    if (deps.boundRootGraphId() !== held.rootGraphId) return 'root_switched'
    return doc.caughtUp ? routeRefusal(graph, doc) : 'catch_up_timeout'
  }

  function interiorDeleteRoute(
    graph: LGraph,
    nodeId: NodeId | string,
    removedLinks: readonly WireNodeId[],
    type: string | undefined,
  ): DeleteTarget | null {
    const host = soleRootHost(graph)
    const docId = host
      ? renumberedInteriorId(graph, host, nodeId, type, removedLinks)
      : 'same'
    if (host && docId !== null && docId !== 'same')
      return { route: [String(host.id)], nodeId: docId }
    const route =
      (docId === 'same'
        ? soleInteriorRoute(graph, nodeId, removedLinks)
        : null) ?? unechoedAddRoute(graph, nodeId, true)
    return route ? { route, nodeId } : null
  }

  function renumberedInteriorId(
    graph: LGraph,
    host: LGraphNode,
    nodeId: NodeId | string,
    type: string | undefined,
    links: readonly WireNodeId[] = [],
  ): RenumberedInteriorId {
    if (!deps.docRenumberedInteriorId) return 'same'
    return deps.docRenumberedInteriorId(
      { hostId: host.id, definitionId: graph.id, interiorNodeId: nodeId },
      type,
      links,
    )
  }

  /** The document id an interior edit addresses `node` under, or null when the pairing cannot tell. */
  function settledInteriorDocId(
    graph: LGraph,
    host: LGraphNode,
    node: LGraphNode,
  ): NodeId | string | null {
    const docId = renumberedInteriorId(graph, host, node.id, node.type)
    if (docId === null) return null
    if (docId !== 'same') return docId
    return soleInteriorRoute(graph, node.id, []) ? node.id : null
  }

  function holdInteriorDelete(held: HeldInteriorDelete): void {
    heldInteriorDeletes.push(held)
    if (heldDeleteRetryTimer !== null) return
    heldDeleteRetryTimer = setTimeout(
      retryHeldInteriorDeletes,
      PROMOTED_WRITE_RETRY_MS,
    )
  }

  function supersedeHeldInteriorDelete(
    graph: LGraph,
    nodeId: NodeId | string,
  ): void {
    heldInteriorDeletes = heldInteriorDeletes.filter(
      (held) =>
        held.rootGraphId !== graph.rootGraph.id ||
        held.graph.id !== graph.id ||
        String(held.nodeId) !== String(nodeId),
    )
  }

  function retryHeldInteriorDeletes(): void {
    heldDeleteRetryTimer = null
    if (detached) return
    const held = heldInteriorDeletes
    heldInteriorDeletes = []
    for (const entry of held) retryHeldInteriorDelete(entry)
  }

  function retryHeldInteriorDelete(entry: HeldInteriorDelete): void {
    const { nodeId, removedLinks } = entry
    const graph =
      entry.graph.rootGraph.subgraphs.get(entry.graph.id) ?? entry.graph
    if (graph.getNodeById(toNodeId(String(nodeId)))) return
    const doc = deps.boundDoc?.()
    const sameDoc =
      doc?.identity === entry.doc &&
      deps.boundRootGraphId() === entry.rootGraphId
    if (sameDoc && !doc.caughtUp) {
      if (
        performance.now() - entry.heldSince <
        PROMOTED_WRITE_CATCH_UP_DEADLINE_MS
      ) {
        holdInteriorDelete(entry)
        return
      }
    }
    const target =
      sameDoc && doc.caughtUp
        ? interiorDeleteRoute(graph, nodeId, removedLinks, entry.type)
        : null
    if (!target) {
      reportUnrepresentableInterior(
        graph,
        'node_delete',
        nodeId,
        heldDeleteRefusal(graph, doc ?? null, entry),
      )
      return
    }
    schedule({
      kind: 'op',
      operation: deleteNodeOperation(target.route, target.nodeId, removedLinks),
    })
  }

  function unechoedAddRoute(
    graph: LGraph,
    nodeId: NodeId | string,
    take = false,
  ): [string] | null {
    const host = soleRootHost(graph)
    if (!host) return null
    const unechoed = deps.unechoedInteriorAdd?.(
      { hostId: host.id, definitionId: graph.id, interiorNodeId: nodeId },
      take,
    )
    return unechoed ? [String(host.id)] : null
  }

  function deleteNodeOperation(
    route: string[],
    nodeId: WireNodeId,
    removedLinks: readonly WireNodeId[],
  ): GraphOperation {
    return {
      op: 'delete_node',
      ...(isInteriorRoute(route) ? { path: route } : {}),
      node_id: nodeId,
      removed_links: [...removedLinks],
    }
  }

  function rootGraphIdForWidgetWrite(
    owner: LGraphNode | null,
    eventGraph: LGraph | Subgraph | null,
    graph: LGraph,
  ) {
    const visibleRootGraphId = graph.rootGraph.id
    const rootGraphId = deps.boundRootGraphId() ?? visibleRootGraphId
    const ownerRootGraphId =
      owner?.graph?.rootGraph.id ?? eventGraph?.rootGraph.id
    if (
      ownerRootGraphId !== visibleRootGraphId ||
      visibleRootGraphId === rootGraphId
    )
      return rootGraphId
    noteVisibleUnboundEdit(ownerRootGraphId)
    return null
  }

  function widgetIntentScope(
    graph: LGraph,
    event: IntentOf<'set_widget'>,
  ): { ownerRoot: LGraph; eventGraph: LGraph | Subgraph | null } {
    const visible = reachableIntentGraph(graph, event.graphId)
    if (visible) return { ownerRoot: graph, eventGraph: visible }
    const bound = deps.boundGraph?.() ?? null
    const reached =
      bound !== null &&
      bound.id === deps.boundRootGraphId() &&
      !deps.isHeldByUnboundTab?.(event.graphId, event.nodeId)
        ? reachableIntentGraph(bound, event.graphId)
        : null
    if (!bound || !reached) return { ownerRoot: graph, eventGraph: null }
    return { ownerRoot: bound, eventGraph: reached }
  }

  function routeSetWidget(
    event: IntentOf<'set_widget'>,
    retried: HeldPromotedWrite | null,
  ): void {
    const held = retried ?? takeHeldWrite(event)
    if (pendingAdds.has(nodeKey(event.graphId, event.nodeId))) return
    const graph = deps.getGraph()
    if (!graph) return
    const { ownerRoot, eventGraph } = widgetIntentScope(graph, event)
    const owner = eventGraph
      ? findNodeInHierarchy(eventGraph, event.nodeId)
      : null
    if (!isValueWidgetWrite(owner, event)) return
    const rootGraphId = rootGraphIdForWidgetWrite(owner, eventGraph, graph)
    if (rootGraphId === null) return
    const routed = routedWidgetOperation(
      ownerRoot,
      rootGraphId,
      event,
      owner,
      deps,
    )
    if ('unresolvedGraphId' in routed) {
      if (
        owner === null &&
        deps.isBackgroundWorkflowWrite?.(event.graphId, event.nodeId)
      )
        return
      reportUnresolvedWidgetOwner(routed.unresolvedGraphId, event, {
        boundRootGraphId: deps.boundRootGraphId(),
        visibleRootGraphId: graph.rootGraph.id,
        ownerRootGraphId:
          owner?.graph?.rootGraph.id ?? eventGraph?.rootGraph.id ?? null,
        ownerResolved: owner !== null,
        intentGraphRegistered:
          findSubgraphByUuid(ownerRoot, event.graphId) !== null,
      })
      return
    }
    if ('reason' in routed) {
      holdOrRefuseWidgetWrite(rootGraphId, event, routed, held)
      return
    }
    const addressed = addressedWidgetWrite(routed, owner, event)
    if (!addressed) return
    rememberPendingWidgetValue(addressed, event)
    schedule(scheduledWidgetOperation(addressed, owner, rootGraphId, event))
  }

  /** `routed` as the document addresses it, or null when the write is refused. */
  function addressedWidgetWrite(
    routed: GraphOperation,
    owner: LGraphNode | null,
    event: IntentOf<'set_widget'>,
  ): GraphOperation | null {
    if (refusedSharedInteriorWrite(routed, owner, event)) return null
    const addressed = interiorWidgetDocTarget(routed, owner)
    if (addressed === null && owner?.graph)
      refuseInteriorWidgetWrite(owner, owner.graph, event, 'doc_refused')
    return addressed
  }

  function directWidgetHost(owner: LGraphNode, hostId: string) {
    if (!owner.graph || owner.graph.isRootGraph) return null
    const host = soleRootHost(owner.graph)
    return host && String(host.id) === hostId ? host : null
  }

  /**
   * Addresses an interior `set_widget` under the document id of its node,
   * which differs from the live id when LiteGraph renumbered it. Null when
   * the recorded pairing cannot tell which document node it is.
   */
  function interiorWidgetDocTarget(
    routed: GraphOperation,
    owner: LGraphNode | null,
  ): GraphOperation | null {
    if (routed.op !== 'set_widget' || !('path' in routed)) return routed
    const path = routed.path
    if (!path || path.length !== 2 || !owner?.graph) return routed
    const host = directWidgetHost(owner, path[0])
    if (!host) return routed
    const docId = renumberedInteriorId(owner.graph, host, owner.id, owner.type)
    if (docId === 'same') return routed
    if (docId === null) return null
    return { ...routed, node_id: docId, path: [path[0], docId] }
  }

  function scheduledWidgetOperation(
    operation: GraphOperation,
    owner: LGraphNode | null,
    rootGraphId: string,
    event: IntentOf<'set_widget'>,
  ): PendingOp {
    if (!isPromotedSetWidget(operation) || !owner)
      return { kind: 'op', operation }
    return {
      kind: 'promoted_write',
      operation,
      host: owner,
      mintedNames: promotedHostInputs(owner).map(({ input }) => input.name),
      rootGraphId,
      event,
    }
  }

  function settledPromotedWrite(entry: PendingPromotedWrite): GraphOperation[] {
    const liveNames = promotedHostInputs(entry.host).map(
      ({ input }) => input.name,
    )
    if (!isEqual(liveNames, [...entry.mintedNames])) {
      refuseWidgetWrite(entry.rootGraphId, entry.event, {
        reason: 'layout_changed',
        mintedNames: entry.mintedNames,
        liveNames,
      })
      return []
    }
    const valueIndex = liveNames.indexOf(entry.event.name)
    const doc = deps.docPromotedWidgets(entry.event.nodeId)
    const promoted =
      doc === null
        ? promotedHostPayload(entry.host, entry.event.nodeId, valueIndex)
        : documentPromotedPayload(
            entry.host,
            entry.event.nodeId,
            valueIndex,
            liveNames,
            doc,
          )
    if (promoted) return [{ ...entry.operation, promoted }]
    if (doc !== null)
      refuseWidgetWrite(entry.rootGraphId, entry.event, {
        reason: 'layout_drift',
        liveNames,
        doc,
      })
    return []
  }

  function rememberPendingWidgetValue(
    operation: GraphOperation,
    event: IntentOf<'set_widget'>,
  ): void {
    if (
      operation.op !== 'set_widget' ||
      'path' in operation ||
      'promoted' in operation
    )
      return
    retireSettledWidgetValues()
    pendingWidgetValues.set(widgetValueKey(event.nodeId, event.name), {
      nodeId: event.nodeId,
      widgetName: event.name,
      value: event.value,
      documentValueAtWrite: deps.docWidgetValue(event.nodeId, event.name),
    })
  }

  function reportUnresolvedWidgetOwner(
    graphId: string,
    event: IntentOf<'set_widget'>,
    roots: UnresolvedOwnerRoots,
  ): void {
    const key = `owner:${nodeKey(graphId, event.nodeId)}:${event.name}`
    if (reportedRefusals.has(key)) return
    reportedRefusals.add(key)
    reportLostEdit('mint_divergence', [{ op: 'set_widget' }], {
      code: 'unresolvable_widget_owner',
      errorType: 'agent_crdt_widget_owner_unresolved',
      graphId,
      nodeId: event.nodeId,
      widget: event.name,
      intentSource: event.source,
      ...roots,
    })
  }

  function takeHeldWrite(
    event: IntentOf<'set_widget'>,
  ): HeldPromotedWrite | null {
    const key = heldWriteKey(event)
    const held = heldPromotedWrites.get(key) ?? null
    heldPromotedWrites.delete(key)
    return held
  }

  function holdOrRefuseWidgetWrite(
    rootGraphId: string,
    event: IntentOf<'set_widget'>,
    refusal: PromotedWriteRefusal,
    held: HeldPromotedWrite | null,
  ): void {
    const heldSince = held?.heldSince ?? performance.now()
    const mayWait =
      refusal.reason === 'doc_not_synced' &&
      performance.now() - heldSince < PROMOTED_WRITE_CATCH_UP_DEADLINE_MS
    if (mayWait) holdPromotedWrite({ event, rootGraphId, heldSince })
    else if (refusal.reason === 'doc_not_synced')
      giveUpUnsynced(rootGraphId, event)
    else refuseWidgetWrite(rootGraphId, event, refusal)
  }

  function giveUpUnsynced(
    rootGraphId: string,
    event: IntentOf<'set_widget'>,
  ): void {
    if (deps.isPreMintBinding?.()) {
      deps.onUnboundLocalIntent?.()
      return
    }
    refuseWidgetWrite(rootGraphId, event, { reason: 'doc_not_synced' })
  }

  function refuseWidgetWrite(
    rootGraphId: string,
    event: IntentOf<'set_widget'>,
    refusal: PromotedWriteRefusal,
  ): void {
    reportRefusal(rootGraphId, event, refusal)
    deps.onWidgetWriteRefused(event.nodeId, event.name)
  }

  function holdPromotedWrite(held: HeldPromotedWrite): void {
    heldPromotedWrites.set(heldWriteKey(held.event), held)
    if (heldRetryTimer !== null) return
    heldRetryTimer = setTimeout(
      retryHeldPromotedWrites,
      PROMOTED_WRITE_RETRY_MS,
    )
  }

  function retryHeldPromotedWrites(): void {
    heldRetryTimer = null
    if (detached) return
    const held = [...heldPromotedWrites.values()]
    heldPromotedWrites.clear()
    const bound = deps.isDocBound()
    if (!deps.isEnabled() || (!bound && deps.boundRootGraphId() === null))
      return
    const graph = bound ? deps.getGraph() : null
    for (const entry of held) {
      if (graph) retryHeldWrite(graph, entry)
      else waitOrGiveUp(entry)
    }
  }

  function waitOrGiveUp(entry: HeldPromotedWrite): void {
    if (!heldTooLong(entry)) holdPromotedWrite(entry)
    else giveUpUnsynced(entry.rootGraphId, entry.event)
  }

  function heldTooLong(entry: HeldPromotedWrite): boolean {
    return (
      performance.now() - entry.heldSince >= PROMOTED_WRITE_CATCH_UP_DEADLINE_MS
    )
  }

  function retryHeldWrite(graph: LGraph, entry: HeldPromotedWrite): void {
    if (canvasReplaced(graph, entry.event)) return
    if ((deps.boundRootGraphId() ?? graph.id) !== entry.rootGraphId) {
      refuseWidgetWrite(entry.rootGraphId, entry.event, {
        reason: 'workflow_changed',
      })
      return
    }
    routeSetWidget(entry.event, entry)
  }

  function reportRefusal(
    rootGraphId: string,
    event: IntentOf<'set_widget'>,
    refusal: PromotedWriteRefusal,
  ): void {
    const host = String(event.nodeId)
    switch (refusal.reason) {
      case 'layout_drift': {
        const { liveNames, doc } = refusal
        reportOnce(
          `promoted_drift:${rootGraphId}:${host}`,
          `Subgraph host ${host} promotes [${liveNames.join(', ')}], which the document's ${doc.valueCount} stored values and declared inputs [${doc.declaredNames.join(', ')}] do not place; refusing to mint a promoted write`,
          'agent_crdt_promoted_widget_order_drift',
          {
            nodeId: event.nodeId,
            liveNames,
            docValueCount: doc.valueCount,
            docDeclaredNames: doc.declaredNames,
            docPromotedNames: doc.promotedNames,
          },
          reportedRefusals,
        )
        return
      }
      case 'unpromoted_widget':
        reportOnce(
          `promoted_unpromoted:${rootGraphId}:${host}:${event.name}`,
          `Widget ${event.name} on subgraph host ${host} is not one of its promoted inputs [${refusal.liveNames.join(', ')}]; refusing to mint`,
          'agent_crdt_promoted_widget_not_promoted',
          {
            nodeId: event.nodeId,
            widget: event.name,
            liveNames: refusal.liveNames,
          },
          reportedRefusals,
        )
        return
      case 'layout_changed': {
        const { mintedNames, liveNames } = refusal
        reportOnce(
          `promoted_layout_changed:${rootGraphId}:${host}:${event.name}`,
          `Writing ${event.name} on subgraph host ${host} changed its promoted inputs from [${mintedNames.join(', ')}] to [${liveNames.join(', ')}]; refusing to mint a promoted write the document cannot place`,
          'agent_crdt_promoted_widget_layout_changed',
          {
            nodeId: event.nodeId,
            widget: event.name,
            mintedNames,
            liveNames,
          },
          reportedRefusals,
        )
        return
      }
      case 'workflow_changed':
        reportOnce(
          `promoted_workflow_changed:${rootGraphId}:${host}`,
          `Subgraph host ${host} was edited while the bound document caught up, and the bound workflow changed before it did; refusing to mint a promoted write`,
          'agent_crdt_promoted_widget_workflow_changed',
          { nodeId: event.nodeId, widget: event.name },
          reportedRefusals,
        )
        return
      case 'doc_not_synced':
        reportOnce(
          `promoted_unsynced:${rootGraphId}:${host}`,
          `Subgraph host ${host} was edited before the bound document caught up; refusing to mint a promoted write`,
          'agent_crdt_promoted_widget_doc_not_synced',
          { nodeId: event.nodeId, widget: event.name },
          reportedRefusals,
        )
        return
      default: {
        const unhandled: never = refusal
        return unhandled
      }
    }
  }

  function mintSetNodeField(event: IntentOf<'set_node_field'>): void {
    if (pendingAdds.has(nodeKey(event.graph.id, event.nodeId))) return
    if (!isMintableRootScope(event.graph, 'set_node_field', event.nodeId))
      return
    const {
      type: _type,
      graph: _graph,
      nodeId,
      source: _source,
      ...write
    } = event
    schedule({
      kind: 'op',
      operation: { op: 'set_node_field', node_id: nodeId, ...write },
    })
  }

  function dropCanceledGrownSlots(removedNodeId: NodeId): void {
    const canceled = [...pendingGrownSlots].filter(
      ([, state]) =>
        !state.sent &&
        !pending.some((entry) => isQueuedConnect(entry, state.growLinkId)),
    )
    for (const [key] of canceled) pendingGrownSlots.delete(key)
    for (const [, state] of canceled)
      for (const entry of withoutCanceledAdd(state.deferred, removedNodeId))
        routeLinkOp(state.rootGraphId, entry)
  }

  function forgetPendingNodeState(nodeId: string): void {
    for (const [key, state] of pendingGrownSlots)
      if (state.nodeId === nodeId) pendingGrownSlots.delete(key)
    for (const [key, pending] of pendingWidgetValues)
      if (pending.nodeId === nodeId) pendingWidgetValues.delete(key)
  }

  function mintRemoveNode(event: IntentOf<'remove_node'>): void {
    const key = nodeKey(event.graph.id, event.node.id)
    const interior = !event.graph.isRootGraph
    if (
      pendingAdds.get(key) === event.node &&
      isBoundRootGraph(event.graph, 'node_delete', event.node.id)
    ) {
      pendingAdds.delete(key)
      pending = withoutCanceledAdd(pending, event.node.id, interior)
      if (interior) return
      forgetPendingNodeState(event.node.id)
      dropCanceledGrownSlots(event.node.id)
      return
    }
    const target = deleteNodeRoute(
      event.graph,
      event.node.id,
      event.removedLinkIds,
      event.node.type,
    )
    if (target === null) return
    if (!interior) forgetPendingNodeState(event.node.id)
    schedule({
      kind: 'op',
      operation: deleteNodeOperation(
        target.route,
        target.nodeId,
        event.removedLinkIds,
      ),
    })
  }

  function reportSlotNotInDoc(
    { kind: action, operation, target }: PendingLinkOp,
    input: Pick<INodeInputSlot, 'name'>,
  ): void {
    const { link_id: linkId, to_node: nodeId } = operation
    const shape = slotDivergenceShape(
      target.node,
      input,
      deps.docInputNames(target.nodeId),
    )
    reportOnce(
      `${action}:${nodeId}:${input.name}`,
      `${action} targets input ${input.name} of node ${String(nodeId)}, which the bound document does not carry; the bound doc diverges from the local graph`,
      'agent_crdt_link_slot_not_in_doc',
      { action, linkId, nodeId, input: input.name, ...shape },
      reported,
      { slot_divergence: slotDivergenceKind(target.node, input, shape) },
    )
  }

  function addressConnectInput(
    target: LinkTarget,
    docNames: DocumentSlotNames | null,
  ) {
    return documentInputSlot(
      docNames,
      target.node,
      target.input,
      target.liveSlot,
      (name) =>
        deps.docPromotedWidgets(target.nodeId)?.declaredNames.includes(name) ??
        false,
    )
  }

  function addressConfirmedBlank(
    entry: PendingLinkOp,
    confirmed: number,
    names: DocumentSlotNames | null,
  ): GraphOperation[] {
    const { node, input } = entry.target
    if (
      !isBlankGrowName(names?.[confirmed]) ||
      uniqueBlankSlot(node, input) === undefined
    )
      return []
    return [{ ...entry.operation, to_slot: confirmed }]
  }

  function addressLinkOperation(entry: PendingLinkOp): GraphOperation[] {
    if (entry.kind === 'connect' && entry.interior) {
      const {
        path,
        fromNode,
        toNode,
        toSlot,
        link,
        sourcePending,
        targetPending,
      } = entry.interior
      return [
        {
          ...entry.operation,
          from_node: fromNode,
          to_node: toNode,
          path,
          from_slot: sourcePending
            ? link.origin_slot
            : entry.operation.from_slot,
          to_slot: targetPending ? link.target_slot : toSlot,
        },
      ]
    }
    return addressRootLinkOperation(entry)
  }

  function restoredDisconnectSlot(entry: PendingLinkOp): number | undefined {
    if (entry.kind !== 'disconnect' || !entry.target.layout) return undefined
    return deps.docGrowSlot?.(
      entry.target.nodeId,
      String(entry.operation.link_id),
    )
  }

  function addressRootLinkOperation(entry: PendingLinkOp): GraphOperation[] {
    const { target } = entry
    const docNames = deps.docInputNames(target.nodeId)
    const confirmed = confirmedBlankSlots.get(entry)
    if (confirmed !== undefined)
      return addressConfirmedBlank(entry, confirmed, docNames)
    if (entry.kind === 'disconnect') {
      const restored = restoredDisconnectSlot(entry)
      if (restored !== undefined)
        return [{ ...entry.operation, to_slot: restored }]
      const slot = documentInputIndex(
        docNames,
        target.input,
        target.liveSlot,
        target.node,
        entry.target.layout,
      )
      if (slot !== undefined) return [{ ...entry.operation, to_slot: slot }]
    } else {
      const address = addressConnectInput(entry.target, docNames)
      if (address.kind === 'slot')
        return [{ ...entry.operation, to_slot: address.slot }]
      if (address.kind === 'grow')
        return [{ ...entry.operation, to_slot: null, grow: address.grow }]
    }
    if (target.input) reportSlotNotInDoc(entry, target.input)
    return []
  }

  function linkTarget(graph: LGraph, link: LLink): LinkTarget {
    const node = graph.getNodeById(link.target_id) ?? undefined
    return {
      nodeId: link.target_id,
      node,
      input: node?.inputs[link.target_slot],
      liveSlot: link.target_slot,
    }
  }

  function pendingGrownSlotOf(
    rootGraphId: string,
    { target }: PendingLinkOp,
  ): PendingGrownSlot | undefined {
    if (!target.input) return undefined
    const state = pendingGrownSlots.get(
      grownSlotKey(rootGraphId, target.nodeId, target.input),
    )
    return state && !releaseGrownSlot(state) ? state : undefined
  }

  function deferToGrownSlot(
    state: PendingGrownSlot,
    entry: PendingLinkOp,
  ): true {
    state.deferred.push(entry)
    retryGrownSlotsSoon()
    return true
  }

  function holdGrowConnect(
    rootGraphId: string,
    entry: Extract<PendingLinkOp, { kind: 'connect' }>,
  ): boolean {
    const { target, operation } = entry
    const state = pendingGrownSlotOf(rootGraphId, entry)
    // A shift can make a pending blank look like an existing document slot.
    if (state?.inputName === '') return deferToGrownSlot(state, entry)
    const address = addressConnectInput(
      target,
      deps.docInputNames(target.nodeId),
    )
    if (address.kind !== 'grow' || !target.input) return false
    if (
      address.selection &&
      !documentMatchesSelection(target.nodeId, address.selection)
    ) {
      reportSlotNotInDoc(entry, target.input)
      return true
    }
    if (state) return deferToGrownSlot(state, entry)
    schedule(entry)
    const key = grownSlotKey(rootGraphId, target.nodeId, target.input)
    pendingGrownSlots.set(key, {
      key,
      rootGraphId,
      nodeId: target.nodeId,
      inputName: target.input.name,
      input: target.input,
      documentInputCount: deps.docInputNames(target.nodeId)?.length ?? 0,
      growLinkId: operation.link_id,
      sourceNodeId: toNodeId(String(operation.from_node)),
      since: performance.now(),
      sent: false,
      deferred: [],
      workflowId:
        deps.boundRootGraphId() === rootGraphId
          ? (deps.boundWorkflowId?.() ?? null)
          : null,
    })
    retryGrownSlotsSoon()
    return true
  }

  function holdGrowDisconnect(
    rootGraphId: string,
    entry: Extract<PendingLinkOp, { kind: 'disconnect' }>,
  ): boolean {
    const state = pendingGrownSlotOf(rootGraphId, entry)
    if (!state) return false
    const linkId = entry.operation.link_id
    if (state.sent || state.growLinkId !== linkId)
      return deferToGrownSlot(state, entry)
    pending = pending.filter((queued) => !isQueuedConnect(queued, linkId))
    pendingGrownSlots.delete(state.key)
    return true
  }

  function mintConnect(event: IntentOf<'connect'>): void {
    const { graph, link } = event
    if (!isBoundRootGraph(graph, 'connect', link.id)) return
    const entry: Extract<PendingLinkOp, { kind: 'connect' }> = {
      kind: 'connect',
      operation: {
        op: 'connect',
        link_id: link.id,
        from_node: link.origin_id,
        from_slot: link.origin_slot,
        to_node: link.target_id,
        link_type: String(link.type),
      },
      target: linkTarget(graph, link),
    }
    if (graph.isRootGraph) {
      routeLinkOp(graph.rootGraph.id, entry)
      return
    }
    const interior = interiorConnectRoute(graph, link, entry.target)
    if (typeof interior === 'string') {
      reportUnrepresentableInterior(graph, 'connect', link.id, interior)
      return
    }
    schedule({ ...entry, interior })
  }

  function interiorConnectRoute(
    graph: LGraph,
    link: LLink,
    target: LinkTarget,
  ): InteriorConnect | InteriorRefusal {
    if (link.origin_id === SUBGRAPH_INPUT_ID) return 'subgraph_io_endpoint'
    if (link.target_id === SUBGRAPH_OUTPUT_ID) return 'subgraph_io_endpoint'
    const host = soleRootHost(graph)
    if (!host) return 'no_sole_host'
    const source = graph.getNodeById(link.origin_id)
    if (!source || !target.node || !target.input) return 'missing_endpoint'
    if (source.isSubgraphNode() || target.node.isSubgraphNode())
      return 'nested_subgraph'
    const path: [string] = [String(host.id)]
    const isPending = (node: LGraphNode) =>
      pendingAdds.get(nodeKey(graph.id, node.id)) === node
    const isInFlight = (node: LGraphNode) =>
      isPending(node) || unechoedAddRoute(graph, node.id) !== null
    const docIdOf = (node: LGraphNode) =>
      isInFlight(node) ? node.id : settledInteriorDocId(graph, host, node)
    const fromNode = docIdOf(source)
    const toNode = docIdOf(target.node)
    if (fromNode === null || toNode === null) return 'endpoint_not_in_doc'
    const route = {
      path,
      fromNode,
      toNode,
      graphId: graph.id,
      link,
      sourcePending: isPending(source),
      targetPending: isPending(target.node),
    }
    const address = {
      hostId: host.id,
      definitionId: graph.id,
      interiorNodeId: toNode,
    }
    const docNames = deps.docInteriorInputNames?.(address)
    const toSlot = isInFlight(target.node)
      ? target.liveSlot
      : docNames
        ? documentInputIndex(
            docNames,
            target.input,
            target.liveSlot,
            target.node,
          )
        : undefined
    if (toSlot === undefined) return 'input_not_in_doc'
    if (deps.docFeedsInteriorInputFromIo?.(address, toSlot) !== false)
      return 'input_fed_from_io'
    return { ...route, toSlot }
  }

  function cancelQueuedInteriorConnect(graph: LGraph, link: LLink): boolean {
    const remaining = pending.filter(
      (entry) =>
        entry.kind !== 'connect' ||
        entry.interior?.graphId !== graph.id ||
        entry.interior.link !== link,
    )
    if (remaining.length === pending.length) return false
    pending = remaining
    return true
  }

  function mintDisconnect(event: IntentOf<'disconnect'>): void {
    if (
      !event.graph.isRootGraph &&
      cancelQueuedInteriorConnect(event.graph, event.link)
    )
      return
    if (!isMintableRootScope(event.graph, 'disconnect', event.link.id)) return
    const { link } = event
    const entry: PendingLinkOp = {
      kind: 'disconnect',
      operation: {
        op: 'disconnect',
        link_id: link.id,
        to_node: link.target_id,
      },
      target: linkTarget(event.graph, link),
    }
    routeLinkOp(event.graph.rootGraph.id, entry)
  }

  function routeLinkOp(rootGraphId: string, entry: PendingLinkOp): void {
    const held =
      entry.kind === 'connect'
        ? holdGrowConnect(rootGraphId, entry)
        : holdGrowDisconnect(rootGraphId, entry)
    if (!held) schedule(entry)
  }

  function mintClear(event: IntentOf<'clear'>): void {
    if (event.nodeIds.length === 0) return
    const boundRootGraphId = deps.boundRootGraphId()
    if (boundRootGraphId !== null && event.graphId !== boundRootGraphId) {
      noteVisibleUnboundEdit(event.graphId)
      reportOnce(
        `clear:${event.graphId}:${boundRootGraphId}`,
        `clear targets graph ${event.graphId}, not the bound document's root graph ${boundRootGraphId}; refusing to mint`,
        'agent_crdt_op_for_unbound_graph',
        { graphId: event.graphId, boundRootGraphId },
      )
      return
    }
    for (const [key, state] of pendingGrownSlots)
      if (event.nodeIds.includes(state.nodeId)) pendingGrownSlots.delete(key)
    schedule({
      kind: 'op',
      operation: { op: 'clear', removed_nodes: [...event.nodeIds] },
    })
  }

  function mintAddNode(event: IntentOf<'add_node'>): void {
    supersedeHeldInteriorDelete(event.graph, event.node.id)
    const route = addNodeRoute(event.graph, event.node)
    if (route === null) return
    pendingAdds.set(nodeKey(event.graph.id, event.node.id), event.node)
    schedule({ kind: 'add_node', graph: event.graph, node: event.node, route })
  }

  function onRestore(restore: GraphRestore): void {
    if (!deps.isEnabled() || !deps.isBoundWorkflow(restore.workflow)) return
    bindRestoredNodes(restore)
    if (deps.isDocBound()) {
      mintRestore(restore)
      return
    }
    const operations = restoreOperationsAtAccept(restore)
    heldRestores =
      heldRestores?.workflow === restore.workflow
        ? {
            workflow: restore.workflow,
            operations: [...heldRestores.operations, ...operations],
          }
        : { workflow: restore.workflow, operations }
    deps.onUnboundLocalIntent?.('held')
  }

  // Which document input each live input of a mixed-input node stood for in
  // a tracked state. A shifted layout and the one before the shift can
  // serialize the same, so the tracker may keep one state object for both;
  // only the binding last seen while that object was active tells them apart.
  type InputBindingRecord = { names: DocumentSlotNames; slots: number[] }
  type InputBindingRecords = Map<string, InputBindingRecord>
  const stateInputBindings = new WeakMap<object, InputBindingRecords>()
  // An undo replaces the live nodes before it is announced, so the nodes seen
  // at the last record are kept to describe the state the undo leaves.
  let lastRecordedNodes: { graphId: string; nodes: LGraphNode[] } | null = null

  function liveInputBindings(
    nodes: readonly LGraphNode[],
  ): InputBindingRecords {
    const records: InputBindingRecords = new Map()
    for (const node of nodes) {
      if (!hasDocumentInputBinding(node)) continue
      const names = deps.docInputNames(node.id)
      const slots = documentInputBindingSlots(node, names)
      if (names && slots) records.set(String(node.id), { names, slots })
    }
    return records
  }

  function recordLiveInputBindings(state: object, graph: LGraph): void {
    stateInputBindings.set(state, liveInputBindings(graph.nodes))
    lastRecordedNodes = { graphId: graph.id, nodes: [...graph.nodes] }
  }

  function refreshInputBindings(
    state: object,
    live: InputBindingRecords,
    applies: (nodeId: string) => boolean = () => true,
  ): void {
    const records = new Map(stateInputBindings.get(state))
    for (const [id, record] of live) if (applies(id)) records.set(id, record)
    stateInputBindings.set(state, records)
  }

  function serializedInputsOf(state: RestoredScope, nodeId: string): string {
    const node = state.nodes.find(
      (candidate) => String(candidate.id) === nodeId,
    )
    return JSON.stringify(node?.inputs ?? null)
  }

  function onCapture({
    workflow,
    graph,
    state,
    previous,
  }: GraphStateCapture): void {
    if (!deps.isEnabled() || !deps.isBoundWorkflow(workflow)) return
    if (!graph.isRootGraph) return
    if (state === previous) {
      recordLiveInputBindings(state, graph)
      return
    }
    // The state the tracker pushes for undo stood for the live graph until
    // this edit, and its inputs still do wherever this edit left them alone.
    refreshInputBindings(
      previous,
      liveInputBindings(graph.nodes),
      (id) =>
        serializedInputsOf(previous, id) === serializedInputsOf(state, id),
    )
    recordLiveInputBindings(state, graph)
  }

  function bindRestoredNodes({
    graph,
    previous,
    entry,
    next,
  }: GraphRestore): void {
    if (lastRecordedNodes?.graphId === graph.id)
      refreshInputBindings(previous, liveInputBindings(lastRecordedNodes.nodes))
    const recorded = entry && stateInputBindings.get(entry)
    for (const node of graph.nodes) {
      const names = deps.docInputNames(node.id)
      const record = recorded?.get(String(node.id))
      if (
        names &&
        record &&
        isEqual(record.names, names) &&
        restoreDocumentInputBinding(node, names, record.slots)
      )
        continue
      ensureDocumentInputBinding(node, names, (linkId) =>
        deps.docGrowSlot?.(node.id, String(linkId)),
      )
    }
    recordLiveInputBindings(next, graph)
  }

  function restoreOperationsAtAccept(restore: GraphRestore): GraphOperation[] {
    const outer = pending
    pending = []
    mintRestore(restore)
    const accepted = pending
    pending = outer
    return resolvePendingOps(accepted)
  }

  function deliverHeldRestores(): void {
    if (!heldRestores) return
    if (!deps.isBoundWorkflow(heldRestores.workflow)) {
      heldRestores = null
      return
    }
    if (!deps.isDocBound()) return
    const { operations } = heldRestores
    heldRestores = null
    for (const operation of operations) schedule({ kind: 'op', operation })
  }

  function mintRestore({ graph, previous, next }: GraphRestore): void {
    if (!isMintableRootScope(graph, 'restore', graph.id)) return
    mintRestoredScope(graph, previous, next)
    const priorInteriors = subgraphInteriors(previous)
    for (const [id, interior] of subgraphInteriors(next)) {
      const prior = priorInteriors.get(id)
      const subgraph = graph.subgraphs.get(id)
      if (prior && subgraph) mintRestoredScope(subgraph, prior, interior)
    }
  }

  function mintRestoredScope(
    graph: LGraph,
    previous: RestoredScope,
    next: RestoredScope,
  ): void {
    const before = serializedGraph(previous)
    const after = serializedGraph(next)
    const liveNodes = new Map(
      graph.nodes.map((node) => [String(node.id), node]),
    )
    mintRestoredRemovals(graph, liveNodes, before, after)
    mintRestoredChanges(graph, liveNodes, before, after)
    mintRestoredAdditions(graph, liveNodes, before, after)
  }

  function mintRestoredRemovals(
    graph: LGraph,
    liveNodes: ReadonlyMap<string, LGraphNode>,
    before: SerializedGraph,
    after: SerializedGraph,
  ): void {
    for (const id of before.nodes.keys()) {
      if (after.nodes.has(id)) continue
      const removedLinks = [...before.links.values()]
        .filter((link) => link.origin_id === id || link.target_id === id)
        .map((link) => link.id)
      const target = deleteNodeRoute(
        graph,
        id,
        removedLinks,
        before.nodes.get(id)?.type,
      )
      if (target === null) continue
      if (graph.isRootGraph) forgetPendingNodeState(id)
      schedule({
        kind: 'op',
        operation: deleteNodeOperation(
          target.route,
          target.nodeId,
          removedLinks,
        ),
      })
    }
    for (const link of before.links.values()) {
      const target = liveNodes.get(link.target_id)
      if (!target || !after.nodes.has(link.origin_id)) continue
      if (sameLinkEnds(link, after.links.get(link.id))) continue
      if (!isMintableRootScope(graph, 'disconnect', link.id)) continue
      routeLinkOp(graph.rootGraph.id, {
        kind: 'disconnect',
        operation: { op: 'disconnect', link_id: link.id, to_node: target.id },
        target: {
          nodeId: target.id,
          node: target,
          input: serializedInput(before, link),
          liveSlot: link.target_slot,
          layout: before.nodes.get(link.target_id)?.inputs,
        },
      })
    }
  }

  function mintRestoredAdditions(
    graph: LGraph,
    liveNodes: ReadonlyMap<string, LGraphNode>,
    before: SerializedGraph,
    after: SerializedGraph,
  ): void {
    for (const [id, node] of liveNodes) {
      if (after.nodes.has(id) && !before.nodes.has(id))
        mintIntent({ type: 'add_node', graph, node, source: 'local' })
    }
    for (const live of graph.links.values()) {
      const link = after.links.get(live.id)
      if (link && !sameLinkEnds(link, before.links.get(live.id)))
        mintIntent({ type: 'connect', graph, link: live, source: 'local' })
    }
  }

  function mintRestoredChanges(
    graph: LGraph,
    liveNodes: ReadonlyMap<string, LGraphNode>,
    before: SerializedGraph,
    after: SerializedGraph,
  ): void {
    restoringIntents = true
    try {
      mintRestoredChangesUnflagged(graph, liveNodes, before, after)
    } finally {
      restoringIntents = false
    }
  }

  function mintRestoredChangesUnflagged(
    graph: LGraph,
    liveNodes: ReadonlyMap<string, LGraphNode>,
    before: SerializedGraph,
    after: SerializedGraph,
  ): void {
    for (const [id, node] of liveNodes) {
      const prior = before.nodes.get(id)
      const restored = after.nodes.get(id)
      if (!prior || !restored) continue
      for (const write of nodeFieldWrites(prior, restored, node.title))
        mintIntent({
          type: 'set_node_field',
          graph,
          nodeId: node.id,
          source: 'local',
          ...write,
        })
      const priorValues = namedWidgetValues(prior)
      for (const [name, value] of namedWidgetValues(restored)) {
        const old = priorValues.get(name)
        if (!isEqual(old, value))
          mintIntent({
            type: 'set_widget',
            graphId: graph.id,
            nodeId: node.id,
            name,
            value,
            previous: old,
            source: 'local',
          })
      }
    }
  }

  function discardHeldWrite(event: GraphIntentEvent): void {
    if (event.type === 'set_widget')
      heldPromotedWrites.delete(heldWriteKey(event))
  }

  function intentRootGraphId(
    event: GraphIntentEvent,
    graph: LGraph | null,
  ): string | null {
    if ('graph' in event) return event.graph.rootGraph.id
    return graph !== null && reachableIntentGraph(graph, event.graphId) !== null
      ? graph.id
      : null
  }

  function noteUnboundLocalIntent(event: GraphIntentEvent): void {
    const graph = deps.getGraph()
    const eventRootGraphId = intentRootGraphId(event, graph)
    if (eventRootGraphId === null) return
    if (event.type === 'set_widget' && graph) {
      const { eventGraph } = widgetIntentScope(graph, event)
      const owner = eventGraph
        ? findNodeInHierarchy(eventGraph, event.nodeId)
        : null
      if (!isValueWidgetWrite(owner, event)) return
    }
    if (eventRootGraphId === deps.boundRootGraphId())
      deps.onUnboundLocalIntent?.('dropped')
    else if (eventRootGraphId === graph?.rootGraph.id)
      deps.onUnboundVisibleIntent?.(graph.rootGraph, 'dropped')
  }

  function onIntent(event: GraphIntentEvent): void {
    if (event.source !== 'local') {
      if (event.type === 'set_widget') rebaseRefusedRestore(event)
      return
    }
    if (deps.isEnabled() && deps.isDocBound()) {
      mintIntent(event)
      return
    }
    if (deps.isEnabled()) noteUnboundLocalIntent(event)
    discardHeldWrite(event)
  }

  function mintIntent(event: GraphIntentEvent): void {
    switch (event.type) {
      case 'add_node':
        mintAddNode(event)
        return
      case 'remove_node':
        mintRemoveNode(event)
        return
      case 'connect':
        mintConnect(event)
        return
      case 'disconnect':
        mintDisconnect(event)
        return
      case 'clear':
        mintClear(event)
        return
      case 'set_widget':
        routeSetWidget(event, null)
        return
      case 'set_node_field':
        mintSetNodeField(event)
        return
    }
  }

  const detachIntents = onGraphIntent(onIntent)
  const detachRestores = onGraphRestored(onRestore)
  const detachCaptures = onGraphStateCaptured(onCapture)

  // The same gate also answers litegraph's mint-time question: a graph whose
  // edits reach the doc is a graph the agent mints into too, and must mint
  // node ids from the disjoint range (`idAllocation.ts`).
  // A canvas graph that is not the bound workflow's (a new tab before its
  // workflow is adopted) mints ordinary local ids.
  const unregisterDocBoundProbe = registerDocBoundRootGraphProbe(() => {
    if (!deps.isEnabled() || !deps.isDocBound()) return null
    const graph = deps.getGraph()
    if (!graph) return null
    const rootGraphId = graph.rootGraph.id
    const boundRootGraphId = deps.boundRootGraphId()
    return boundRootGraphId === null || boundRootGraphId === rootGraphId
      ? rootGraphId
      : null
  })

  function defersLinkIntent(
    graphId: string,
    nodeId: NodeId | string,
    inputName: string,
    inputSlot: number,
  ): boolean {
    for (const state of pendingGrownSlots.values()) {
      if (
        state.deferred.length > 0 &&
        state.rootGraphId === graphId &&
        String(state.nodeId) === String(nodeId) &&
        addressesGrownInput(state, inputName, inputSlot)
      )
        return true
    }
    return false
  }

  return {
    deliverHeldRestores,
    defersLinkIntent,
    detach() {
      detached = true
      pending = []
      heldRestores = null
      pendingAdds.clear()
      pendingGrownSlots.clear()
      pendingWidgetValues.clear()
      heldPromotedWrites.clear()
      for (const { timer } of pendingRefusedRestores.values())
        clearTimeout(timer)
      pendingRefusedRestores.clear()
      if (heldRetryTimer !== null) clearTimeout(heldRetryTimer)
      heldRetryTimer = null
      if (grownSlotRetryTimer !== null) clearTimeout(grownSlotRetryTimer)
      grownSlotRetryTimer = null
      heldInteriorDeletes = []
      if (heldDeleteRetryTimer !== null) clearTimeout(heldDeleteRetryTimer)
      heldDeleteRetryTimer = null
      detachIntents()
      detachRestores()
      detachCaptures()
      unregisterDocBoundProbe()
    },
  }
}
