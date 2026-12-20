import type { LGraph, LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import { shallowReactive } from 'vue'

import { assert } from '@/base/assert'
import {
  canTransferLayoutAttachment,
  transferLayoutAttachment,
} from '@/renderer/core/layout/operations/graphLayoutAttachment'
import { useNodeDataStore } from '@/stores/nodeDataStore'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { UNASSIGNED_NODE_ID } from '@comfyorg/graph-model/nodeId'
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { zeroUuid } from '@comfyorg/graph-model/uuid'

import type {
  INodeInputSlot,
  INodeOutputSlot,
} from '@comfyorg/graph-model/slots'

import type { TitleMode } from '@comfyorg/graph-model/globalEnums'
import type { NodeState } from '@comfyorg/graph-model/nodeState'

export type InputSlotViewFactory = (
  node: LGraphNode,
  inputs: INodeInputSlot[],
) => INodeInputSlot[]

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

export function canTransferReplacementOwnership(
  node: LGraphNode,
  replacement: LGraphNode,
): boolean {
  return (
    canTransferNodeState(node, replacement) &&
    canTransferLayoutAttachment(node, replacement)
  )
}

export function transferReplacementOwnership(
  node: LGraphNode,
  replacement: LGraphNode,
): boolean {
  if (!canTransferReplacementOwnership(node, replacement)) return false
  if (!transferLayoutAttachment(node, replacement)) return false
  transferNodeState(node, replacement)
  return true
}
