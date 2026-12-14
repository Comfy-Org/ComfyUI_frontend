import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import type { MissingNodeType } from '@/platform/workflowErrors/nodeReplacement/types'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'

/** Missing node types of the root graph on screen. */
export function viewedMissingNodeTypes(): MissingNodeType[] {
  const rootGraphId = useExecutionErrorStore().viewedDiagnostics?.rootGraphId
  if (!rootGraphId) return []
  return (
    useMissingNodesErrorStore().missingNodesErrorFor(rootGraphId)?.nodeTypes ??
    []
  )
}
