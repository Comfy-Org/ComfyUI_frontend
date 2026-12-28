import type { LGraph, LGraphNode } from '@comfyorg/litegraph/litegraph'
import { LiteGraph } from '@comfyorg/litegraph/litegraph'
import { nodeDefinition } from '@comfyorg/litegraph/nodeConstruction'
import {
  getExecutionIdByNode,
  isExecutionPathActive,
  mapUniqueNodes,
} from '@comfyorg/litegraph/utils/graphTraversalUtil'
import { defineStore } from 'pinia'
import { ref } from 'vue'

import {
  dedupeMissingNodeTypes,
  removePendingMissingNodeTypesByExecutionIdPrefix,
  removePendingMissingNodeTypesByNodeId,
  removePendingMissingNodeTypesByType,
} from '@/platform/workflow/core/utils/pendingWarnings'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import type { MissingNodeType } from '@/platform/workflowErrors/nodeReplacement/types'

/** Installed nodes whose definition is deprecated and whose registered replacement can be created. */
export const useDeprecatedNodesStore = defineStore('deprecatedNodes', () => {
  const nodeTypes = ref<MissingNodeType[]>([])

  function entryFor(
    node: LGraphNode,
    nodeId: string,
  ): MissingNodeType | undefined {
    if (!nodeDefinition(node)?.deprecated) return undefined
    const replacement = useNodeReplacementStore().getReplacementFor(node.type)
    if (!replacement) return undefined
    if (!(replacement.new_node_id in LiteGraph.registered_node_types))
      return undefined
    return { type: node.type, nodeId, isReplaceable: true, replacement }
  }

  function rescan(rootGraph: LGraph | undefined): void {
    if (!rootGraph) {
      nodeTypes.value = []
      return
    }
    nodeTypes.value = mapUniqueNodes(rootGraph, (node) => {
      if (!nodeDefinition(node)?.deprecated) return undefined
      const nodeId = getExecutionIdByNode(rootGraph, node)
      if (!nodeId || !isExecutionPathActive(rootGraph, nodeId)) return undefined
      return entryFor(node, nodeId)
    })
  }

  function addNode(node: LGraphNode, executionId: string): void {
    const entry = entryFor(node, executionId)
    if (entry)
      nodeTypes.value = dedupeMissingNodeTypes([...nodeTypes.value, entry])
  }

  function removeByType(types: string[]): void {
    nodeTypes.value = removePendingMissingNodeTypesByType(
      nodeTypes.value,
      types,
    )
  }

  function removeByNodeId(executionId: string): void {
    nodeTypes.value = removePendingMissingNodeTypesByExecutionIdPrefix(
      removePendingMissingNodeTypesByNodeId(nodeTypes.value, executionId),
      `${executionId}:`,
    )
  }

  return { nodeTypes, rescan, addNode, removeByType, removeByNodeId }
})
