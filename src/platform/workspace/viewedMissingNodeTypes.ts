import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'

import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import type { MissingNodeType } from '@/platform/workflowErrors/nodeReplacement/types'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'

/** Missing node types of the root graph on screen. */
export function viewedMissingNodeTypes(): MissingNodeType[] {
  const rootGraph = useExecutionErrorStore().viewedRootGraph
  if (!rootGraph) return []
  return (
    useMissingNodesErrorStore().missingNodesErrorFor(
      toRootGraphId(rootGraph.id)
    )?.nodeTypes ?? []
  )
}
