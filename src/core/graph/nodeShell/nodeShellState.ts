import type { LGraph, LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import type { TitleMode } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { UNASSIGNED_NODE_ID } from '@comfyorg/graph-model/nodeId'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import type {
  INodeInputSlot,
  INodeOutputSlot,
} from '@comfyorg/graph-model/slots'
import { zeroUuid } from '@comfyorg/graph-model/uuid'
import { shallowReactive } from 'vue'

import { assert } from '@/base/assert'
import {
  canTransferLayoutAttachment,
  transferLayoutAttachment,
} from '@/renderer/core/layout/operations/graphLayoutAttachment'
import { useNodeDataStore } from '@/stores/nodeDataStore'

/**
 * Wraps a node's `inputs` array with a rehydration view — e.g.
 * {@link createInputSlotView} — that upgrades plain input-slot writes into
 * class instances. Injected by the caller (rather than imported directly)
 * to keep this module out of the litegraph value-import graph: `LGraphNode`
 * sits in a cycle with the slot/subgraph modules that back that view, and a
 * static import here resolves at a point in that cycle where `LGraphNode`
 * isn't defined yet.
 */
export type InputSlotViewFactory = (
  node: LGraphNode,
  inputs: INodeInputSlot[],
) => INodeInputSlot[]

/**
 * Builds the shell state a node carries from construction until it adopts the
 * {@link useNodeDataStore} proxy in {@link registerNodeState}.
 *
 * `inputs` is wrapped by `createInputSlotView` here — the one place that
 * builds a node's slot arrays — so every `NodeState` producer, not just
 * {@link LGraphNode}'s constructor, gets plain input-slot writes rehydrated
 * into `NodeInputSlot` instances. Callers pass their own view factory (see
 * {@link InputSlotViewFactory}) to avoid a static import cycle.
 */
export function createNodeShellState(
  node: LGraphNode,
  createInputSlotView: InputSlotViewFactory,
  title: string,
  type: string | undefined,
  titleMode: TitleMode | undefined,
): NodeState {
  return {
    flags: {},
    graphId: zeroUuid,
    id: UNASSIGNED_NODE_ID,
    inputs: createInputSlotView(node, shallowReactive<INodeInputSlot[]>([])),
    mode: LGraphEventMode.ALWAYS,
    outputs: shallowReactive<INodeOutputSlot[]>([]),
    properties: {},
    title: title || 'Unnamed',
    type: type ?? '',
    titleMode,
  }
}

/**
 * Writes a shell-state field, emitting `node:property:changed` on change.
 * Returns whether the value changed.
 */
export function setTrackedNodeState<K extends keyof NodeState>(
  node: LGraphNode,
  property: K,
  value: NodeState[K],
): boolean {
  const oldValue = node._state[property]
  if (oldValue === value) return false

  node._state[property] = value
  node.graph?.trigger('node:property:changed', {
    nodeId: node.id,
    property,
    oldValue,
    newValue: value,
  })
  return true
}

/**
 * Moves an own `id` data property back into shell state. A subclass class
 * field named `id` (define semantics) shadows the state-backed accessor, so id
 * writes would skip shell state and the node would register under the
 * unassigned id while reading back its assigned one.
 */
export function restoreShadowedNodeId(node: LGraphNode): void {
  const own = Object.getOwnPropertyDescriptor(node, 'id')
  if (!own || !('value' in own) || !own.configurable) return
  Reflect.deleteProperty(node, 'id')
  node.id = own.value
}

/**
 * Registers a node's shell state into {@link useNodeDataStore} and adopts the
 * store's proxy as {@link LGraphNode._state}. Call wherever a node joins a
 * graph. Returns `false` on an id collision within the owning root graph —
 * the caller must mint a new id and retry.
 */
export function registerNodeState(
  graph: Pick<LGraph, 'rootGraph' | 'id'>,
  node: LGraphNode,
): boolean {
  const graphScope = graphScopeOf(graph)
  const store = useNodeDataStore()
  const strandedScope =
    node._graphScope === undefined ||
    node._graphScope.rootGraphId === graphScope.rootGraphId
      ? undefined
      : node._graphScope

  if (strandedScope !== undefined) {
    store.deleteNode(strandedScope, node._state)
    node._graphScope = undefined
  }
  assert(
    strandedScope === undefined,
    'registerNodeState: node already registered under a different root graph',
    {
      nodeId: node.id,
      previousRootGraphId: strandedScope?.rootGraphId,
      nextRootGraphId: graphScope.rootGraphId,
    },
  )

  node._state.graphId = graph.id
  const registered = store.registerNode(graphScope, node._state)
  if (!registered) return false
  node._state = registered
  node._graphScope = graphScope
  return true
}

/**
 * Removes a node's shell state from {@link useNodeDataStore} and detaches the
 * node. No-op for nodes that were never registered.
 * @param node The node to unregister
 */
export function unregisterNodeState(node: LGraphNode): void {
  if (!node._graphScope) return
  const graphScope = node._graphScope
  const deleted = useNodeDataStore().deleteNode(graphScope, node._state)
  node._graphScope = undefined
  assert(
    deleted,
    'unregisterNodeState: node state not found in bucket (identity drift)',
    { nodeId: node.id, rootGraphId: graphScope.rootGraphId },
  )
}

function canTransferNodeState(
  node: LGraphNode,
  replacement: LGraphNode,
): boolean {
  return (
    node.id === replacement.id &&
    replacement._graphScope === undefined &&
    node._graphScope !== undefined &&
    useNodeDataStore().ownsNode(node._graphScope, node._state)
  )
}

function transferNodeState(node: LGraphNode, replacement: LGraphNode): void {
  const registeredState = node._state
  const detachedState = { ...registeredState }
  const { graphId: _graphId, id: _id, ...replacementState } = replacement._state
  Object.assign(registeredState, {
    bgcolor: undefined,
    boxcolor: undefined,
    color: undefined,
    lastSerialization: undefined,
    resizable: undefined,
    shape: undefined,
    showAdvanced: undefined,
    titleMode: undefined,
    ...replacementState,
  } satisfies {
    [K in Exclude<keyof NodeState, 'graphId' | 'id'>]-?:
      | NodeState[K]
      | undefined
  })
  replacement._state = registeredState
  replacement._graphScope = node._graphScope
  node._state = detachedState
  node._graphScope = undefined
}

/**
 * Whether `replacement` may adopt `node`'s registered shell state and layout
 * attachment during an in-place node-type replacement.
 */
export function canTransferReplacementOwnership(
  node: LGraphNode,
  replacement: LGraphNode,
): boolean {
  return (
    canTransferNodeState(node, replacement) &&
    canTransferLayoutAttachment(node, replacement)
  )
}

/**
 * Transfers `node`'s registered shell state and layout attachment to
 * `replacement`, detaching `node`. Returns `false` (no-op) when the transfer
 * preconditions no longer hold.
 */
export function transferReplacementOwnership(
  node: LGraphNode,
  replacement: LGraphNode,
): boolean {
  if (!canTransferReplacementOwnership(node, replacement)) return false
  if (!transferLayoutAttachment(node, replacement)) return false
  transferNodeState(node, replacement)
  return true
}
