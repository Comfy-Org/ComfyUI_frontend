import { isEqual } from 'es-toolkit'
import { defineComponent, h, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import type { ExecutedWsMessage } from '@comfyorg/api-client/executionTypes'
import { parseLinkId } from '@comfyorg/graph-model/linkId'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { widgetId as createWidgetId } from '@comfyorg/graph-model/widgetId'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { KeybindingImpl } from '@comfyorg/keybindings/keybinding'
import { useKeybindingStore } from '@comfyorg/keybindings/keybindingStore'
import type { SettingParams, Settings } from '@comfyorg/settings-core/types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useToast } from '@/components/ui/toast/toastStore'
import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { isRootGraphDocBound } from '@/lib/litegraph/src/docBoundGraphs'
import {
  deleteLegacyExtensionEntry,
  getLegacyExtensionSnapshot,
  getNamespacedExtensionEntry,
  setNamespacedExtensionEntry
} from '@/lib/litegraph/src/extensionPersistence'
import { registerLinkRule } from '@/lib/litegraph/src/linkQuestion'
import {
  LGraphEventMode,
  LGraphGroup,
  LiteGraph
} from '@/lib/litegraph/src/litegraph'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import {
  documentOfRoot,
  documentUid,
  idOf,
  linkIdOf,
  provideDocuments,
  resolveGroup,
  resolveMember,
  resolveNode
} from '@/platform/nodeApi/shared/identities'
import { onCommits } from '@/platform/nodeApi/shared/commits'
import {
  groupRecord,
  nodeRecord,
  toSafeJson
} from '@/platform/nodeApi/shared/records'
import { useQueuePendingTaskCountStore } from '@/platform/queue/stores/queueStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import { useDialogService } from '@/services/dialogService'
import { useActionBarButtonStore } from '@/stores/actionBarButtonStore'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { useTopbarBadgeStore } from '@/stores/topbarBadgeStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { useBottomPanelStore } from '@/stores/workspace/bottomPanelStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'
import { setNodeProgress, setNodeStatus } from '@/systems/nodeStatus'
import {
  getExecutionIdByNode,
  getNodeByExecutionId
} from '@/utils/graphTraversalUtil'

import { backendHasNodeApiFeature, backendNodeApiVersion } from './backendFlags'
import type { ApplyRefusal, ExtApiHost, HostDocumentBackend } from './host'
import {
  dispatchExtNodeDoubleClick,
  evaluateExtConnectionRules,
  extRegistryVersion,
  listExtCustomTypeColors,
  onExtExecutionStart,
  onExtQueueAfterRun,
  onExtQueueRejected
} from './registryAccess'
import { buildSlotRecords, resolveSlotRef, slotRefFromSlot } from './slotRef'
import type { SlotShape } from './slotRef'
import type {
  ComponentTarget,
  DocumentInfo,
  DocumentUid,
  GraphOp,
  GraphScopeId,
  JsonValue,
  LinkRecord,
  NodeDefInfo,
  NodeId,
  NodeMode,
  WidgetId
} from './types'

type OpenWorkflow = ReturnType<typeof useWorkflowStore>['openWorkflows'][number]

const trackerCoalesceState = new WeakMap<
  object,
  { key: string; undoLength: number }
>()
function fromNodeMode(mode: NodeMode): LGraphEventMode {
  if (mode === 'never') return LGraphEventMode.NEVER
  if (mode === 'bypass') return LGraphEventMode.BYPASS
  return LGraphEventMode.ALWAYS
}

function toNodeDefInfo(def: ComfyNodeDefImpl): NodeDefInfo {
  return {
    type: def.name,
    title: def.display_name,
    category: def.category,
    description: def.description,
    isOutputNode: def.output_node,
    inputs: Object.values(def.inputs).map((spec) => ({
      name: spec.name,
      type: spec.type,
      options: {}
    })),
    outputs: def.outputs.map((out) => ({
      name: out.name,
      type: out.type
    }))
  }
}

function allGraphsInRoot(rootGraph: LGraph): LGraph[] {
  const graphs: LGraph[] = [rootGraph]
  for (const subgraph of rootGraph.subgraphs.values()) {
    graphs.push(subgraph)
  }
  return graphs
}

function findGraphByScope(
  rootGraph: LGraph,
  scopeId: GraphScopeId | undefined
): LGraph | undefined {
  if (!scopeId || scopeId === (rootGraph.id as GraphScopeId)) return rootGraph
  for (const subgraph of rootGraph.subgraphs.values()) {
    if ((subgraph.id as GraphScopeId) === scopeId) return subgraph
  }
  return undefined
}

function findNodeInRoot(
  root: LGraph | undefined,
  id: string
): { readonly graph: LGraph; readonly node: LGraphNode } | undefined {
  const found = resolveNode(id)
  return root && found?.graph.rootGraph === root ? found : undefined
}

function resolveQueueTargets(
  root: LGraph,
  targetNodeIds: readonly NodeId[]
): NodeExecutionId[] | undefined {
  const executionIds: NodeExecutionId[] = []
  for (const id of targetNodeIds) {
    const found = findNodeInRoot(root, id)
    const executionId = found && getExecutionIdByNode(root, found.node)
    if (!executionId) return undefined
    executionIds.push(executionId)
  }
  return executionIds
}

function buildSlotRecordList(
  raw: readonly {
    readonly name: string
    readonly label?: string
    readonly type: unknown
  }[]
): readonly SlotShape[] {
  return buildSlotRecords(
    raw.map((entry) => ({
      name: entry.name,
      label: entry.label ?? entry.name,
      type: String(entry.type),
      isWidgetInput: false,
      isConnected: false
    }))
  )
}

interface ApplyOpContext {
  readonly rootGraph: LGraph
  readonly widgetValueStore: ReturnType<typeof useWidgetValueStore>
  readonly resolvedNodes: ReadonlyMap<string, NodeId>
}

type OpApplierMap = {
  [K in Exclude<GraphOp['op'], 'addNode'>]: (
    ctx: ApplyOpContext,
    op: Extract<GraphOp, { readonly op: K }>
  ) => ApplyRefusal | undefined
}

function resolveOpNodeId(ctx: ApplyOpContext, id: string): NodeId {
  return ctx.resolvedNodes.get(id) ?? (id as NodeId)
}

function findGroupInRoot(
  rootGraph: LGraph,
  groupId: string
): { readonly graph: LGraph; readonly group: LGraphGroup } | undefined {
  const found = resolveGroup(groupId)
  return found?.graph.rootGraph === rootGraph ? found : undefined
}

function applyNodeFields(
  node: LGraphNode,
  op: Extract<GraphOp, { op: 'setNodeFields' }>
): void {
  if (op.title !== undefined) node.title = op.title
  if (op.mode !== undefined) node.mode = fromNodeMode(op.mode)
  if (op.collapsed !== undefined) node.flags.collapsed = op.collapsed
  if (op.pinned !== undefined) node.flags.pinned = op.pinned
}

function applyNodeColors(
  node: LGraphNode,
  op: Extract<GraphOp, { op: 'setNodeFields' }>
): void {
  if (op.color !== undefined) node.color = op.color ?? ''
  if (op.bgColor !== undefined) node.bgcolor = op.bgColor ?? ''
}

const HOST_OP_APPLIERS: OpApplierMap = {
  removeNode(ctx, op) {
    const found = findNodeInRoot(ctx.rootGraph, resolveOpNodeId(ctx, op.nodeId))
    if (found) found.graph.remove(found.node)
    return undefined
  },
  setNodeFields(ctx, op) {
    const found = findNodeInRoot(ctx.rootGraph, resolveOpNodeId(ctx, op.nodeId))
    if (!found) return undefined
    applyNodeFields(found.node, op)
    applyNodeColors(found.node, op)
    return undefined
  },
  moveNodes(ctx, op) {
    for (const move of op.moves) {
      const found = findNodeInRoot(
        ctx.rootGraph,
        resolveOpNodeId(ctx, move.nodeId)
      )
      if (found) found.node.pos = [move.position.x, move.position.y]
    }
    return undefined
  },
  resizeNodes(ctx, op) {
    for (const resize of op.resizes) {
      const found = findNodeInRoot(
        ctx.rootGraph,
        resolveOpNodeId(ctx, resize.nodeId)
      )
      if (found) found.node.setSize([resize.size.width, resize.size.height])
    }
    return undefined
  },
  setWidgetValues(ctx, op) {
    const found = findNodeInRoot(ctx.rootGraph, resolveOpNodeId(ctx, op.nodeId))
    if (!found) return undefined
    for (const [name, value] of Object.entries(op.values)) {
      const widgetId = createWidgetId(found.graph.id, found.node.id, name)
      if (ctx.widgetValueStore.setValue(widgetId, value)) continue
      const widget = found.node.widgets?.find((w) => w.name === name)
      if (widget) {
        widget.value = value
        widget.callback?.(widget.value)
      }
    }
    return undefined
  },
  addInput(ctx, op) {
    const found = findNodeInRoot(ctx.rootGraph, resolveOpNodeId(ctx, op.nodeId))
    if (found) found.node.addInput(op.name, op.type)
    return undefined
  },
  removeInput(ctx, op) {
    const found = findNodeInRoot(ctx.rootGraph, resolveOpNodeId(ctx, op.nodeId))
    if (!found) return undefined
    const resolved = resolveSlotRef(
      buildSlotRecordList(found.node.inputs),
      op.slot
    )
    if (resolved.ok) found.node.removeInput(resolved.slot.index)
    return undefined
  },
  addOutput(ctx, op) {
    const found = findNodeInRoot(ctx.rootGraph, resolveOpNodeId(ctx, op.nodeId))
    if (found) found.node.addOutput(op.name, op.type)
    return undefined
  },
  removeOutput(ctx, op) {
    const found = findNodeInRoot(ctx.rootGraph, resolveOpNodeId(ctx, op.nodeId))
    if (!found) return undefined
    const resolved = resolveSlotRef(
      buildSlotRecordList(found.node.outputs),
      op.slot
    )
    if (resolved.ok) found.node.removeOutput(resolved.slot.index)
    return undefined
  },
  connect(ctx, op) {
    const src = findNodeInRoot(
      ctx.rootGraph,
      resolveOpNodeId(ctx, op.source.nodeId)
    )
    const dst = findNodeInRoot(
      ctx.rootGraph,
      resolveOpNodeId(ctx, op.target.nodeId)
    )
    if (!src || !dst) return notFound('A node of the link')
    const srcSlot = resolveSlotRef(
      buildSlotRecordList(src.node.outputs),
      op.source.slot
    )
    const dstSlot = resolveSlotRef(
      buildSlotRecordList(dst.node.inputs),
      op.target.slot
    )
    if (!srcSlot.ok) return srcSlot
    if (!dstSlot.ok) return dstSlot
    return connectSlots(
      src.node,
      srcSlot.slot.index,
      dst.node,
      dstSlot.slot.index
    )
  },
  disconnect(ctx, op) {
    if (op.linkId !== undefined) {
      const parsedLinkId = parseLinkId(op.linkId)
      if (parsedLinkId === undefined) return undefined
      for (const graph of allGraphsInRoot(ctx.rootGraph)) {
        if (graph.links.has(parsedLinkId)) {
          graph.removeLink(parsedLinkId)
          break
        }
      }
      return undefined
    }
    if (!op.target) return undefined
    const dst = findNodeInRoot(
      ctx.rootGraph,
      resolveOpNodeId(ctx, op.target.nodeId)
    )
    if (!dst) return undefined
    const dstSlot = resolveSlotRef(
      buildSlotRecordList(dst.node.inputs),
      op.target.slot
    )
    if (dstSlot.ok) dst.node.disconnectInput(dstSlot.slot.index)
    return undefined
  },
  addGroup(ctx, op) {
    const targetGraph =
      findGraphByScope(ctx.rootGraph, op.graphId) ?? ctx.rootGraph
    const group = new LGraphGroup(op.title)
    group.pos = [op.bounds.x, op.bounds.y]
    group.size = [op.bounds.width, op.bounds.height]
    if (op.color) group.color = op.color
    targetGraph.add(group)
    return undefined
  },
  removeGroup(ctx, op) {
    const found = findGroupInRoot(ctx.rootGraph, op.groupId)
    if (found) found.graph.remove(found.group)
    return undefined
  },
  setGroupBounds(ctx, op) {
    const found = findGroupInRoot(ctx.rootGraph, op.groupId)
    if (!found) return undefined
    found.group.pos = [op.bounds.x, op.bounds.y]
    found.group.size = [op.bounds.width, op.bounds.height]
    if (op.title !== undefined) found.group.title = op.title
    if (op.color !== undefined) found.group.color = op.color ?? ''
    return undefined
  },
  setComponent: () => undefined,
  deleteLegacyProperty(ctx, op) {
    const found = findNodeInRoot(ctx.rootGraph, resolveOpNodeId(ctx, op.nodeId))
    if (!found) return undefined
    if (op.key in found.node.properties) {
      delete found.node.properties[op.key]
    }
    deleteLegacyExtensionEntry(found.node, op.key)
    return undefined
  },
  setProperty(ctx, op) {
    const found = findNodeInRoot(ctx.rootGraph, resolveOpNodeId(ctx, op.nodeId))
    if (!found) return notFound(`Node "${op.nodeId}"`)
    found.node.setProperty(op.name, op.value)
    return isEqual(found.node.properties[op.name], op.value)
      ? undefined
      : {
          reason: 'property_vetoed',
          message: `The node kept another value for property "${op.name}"`
        }
  },
  removeWidget(ctx, op) {
    const found = findNodeInRoot(ctx.rootGraph, resolveOpNodeId(ctx, op.nodeId))
    const widget = found?.node.widgets?.find(({ name }) => name === op.name)
    if (!found || !widget) return notFound(`Widget "${op.name}"`)
    found.node.removeWidget(widget)
    return undefined
  },
  setWidgetOptions(ctx, op) {
    const found = findNodeInRoot(ctx.rootGraph, resolveOpNodeId(ctx, op.nodeId))
    const widget = found?.node.widgets?.find(({ name }) => name === op.name)
    if (!widget) return notFound(`Widget "${op.name}"`)
    const { label, ...options } = op.patch
    if ('label' in op.patch) {
      widget.label = typeof label === 'string' ? label : undefined
    }
    Object.assign(widget.options, options)
    return undefined
  },
  patchSlot(ctx, op) {
    const found = findNodeInRoot(ctx.rootGraph, resolveOpNodeId(ctx, op.nodeId))
    const slots =
      found && (op.side === 'input' ? found.node.inputs : found.node.outputs)
    if (!slots) return notFound(`Node "${op.nodeId}"`)
    const resolved = resolveSlotRef(buildSlotRecordList(slots), op.slot)
    if (!resolved.ok) return resolved
    const slot = slots[resolved.slot.index]
    if (op.patch.name !== undefined) slot.name = op.patch.name
    if (op.patch.label !== undefined) slot.label = op.patch.label ?? undefined
    if (op.patch.type !== undefined) slot.type = op.patch.type
    return undefined
  }
}

function notFound(what: string): ApplyRefusal {
  return { reason: 'entity_not_found', message: `${what} is gone` }
}

function connectSlots(
  output: LGraphNode,
  outputIndex: number,
  input: LGraphNode,
  inputIndex: number
): ApplyRefusal | undefined {
  if (output.connect(outputIndex, input, inputIndex)) return undefined
  const outputType = output.outputs[outputIndex].type
  const inputType = input.inputs[inputIndex].type
  return LiteGraph.isValidConnection(outputType, inputType)
    ? { reason: 'connection_vetoed', message: 'The nodes refused the link' }
    : {
        reason: 'incompatible_connection',
        message: `Output type "${String(outputType)}" does not fit input type "${String(inputType)}"`
      }
}

function applyHostGraphOp(
  ctx: ApplyOpContext,
  op: Exclude<GraphOp, { op: 'addNode' }>
): ApplyRefusal | undefined {
  const applier = HOST_OP_APPLIERS[op.op] as (
    context: ApplyOpContext,
    operation: Exclude<GraphOp, { op: 'addNode' }>
  ) => ApplyRefusal | undefined
  return applier(ctx, op)
}

function resolveCoalesceUndoLength(
  tracker: { readonly undoQueue: unknown[] },
  coalesceKey: string | undefined
): number | undefined {
  if (!coalesceKey) return undefined
  const prev = trackerCoalesceState.get(tracker)
  if (!prev || prev.key !== coalesceKey) return undefined
  if (tracker.undoQueue.length === 0) return undefined
  return tracker.undoQueue.length === prev.undoLength
    ? prev.undoLength
    : undefined
}

function finalizeCoalesceUndo(
  tracker: { readonly undoQueue: unknown[] },
  coalesceKey: string | undefined,
  coalesceUndoLength: number | undefined
): void {
  if (
    coalesceUndoLength !== undefined &&
    tracker.undoQueue.length > coalesceUndoLength
  ) {
    tracker.undoQueue.pop()
  }
  if (coalesceKey) {
    trackerCoalesceState.set(tracker, {
      key: coalesceKey,
      undoLength: tracker.undoQueue.length
    })
  } else {
    trackerCoalesceState.delete(tracker)
  }
}

function createHostDocumentBackend(
  uid: DocumentUid,
  workflow: OpenWorkflow | undefined,
  rootOf: () => LGraph | undefined
): HostDocumentBackend {
  const workflowStore = useWorkflowStore()
  const widgetValueStore = useWidgetValueStore()

  const info: DocumentInfo = {
    uid,
    name: workflow?.filename,
    path: workflow?.path,
    rootGraphId: (rootOf()?.id ?? workflow?.instanceId) as GraphScopeId
  }

  function graphs(): LGraph[] {
    const root = rootOf()
    return root ? allGraphsInRoot(root) : []
  }

  function resolveOwner(
    target: ComponentTarget,
    targetId: NodeId | WidgetId | DocumentUid
  ): object | undefined {
    if (target === 'document') {
      return targetId === uid ? rootOf() : undefined
    }
    if (target === 'node') {
      return findNodeInRoot(rootOf(), targetId)?.node
    }
    const owner = resolveMember(targetId)
    if (owner?.member.kind !== 'widget') return undefined
    const { name } = owner.member
    const found = findNodeInRoot(rootOf(), owner.nodeId)
    return found?.node.widgets?.find((w) => w.name === name)
  }

  return {
    info,
    get transaction() {
      return workflowStore.activeWorkflow?.changeTracker.transaction
    },
    isOpen: () => {
      const root = rootOf()
      return root !== undefined && useApp().rootGraphOrUndefined === root
    },
    isSharedDoc: () => isRootGraphDocBound(rootOf()?.id ?? info.rootGraphId),
    removalShiftsSavedWidget(id, name, removed) {
      const root = rootOf()
      const node = root && findNodeInRoot(root, id)?.node
      if (!node?.serialize_widgets || !node.widgets) return false
      const saved = node.widgets.filter(
        (w) => w.serialize !== false && !removed?.has(w.name)
      )
      const index = saved.findIndex((w) => w.name === name)
      return index >= 0 && index < saved.length - 1
    },
    activeGraphId: () => {
      const shown = useApp().canvasOrUndefined?.graph
      const root = rootOf()
      return (
        root && shown?.rootGraph === root
          ? shown.id
          : (root?.id ?? info.rootGraphId)
      ) as GraphScopeId
    },
    subgraphs: () =>
      [...(rootOf()?.subgraphs.values() ?? [])].map((sg) => ({
        id: sg.id as GraphScopeId,
        name: sg.name
      })),

    getNode(nodeId) {
      const found = findNodeInRoot(rootOf(), nodeId)
      return found && nodeRecord(found.graph, found.node)
    },

    getAllNodes() {
      return graphs().flatMap((graph) =>
        graph.nodes.flatMap((node) => nodeRecord(graph, node) ?? [])
      )
    },

    getLinks() {
      const records: LinkRecord[] = []
      for (const graph of graphs()) {
        for (const link of graph.links.values()) {
          const originNode = graph.getNodeById(link.origin_id)
          const targetNode = graph.getNodeById(link.target_id)
          const originId = originNode && idOf(originNode)
          const targetId = targetNode && idOf(targetNode)
          if (!originNode || !targetNode || !originId || !targetId) continue
          const originSlots = buildSlotRecordList(originNode.outputs)
          const targetSlots = buildSlotRecordList(targetNode.inputs)
          const originSlot = originSlots.at(link.origin_slot)
          const targetSlot = targetSlots.at(link.target_slot)
          records.push({
            id: linkIdOf(link.id),
            graphId: graph.id as GraphScopeId,
            source: {
              nodeId: originId,
              slot: originSlot
                ? slotRefFromSlot(originSlots, originSlot)
                : { index: link.origin_slot }
            },
            target: {
              nodeId: targetId,
              slot: targetSlot
                ? slotRefFromSlot(targetSlots, targetSlot)
                : { index: link.target_slot }
            },
            type: String(link.type),
            isFloating: false
          })
        }
      }
      return records
    },

    getGroups(graphId) {
      const root = rootOf()
      const scoped = graphId
        ? [root && findGraphByScope(root, graphId)].filter(
            (g): g is LGraph => g !== undefined
          )
        : graphs()
      return scoped.flatMap((graph) =>
        graph.groups.map((group) => groupRecord(graph, group))
      )
    },

    getSelection() {
      const selected = useApp().canvasOrUndefined?.selected_nodes
      if (!selected) return []
      const root = rootOf()
      return Object.values(selected).flatMap((node) =>
        root && node.graph?.rootGraph === root ? (idOf(node) ?? []) : []
      )
    },

    select(nodeIds) {
      const canvas = useApp().canvasOrUndefined
      if (!canvas) return false
      const nodes: LGraphNode[] = []
      for (const id of nodeIds) {
        const found = findNodeInRoot(rootOf(), id)
        if (found) nodes.push(found.node)
      }
      canvas.selectNodes(nodes)
      return true
    },

    setStatus(packId, nodeId, status) {
      const found = findNodeInRoot(rootOf(), nodeId)
      if (found) setNodeStatus(found.node, packId, status)
    },

    setProgress(packId, nodeId, fraction) {
      const found = findNodeInRoot(rootOf(), nodeId)
      if (found) setNodeProgress(found.node, packId, fraction)
    },

    snapshot() {
      return toSafeJson(rootOf()?.serialize() ?? {}) as Readonly<
        Record<string, JsonValue>
      >
    },

    readPersistedComponent(target, targetId, key) {
      const owner = resolveOwner(target, targetId)
      if (!owner) return undefined
      return getNamespacedExtensionEntry(owner, key)
    },

    writePersistedComponent(target, targetId, key, value) {
      const owner = resolveOwner(target, targetId)
      if (!owner) return false
      return setNamespacedExtensionEntry(
        owner,
        key,
        value as Parameters<typeof setNamespacedExtensionEntry>[2]
      )
    },

    readLegacyFields(target, targetId) {
      const owner = resolveOwner(target, targetId)
      if (!owner) return undefined
      const legacy = getLegacyExtensionSnapshot(owner)
      if (target === 'node' && 'properties' in owner) {
        const props = (owner as LGraphNode).properties
        return { ...props, ...legacy }
      }
      return legacy
    },

    applyRemoteLayout(version, fn) {
      const tracker = workflowStore.activeWorkflow?.changeTracker
      if (!tracker?.applyRemoteLayout) return
      return tracker.applyRemoteLayout(version, fn)
    },
    runUndoStep<T>(
      fn: () => T,
      options?: { readonly coalesceKey?: string }
    ): T {
      const tracker = workflowStore.activeWorkflow?.changeTracker
      if (!tracker) return fn()
      const coalesceKey = options?.coalesceKey
      const coalesceUndoLength = resolveCoalesceUndoLength(tracker, coalesceKey)
      try {
        return tracker.runTransaction(fn)
      } finally {
        finalizeCoalesceUndo(tracker, coalesceKey, coalesceUndoLength)
      }
    },

    createNode(op) {
      const root = rootOf()
      const targetGraph = root && findGraphByScope(root, op.graphId)
      if (!targetGraph) {
        return { ok: false, message: 'The target graph no longer exists' }
      }
      try {
        const node = LiteGraph.createNode(op.type, op.title)
        if (!node) {
          return {
            ok: false,
            message: `Could not create node type "${op.type}"`
          }
        }
        if (op.title !== undefined) node.title = op.title
        if (op.position) node.pos = [op.position.x, op.position.y]
        if (targetGraph.add(node) !== node) {
          return { ok: false, message: `Could not add node type "${op.type}"` }
        }
        const nodeId = idOf(node)
        if (!nodeId) {
          return { ok: false, message: `Could not add node type "${op.type}"` }
        }
        return { ok: true, nodeId }
      } catch (cause) {
        return {
          ok: false,
          message: `Could not add node type "${op.type}"`,
          cause
        }
      }
    },

    applyOp(op, resolvedNodes) {
      const root = rootOf()
      return root
        ? applyHostGraphOp(
            { rootGraph: root, widgetValueStore, resolvedNodes },
            op
          )
        : { reason: 'document_closed', message: 'The document is closed' }
    },

    onCommit: (listener) => onCommits(uid, listener)
  }
}

function backendOf(workflow: OpenWorkflow): HostDocumentBackend {
  return createHostDocumentBackend(
    documentUid(workflow),
    workflow,
    () => workflow.graph ?? undefined
  )
}

function createMountedElementComponent(
  render: (el: HTMLElement, signal: AbortSignal) => void
) {
  return defineComponent({
    setup() {
      const container = ref<HTMLElement | null>(null)
      const controller = new AbortController()
      onMounted(() => {
        if (container.value) {
          render(container.value, controller.signal)
        }
      })
      onBeforeUnmount(() => {
        controller.abort()
      })
      return () => h('div', { ref: container, class: 'w-full h-full' })
    }
  })
}

/** Creates the live ComfyUI_frontend `ExtApiHost` backed by Pinia stores and LiteGraph. */
export function createComfyExtApiHost(): ExtApiHost {
  const defRefreshListeners = new Set<() => void>()
  provideDocuments(() => {
    const { activeWorkflow, openWorkflows } = useWorkflowStore()
    return activeWorkflow ? [activeWorkflow, ...openWorkflows] : openWorkflows
  })

  function getActiveRootGraph(): LGraph | undefined {
    try {
      return useApp().rootGraphOrUndefined
    } catch {
      return undefined
    }
  }

  registerLinkRule(
    (output, input) =>
      !output.node.graph ||
      evaluateExtConnectionRules(
        output.node,
        output.index,
        input.node,
        input.index
      )
  )

  const syncedCustomColorTypes = new Set<string>()
  watch(
    extRegistryVersion,
    () => {
      try {
        const canvas = useApp().canvas
        const colors = listExtCustomTypeColors()
        for (const prevType of syncedCustomColorTypes) {
          if (!(prevType in colors)) {
            delete canvas.default_connection_color_byType[prevType]
            syncedCustomColorTypes.delete(prevType)
          }
        }
        for (const [slotType, color] of Object.entries(colors)) {
          canvas.default_connection_color_byType[slotType] = color
          syncedCustomColorTypes.add(slotType)
        }
        canvas.setDirty(true, true)
      } catch {
        // App canvas not yet initialized during early boot or headless tests.
      }
    },
    { flush: 'sync' }
  )

  function activeBackend(): HostDocumentBackend | undefined {
    const root = getActiveRootGraph()
    const workflow = useWorkflowStore().activeWorkflow
    if (!root) return undefined
    if (workflow?.graph === root) return backendOf(workflow)
    const uid = documentOfRoot(root)
    return createHostDocumentBackend(uid, undefined, () =>
      documentOfRoot(root) === uid ? root : undefined
    )
  }

  let attachedCanvasEl: HTMLCanvasElement | undefined
  const handleClassicCanvasEvent: EventListener = (rawEvent) => {
    const detail = (
      rawEvent as CustomEvent<
        { subType?: string; node?: LGraphNode } | undefined
      >
    ).detail
    if (detail?.subType !== 'node-double-click' || !detail.node?.graph) return
    dispatchExtNodeDoubleClick(detail.node)
  }

  function ensureClassicDoubleClickHook(): void {
    try {
      const canvasEl = useApp().canvas.canvas
      if (canvasEl === attachedCanvasEl) return
      attachedCanvasEl?.removeEventListener(
        'litegraph:canvas',
        handleClassicCanvasEvent
      )
      attachedCanvasEl = canvasEl
      canvasEl.addEventListener('litegraph:canvas', handleClassicCanvasEvent)
    } catch {
      // Canvas not mounted yet.
    }
  }
  ensureClassicDoubleClickHook()

  return {
    documents: {
      active() {
        ensureClassicDoubleClickHook()
        return activeBackend()
      },
      get(uid) {
        const workflow = useWorkflowStore().openWorkflows.find(
          (open) => documentUid(open) === uid
        )
        if (workflow) return backendOf(workflow)
        const active = activeBackend()
        return active?.info.uid === uid ? active : undefined
      },
      all() {
        return useWorkflowStore().openWorkflows.map(
          (workflow) => backendOf(workflow).info
        )
      },
      async open(workflow) {
        try {
          await useApp().loadGraphData(
            workflow as unknown as ComfyWorkflowJSON,
            true
          )
          const root = getActiveRootGraph()
          return root ? documentOfRoot(root) : undefined
        } catch (error) {
          reportError(error, {
            errorType: 'ext_api_document_open_failed',
            surface: 'platform'
          })
          return undefined
        }
      },
      onCommit: (listener) => onCommits(undefined, listener),
      onLifecycle(listener) {
        const workflowStore = useWorkflowStore()
        const knownOpen = new Map<string, DocumentInfo>()
        for (const wf of workflowStore.openWorkflows) {
          knownOpen.set(wf.key, backendOf(wf).info)
        }
        let previousActiveInfo = workflowStore.activeWorkflow
          ? backendOf(workflowStore.activeWorkflow).info
          : undefined
        const stopOpenWatch = watch(
          () => workflowStore.openWorkflows.map((wf) => wf.key),
          () => {
            const currentKeys = new Set<string>()
            for (const wf of workflowStore.openWorkflows) {
              currentKeys.add(wf.key)
              if (!knownOpen.has(wf.key)) {
                const info = backendOf(wf).info
                knownOpen.set(wf.key, info)
                listener({ phase: 'open', doc: info })
              }
            }
            for (const [key, info] of knownOpen) {
              if (!currentKeys.has(key)) {
                knownOpen.delete(key)
                listener({ phase: 'close', doc: info })
              }
            }
          }
        )
        const stopActiveWatch = watch(
          () => workflowStore.activeWorkflow?.key,
          () => {
            if (previousActiveInfo) {
              listener({ phase: 'deactivate', doc: previousActiveInfo })
            }
            const active = workflowStore.activeWorkflow
            if (!active) {
              previousActiveInfo = undefined
              return
            }
            const info = backendOf(active).info
            previousActiveInfo = info
            listener({ phase: 'activate', doc: info })
          }
        )
        return () => {
          stopOpenWatch()
          stopActiveWatch()
        }
      }
    },

    defs: {
      get(type) {
        const def = useNodeDefStore().getNodeDefByName(type)
        return def ? toNodeDefInfo(def) : undefined
      },
      has(type) {
        return useNodeDefStore().getNodeDefByName(type) !== undefined
      },
      isNodeType(type) {
        return Object.hasOwn(LiteGraph.registered_node_types, type)
      },
      all() {
        return useNodeDefStore().nodeDefs.map(toNodeDefInfo)
      },
      isTypeCompatible(outputType, inputType) {
        return LiteGraph.isValidConnection(outputType, inputType)
      },
      async refresh() {
        try {
          const defs = await api.getNodeDefs()
          useNodeDefStore().updateNodeDefs(Object.values(defs))
          for (const listener of defRefreshListeners) {
            listener()
          }
          return true
        } catch (error) {
          reportError(error, {
            errorType: 'ext_api_defs_refresh_failed',
            surface: 'platform'
          })
          return false
        }
      },
      onRefreshed(listener) {
        defRefreshListeners.add(listener)
        return () => defRefreshListeners.delete(listener)
      }
    },

    queue: {
      async run(docUid, options) {
        const root = getActiveRootGraph()
        if (!root || documentOfRoot(root) !== docUid) return false
        const queueNodeIds = resolveQueueTargets(
          root,
          options?.targetNodeIds ?? []
        )
        if (!queueNodeIds) return false
        try {
          await useApp().queuePrompt(
            0,
            1,
            queueNodeIds.length > 0 ? { queueNodeIds } : {}
          )
          return true
        } catch (error) {
          reportError(error, {
            errorType: 'ext_api_queue_run_failed',
            surface: 'platform'
          })
          return false
        }
      },
      async interrupt() {
        await api.interrupt(null)
      },
      pending: () => useQueuePendingTaskCountStore().count,
      onAfterRun(listener) {
        return onExtQueueAfterRun(listener)
      },
      onRejected(listener) {
        return onExtQueueRejected(listener)
      },
      onPendingChanged(listener) {
        const handler = (
          event: CustomEvent<{
            exec_info?: { queue_remaining?: number }
          } | null>
        ) => {
          const remaining = event.detail?.exec_info?.queue_remaining
          if (typeof remaining === 'number') listener(remaining)
        }
        api.addEventListener('status', handler)
        return () => api.removeEventListener('status', handler)
      },
      onExecutionStart(listener) {
        return onExtExecutionStart(listener)
      },
      onNodeExecuting(listener) {
        const handler: Parameters<
          typeof api.addEventListener<'executing'>
        >[1] = (event) => {
          const root = getActiveRootGraph()
          const execId = event.detail
          if (!root || !execId) return
          const node = getNodeByExecutionId(root, String(execId))
          const nodeId = node && idOf(node)
          if (!node || !nodeId) return
          listener({
            docUid: documentOfRoot(root),
            nodeId,
            nodeType: node.type,
            at: Date.now()
          })
        }
        api.addEventListener('executing', handler)
        return () => api.removeEventListener('executing', handler)
      },
      onNodeExecuted(listener) {
        const handler = (event: CustomEvent<ExecutedWsMessage>) => {
          const root = getActiveRootGraph()
          if (!root) return
          const node = getNodeByExecutionId(
            root,
            String(event.detail.display_node || event.detail.node)
          )
          const nodeId = node && idOf(node)
          if (!node || !nodeId) return
          listener({
            docUid: documentOfRoot(root),
            nodeId,
            nodeType: node.type,
            at: Date.now(),
            output: toSafeJson(event.detail.output) as Readonly<
              Record<string, JsonValue>
            >
          })
        }
        api.addEventListener('executed', handler)
        return () => api.removeEventListener('executed', handler)
      },
      onNodePreview(listener) {
        const handler = (
          event: CustomEvent<{ blob?: Blob; nodeId?: string } | null>
        ) => {
          const root = getActiveRootGraph()
          const detail = event.detail
          if (!root || !detail?.blob || !detail.nodeId) return
          const node = getNodeByExecutionId(root, detail.nodeId)
          const nodeId = node && idOf(node)
          if (!node || !nodeId) return
          listener({
            docUid: documentOfRoot(root),
            nodeId,
            blob: detail.blob
          })
        }
        api.addEventListener('b_preview_with_metadata', handler)
        return () => api.removeEventListener('b_preview_with_metadata', handler)
      }
    },

    ui: {
      addSidebarTab(packId, tab) {
        const store = useSidebarTabStore()
        const fullId = `${packId}.${tab.id}`
        let mountController: AbortController | null = null
        store.registerSidebarTab(
          {
            id: fullId,
            title: tab.title,
            icon: tab.icon,
            type: 'custom',
            render: (el) => {
              mountController?.abort()
              mountController = new AbortController()
              tab.render(el, mountController.signal)
            },
            destroy: () => {
              mountController?.abort()
              mountController = null
            }
          },
          undefined,
          packId
        )
        return () => {
          mountController?.abort()
          mountController = null
          store.unregisterSidebarTab(fullId)
        }
      },

      addBottomPanel(packId, panel) {
        const fullId = `${packId}.${panel.id}`
        let mountController: AbortController | null = null
        useBottomPanelStore().registerBottomPanelTab({
          id: fullId,
          title: panel.title,
          type: 'custom',
          render: (el) => {
            mountController?.abort()
            mountController = new AbortController()
            panel.render(el, mountController.signal)
          },
          destroy: () => {
            mountController?.abort()
            mountController = null
          }
        })
        return () => {
          mountController?.abort()
          mountController = null
          useBottomPanelStore().unregisterBottomPanelTab(fullId)
        }
      },

      addTopBarBadge(packId, badge) {
        const fullId = `${packId}.${badge.id}`
        useTopbarBadgeStore().registerDynamicBadge(fullId, {
          text: badge.text,
          label: badge.label,
          variant: badge.variant,
          tooltip: badge.tooltip
        })
        return {
          update: (patch) =>
            useTopbarBadgeStore().updateDynamicBadge(fullId, patch),
          remove: () => useTopbarBadgeStore().unregisterDynamicBadge(fullId)
        }
      },

      addActionBarButton(packId, button) {
        const fullId = `${packId}.${button.id}`
        useActionBarButtonStore().registerDynamicButton(fullId, {
          icon: button.icon,
          label: button.label,
          tooltip: button.tooltip,
          onClick: () => button.run()
        })
        return {
          remove: () =>
            useActionBarButtonStore().unregisterDynamicButton(fullId)
        }
      },

      openDialog(packId, dialog) {
        const dialogService = useDialogService()
        const { closeDialog } = dialogService.showExtensionDialog({
          key: `${packId}.${dialog.key}`,
          title: dialog.title,
          component: createMountedElementComponent(dialog.render)
        })
        return { close: closeDialog }
      },

      async prompt(opts) {
        const result = await useDialogService().prompt({
          title: opts.label,
          message: opts.label,
          defaultValue: opts.value,
          placeholder: opts.placeholder
        })
        return result ?? undefined
      },

      notify(opts) {
        const toast = useToast()
        const options = {
          description: opts.detail,
          duration: opts.life
        }
        switch (opts.severity) {
          case 'success':
            toast.success(opts.summary, options)
            break
          case 'warn':
            toast.warning(opts.summary, options)
            break
          case 'error':
            toast.error(opts.summary, options)
            break
          default:
            toast.info(opts.summary, options)
            break
        }
      }
    },

    commands: {
      register(packId, cmd) {
        const commandStore = useCommandStore()
        commandStore.registerCommand({
          id: cmd.id,
          label: cmd.label,
          source: packId,
          function: () => cmd.run()
        })
        if (cmd.keybinding) {
          const parts = cmd.keybinding.split('+').map((part) => part.trim())
          const key = parts.at(-1) ?? ''
          const mods = new Set(parts.slice(0, -1).map((m) => m.toLowerCase()))
          useKeybindingStore().addDefaultKeybinding(
            new KeybindingImpl({
              commandId: cmd.id,
              targetElementId:
                cmd.scope === 'canvas' ? 'graph-canvas' : undefined,
              combo: {
                key,
                ctrl: mods.has('ctrl') || mods.has('control'),
                alt: mods.has('alt'),
                shift: mods.has('shift'),
                meta: mods.has('meta') || mods.has('cmd')
              }
            })
          )
        }
        return () => {
          commandStore.unregisterCommand(cmd.id)
        }
      },
      async run(id) {
        const commandStore = useCommandStore()
        if (!commandStore.isRegistered(id)) return false
        await commandStore.execute(id)
        return true
      }
    },

    settings: {
      declare(_packId, def) {
        const setting: SettingParams = {
          id: def.id as keyof Settings,
          name: def.name,
          type: def.type,
          defaultValue: def.defaultValue,
          tooltip: def.tooltip,
          category: def.category ? [...def.category] : undefined,
          options: def.options
            ? def.options.map((opt) =>
                typeof opt === 'string'
                  ? opt
                  : { text: opt.label, value: opt.value }
              )
            : undefined,
          attrs: def.attrs
        }
        useSettingStore().addExtensionSetting(setting)
      },
      get(id) {
        const value = useSettingStore().get(id as keyof Settings)
        return value === undefined ? undefined : toSafeJson(value)
      },
      async set(id, value) {
        await useSettingStore().set(id as keyof Settings, value as never)
      },
      onChange(id, listener) {
        const { off } = useSettingStore().onSettingChanged((change) => {
          if (change.id !== id) return
          listener(
            change.value === undefined ? undefined : toSafeJson(change.value),
            change.oldValue === undefined
              ? undefined
              : toSafeJson(change.oldValue)
          )
        })
        return off
      }
    },

    storage: {
      async get(scopedPath) {
        try {
          const response = await api.getUserData(scopedPath)
          if (!response.ok) return undefined
          return await response.text()
        } catch {
          return undefined
        }
      },
      async set(scopedPath, text) {
        try {
          const response = await api.storeUserData(scopedPath, text, {
            overwrite: true,
            stringify: false,
            throwOnError: false
          })
          return response.ok
        } catch {
          return false
        }
      },
      async remove(scopedPath) {
        try {
          const response = await api.deleteUserData(scopedPath)
          return response.ok
        } catch {
          return false
        }
      },
      async list(scopedFolder) {
        try {
          const items = await api.listUserDataFullInfo(scopedFolder)
          return items.map((item) => item.path)
        } catch {
          return undefined
        }
      }
    },

    backend: {
      url: (route) => api.apiURL(route),
      assetUrl: (route) => api.fileURL(route),
      fetch: (route, init) => api.fetchApi(route, init),
      on(event, listener) {
        const target: EventTarget = api
        const handler: EventListener = (ev) => {
          const detail =
            'detail' in ev ? (ev as CustomEvent<unknown>).detail : null
          listener(toSafeJson(detail))
        }
        target.addEventListener(event, handler)
        return () => target.removeEventListener(event, handler)
      },
      getApiVersion: backendNodeApiVersion,
      hasFeature: backendHasNodeApiFeature
    },

    models: {
      async list(folder) {
        try {
          const files = await api.getModels(folder)
          return files.map((file) => file.name)
        } catch {
          return undefined
        }
      }
    },

    assets: {
      async upload(blob, options) {
        try {
          const form = new FormData()
          form.append('image', blob, options.filename)
          form.append('type', options.type)
          if (options.subfolder) form.append('subfolder', options.subfolder)
          const response = await api.fetchApi('/upload/image', {
            method: 'POST',
            body: form
          })
          if (!response.ok) return undefined
          const body = (await response.json()) as {
            name?: string
            subfolder?: string
            type?: 'input' | 'temp' | 'output'
          }
          const name = body.name ?? options.filename
          const subfolder = body.subfolder ?? options.subfolder ?? ''
          const type = body.type ?? options.type
          const params = new URLSearchParams({ filename: name, type })
          if (subfolder) params.set('subfolder', subfolder)
          return {
            name,
            subfolder,
            type,
            url: api.apiURL(`/view?${params.toString()}`)
          }
        } catch (error) {
          reportError(error, {
            errorType: 'ext_api_asset_upload_failed',
            surface: 'platform'
          })
          return undefined
        }
      }
    },

    reportDeprecation(packId, feature, detail) {
      reportError(new Error(detail), {
        errorType: 'ext_api_deprecated_feature',
        surface: 'platform',
        level: 'warning',
        sentryMode: 'never',
        tags: { pack_id: packId, feature }
      })
    },

    reportFailure(packId, area, error, context) {
      reportError(error, {
        errorType: 'ext_api_pack_failure',
        surface: 'platform',
        level: 'warning',
        sentryMode: 'never',
        tags: { pack_id: packId, area },
        context
      })
    }
  }
}
