import { computed, watch } from 'vue'

import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { NodeError } from '@comfyorg/api-client/types'
import { getParentExecutionIds } from '@comfyorg/graph-model/nodeIdentification'
import { hasErrorForSlot } from '@/utils/executionErrorUtil'
import { forEachNode, getNodeByExecutionId } from '@/utils/graphTraversalUtil'

function setNodeHasErrors(node: LGraphNode, hasErrors: boolean): void {
  if (node.has_errors === hasErrors) return
  const oldValue = node.has_errors
  node.has_errors = hasErrors
  node.graph?.trigger('node:property:changed', {
    type: 'node:property:changed',
    nodeId: node.id,
    property: 'has_errors',
    oldValue,
    newValue: hasErrors,
  })
}

function reconcileNodeErrorFlags(
  rootGraph: LGraph,
  nodeErrors: Record<string, NodeError> | null,
  missingModelExecIds: Set<string>,
  missingMediaExecIds: Set<string> = new Set(),
  missingNodeExecIds: Set<string> = new Set(),
): void {
  const flaggedNodes = new Set<LGraphNode>()
  const errorsByNode = new Map<LGraphNode, NodeError['errors']>()

  if (nodeErrors) {
    for (const [executionId, nodeError] of Object.entries(nodeErrors)) {
      const node = getNodeByExecutionId(rootGraph, executionId)
      if (!node) continue

      flaggedNodes.add(node)
      errorsByNode.set(node, [
        ...(errorsByNode.get(node) ?? []),
        ...nodeError.errors,
      ])

      for (const parentId of getParentExecutionIds(executionId)) {
        const parentNode = getNodeByExecutionId(rootGraph, parentId)
        if (parentNode) flaggedNodes.add(parentNode)
      }
    }
  }

  for (const execId of missingModelExecIds) {
    const node = getNodeByExecutionId(rootGraph, execId)
    if (node) flaggedNodes.add(node)
  }

  for (const execId of missingMediaExecIds) {
    const node = getNodeByExecutionId(rootGraph, execId)
    if (node) flaggedNodes.add(node)
  }
  for (const execId of missingNodeExecIds) {
    const node = getNodeByExecutionId(rootGraph, execId)
    if (node) flaggedNodes.add(node)
  }

  forEachNode(rootGraph, (node) => {
    setNodeHasErrors(node, flaggedNodes.has(node))

    const ownErrors = errorsByNode.get(node)
    for (const slot of node.inputs) {
      slot.hasErrors =
        !!slot.name && !!ownErrors && hasErrorForSlot(ownErrors, slot.name)
    }
  })
}

interface NodeErrorFlagSources {
  nodeErrors: Record<string, NodeError> | null
  missingModelExecutionIds: Set<string>
  missingMediaExecutionIds: Set<string>
  missingNodeExecutionIds: Set<string>
}

export function useNodeErrorFlagSync(
  rootGraph: LGraph,
  sources: () => NodeErrorFlagSources,
): () => void {
  const settingStore = useSettingStore()
  const showErrorsTab = computed(() =>
    settingStore.get('Comfy.RightSidePanel.ShowErrorsTab'),
  )

  return watch(
    [sources, showErrorsTab],
    ([current, showsErrorsTab]) => {
      reconcileNodeErrorFlags(
        rootGraph,
        current.nodeErrors,
        showsErrorsTab ? current.missingModelExecutionIds : new Set(),
        showsErrorsTab ? current.missingMediaExecutionIds : new Set(),
        current.missingNodeExecutionIds,
      )
    },
    { flush: 'post', immediate: true },
  )
}
