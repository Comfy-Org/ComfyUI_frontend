import { storeToRefs } from 'pinia'
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { parseNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { useTelemetry } from '@comfyorg/telemetry'
import type {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  Positionable
} from '@/lib/litegraph/src/litegraph'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useApp } from '@/scripts/appInstance'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'
import { getNodeByLocatorId } from '@/utils/graphTraversalUtil'
import { isLGraphNode } from '@/utils/litegraphUtil'
import { isNonNullish } from '@/utils/typeGuardUtil'

import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import type { TurnOrigin } from './useAgentSession'
import type { SelectedNode } from './useCanvasSelection'
import {
  nodeAddressScope,
  selectedNodeKey,
  useCanvasSelection
} from './useCanvasSelection'

type SendNodes =
  | SelectedNode[]
  | ((target: ComfyWorkflow | null) => SelectedNode[])

interface NodeReferenceCanvas {
  readonly selectedItems: Positionable[]
  readonly currentGraph: LGraph | null
  readonly isPickingNodes: boolean
  readonly canvas: LGraphCanvas | null
  startNodePicking(): void
  stopNodePicking(): void
}

interface AgentNodeReferencesOptions {
  canvas: NodeReferenceCanvas
  originWorkflow: (origin?: TurnOrigin) => ComfyWorkflow | undefined
}

function appCanvas(): LGraphCanvas | undefined {
  return useApp().canvas
}

/**
 * Owns the composer's node references: tags staged from canvas picking or
 * the mention picker, the workflow they were captured in, the candidates the
 * mention picker offers, and the selection a send carries. The mounted panel
 * keeps DOM focus and the pointer/keyboard events that drive these commands.
 */
export function useAgentNodeReferences({
  canvas: canvasStore,
  originWorkflow
}: AgentNodeReferencesOptions) {
  const { t } = useI18n()
  const agentPanelStore = useAgentPanelStore()
  const composerStore = useAgentComposerStore()
  const workflowStore = useWorkflowStore()
  const {
    selectedWorkflow: selectedTarget,
    dismissedSelectionSignature,
    enabled: agentEnabled
  } = storeToRefs(agentPanelStore)

  /** Host ids of the viewed subgraph instance, `[]` at the root; undefined when the instance is unknown. */
  function viewedHostPath(): readonly NodeId[] | undefined {
    return canvasStore.currentGraph?.isRootGraph === false
      ? useSubgraphNavigationStore().currentHostPath
      : []
  }

  function nodeAddress(node: LGraphNode): string | undefined {
    const id = String(node.id)
    if (node.graph?.isRootGraph !== false) return id
    const hostPath = viewedHostPath()
    if (!hostPath || node.graph.id !== canvasStore.currentGraph?.id)
      return undefined
    return [...hostPath, id].join('/')
  }

  /** Undefined for an interior node whose instance cannot be determined. */
  function toSelectedNode(node: LGraphNode): SelectedNode | undefined {
    const address = nodeAddress(node)
    if (address === undefined) return undefined
    return {
      id: String(node.id),
      locatorId: workflowStore.nodeToNodeLocatorId(node),
      address,
      title: node.title || node.type
    }
  }

  function toSelectedNodes(nodes: LGraphNode[]): SelectedNode[] {
    return nodes.map(toSelectedNode).filter(isNonNullish)
  }

  const canReferenceNodes = computed(
    () =>
      selectedTarget.value !== null &&
      workflowStore.activeWorkflow?.path === selectedTarget.value.path
  )
  const disabledReason = computed(() => {
    if (selectedTarget.value === null) return t('agent.selectWorkflowForNodes')
    if (!canReferenceNodes.value)
      return t('agent.switchWorkflowForNodes', {
        workflowName: selectedTarget.value.filename
      })
    return undefined
  })

  const selectedNodes = computed<SelectedNode[]>(() =>
    toSelectedNodes(canvasStore.selectedItems.filter(isLGraphNode))
  )
  composerStore.setNodeScope(selectedTarget.value?.instanceId ?? null)
  const {
    staged: tags,
    consume,
    remove,
    add,
    replace
  } = useCanvasSelection({
    staged: computed({
      get: () => composerStore.nodes,
      set: composerStore.setNodes
    }),
    onNodesAdded: agentPanelStore.retainWorkflowTarget,
    retainWhenNotLive: true,
    selection: selectedNodes,
    enabled: () => agentEnabled.value && selectedTarget.value !== null,
    isLive: () => agentPanelStore.isOpen,
    isTracking: () => canReferenceNodes.value && canvasStore.isPickingNodes,
    scope: () => selectedTarget.value?.instanceId ?? null,
    dismissedSignature: dismissedSelectionSignature,
    retainStagedNode: (node) => {
      if (node.address !== undefined) {
        const hostPath = viewedHostPath()
        return (
          hostPath === undefined ||
          nodeAddressScope(node.address) !== hostPath.join('/')
        )
      }
      const locator = parseNodeLocatorId(node.locatorId ?? node.id)
      if (!locator) return false
      const viewedSubgraphUuid =
        canvasStore.currentGraph?.isRootGraph === false
          ? canvasStore.currentGraph.id
          : null
      return locator.subgraphUuid !== viewedSubgraphUuid
    }
  })

  let suppressPickTelemetry = false
  let pendingPickCount = 0
  function reportPlusMenuPicks(count: number): void {
    if (pendingPickCount === 0)
      queueMicrotask(() => {
        const nodeCount = pendingPickCount
        pendingPickCount = 0
        useTelemetry()?.trackAgentNodeTagged({
          source: 'plus_menu',
          node_count: nodeCount
        })
      })
    pendingPickCount += count
  }
  function withoutPickTelemetry(stage: () => void): void {
    suppressPickTelemetry = true
    try {
      stage()
    } finally {
      suppressPickTelemetry = false
    }
  }
  watch(
    tags,
    (next, previous) => {
      const stagedKeys = new Set(next.map(selectedNodeKey))
      const nextKeys = new Set(
        [...composerStore.selectionModeNodeKeys].filter((key) =>
          stagedKeys.has(key)
        )
      )
      if (canvasStore.isPickingNodes) {
        const previousKeys = new Set(previous.map(selectedNodeKey))
        const selectedKeys = new Set(selectedNodes.value.map(selectedNodeKey))
        let pickedCount = 0
        for (const tag of next) {
          const key = selectedNodeKey(tag)
          if (!previousKeys.has(key) && selectedKeys.has(key)) {
            nextKeys.add(key)
            pickedCount++
          }
        }
        if (pickedCount && !suppressPickTelemetry)
          reportPlusMenuPicks(pickedCount)
      }
      composerStore.setSelectionModeNodeKeys(nextKeys)
    },
    { deep: true, flush: 'sync' }
  )
  const hasSelectionModeAddition = computed(() =>
    tags.value.some((tag) =>
      composerStore.selectionModeNodeKeys.has(selectedNodeKey(tag))
    )
  )

  let capturedWorkflow = tags.value.length ? selectedTarget.value : null

  function viewedGraphNodes() {
    return (
      (
        canvasStore.currentGraph ??
        appCanvas()?.graph ??
        useApp().rootGraphOrUndefined
      )?.nodes ?? []
    )
  }

  function mentionableNodes(): SelectedNode[] {
    return canReferenceNodes.value ? toSelectedNodes(viewedGraphNodes()) : []
  }

  watch(
    tags,
    (next) => {
      capturedWorkflow = next.length ? selectedTarget.value : null
    },
    { deep: true, flush: 'sync' }
  )

  function canvasSelectionFor(origin?: TurnOrigin): string[] {
    if (!canReferenceNodes.value) return []
    const active = workflowStore.activeWorkflow
    const matchesActive =
      origin === undefined ||
      (origin !== null &&
        active !== null &&
        (originWorkflow(origin)?.path ?? origin.tabPath) === active.path)
    return matchesActive ? selectedNodes.value.map((node) => node.id) : []
  }

  function resolveSendSelection(
    nodes: SendNodes,
    originCapture: ComfyWorkflow | undefined,
    stagedTarget?: ComfyWorkflow
  ): {
    selectionWorkflow: ComfyWorkflow | null | undefined
    sentNodes: SelectedNode[]
  } | null {
    const selectionWorkflow =
      typeof nodes !== 'function' && nodes.length > 0 && stagedTarget
        ? stagedTarget
        : originCapture
    const sentNodes =
      typeof nodes === 'function' ? nodes(selectionWorkflow ?? null) : nodes
    if (
      stagedTarget !== undefined &&
      sentNodes.length > 0 &&
      selectedTarget.value?.instanceId !== stagedTarget.instanceId
    )
      return null
    return { selectionWorkflow, sentNodes }
  }

  function retarget(target: ComfyWorkflow | null): void {
    canvasStore.stopNodePicking()
    composerStore.setNodeScope(target?.instanceId ?? null)
    capturedWorkflow = null
  }

  function startPicking() {
    if (!canReferenceNodes.value || canvasStore.isPickingNodes) return
    const canvas = appCanvas()
    if (!canvas) return

    const merged = new Map<string, LGraphNode>(
      [...canvas.selectedItems]
        .filter(isLGraphNode)
        .map((node) => [workflowStore.nodeToNodeLocatorId(node), node] as const)
    )
    const rootGraph = useApp().rootGraphOrUndefined
    const hostPath = viewedHostPath()?.join('/')
    for (const tag of tags.value) {
      if (
        tag.address !== undefined &&
        nodeAddressScope(tag.address) !== hostPath
      )
        continue
      const key = tag.locatorId ?? tag.id
      const node = rootGraph && getNodeByLocatorId(rootGraph, key)
      if (node) merged.set(key, node)
    }
    if (merged.size) {
      canvas.selectItems([...merged.values()])
    }
    canvasStore.startNodePicking()
    return canvas
  }

  function pickMention(node: SelectedNode): void {
    if (!canReferenceNodes.value) return
    const stagedBefore = tags.value.length
    withoutPickTelemetry(() => add(node))
    if (tags.value.length > stagedBefore)
      useTelemetry()?.trackAgentNodeTagged({
        source: 'mention_picker',
        node_count: 1
      })
  }

  function removeTag(id: string): void {
    const node = canvasStore.selectedItems.filter(isLGraphNode).find((item) => {
      const node = toSelectedNode(item)
      return node !== undefined && selectedNodeKey(node) === id
    })
    remove(id)
    if (node) {
      canvasStore.canvas?.deselect(node)
      canvasStore.canvas?.setDirty(true)
    }
  }

  return {
    tags,
    hasSelectionModeAddition,
    disabledReason,
    canReferenceNodes,
    capturedWorkflow: () => capturedWorkflow,
    mentionableNodes,
    canvasSelectionFor,
    resolveSendSelection,
    consume,
    /** Replaces staged tags without reporting them as user picks. */
    restore: (nodes: SelectedNode[]) =>
      withoutPickTelemetry(() => replace(nodes)),
    replace,
    retarget,
    startPicking,
    pickMention,
    removeTag
  }
}
