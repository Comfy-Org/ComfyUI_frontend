import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'

import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { WorkflowNodes } from '@/stores/agentHighlightStore'
import { mapUniqueNodes } from '@/utils/graphTraversalUtil'

export function workflowNodesOf(
  rootGraph: LGraph | undefined,
): WorkflowNodes | null {
  if (!rootGraph) return null
  const { nodeToNodeLocatorId } = useWorkflowStore()
  return {
    rootGraphId: toRootGraphId(rootGraph.id),
    readNodes: () => new Set(mapUniqueNodes(rootGraph, nodeToNodeLocatorId)),
  }
}
