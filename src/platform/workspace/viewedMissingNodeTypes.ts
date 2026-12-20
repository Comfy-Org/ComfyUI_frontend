import { viewedRootGraphId } from '@/platform/workflow/management/viewedRootGraph'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import type { MissingNodeType } from '@/platform/workflowErrors/nodeReplacement/types'

/** Missing node types of the root graph on screen. */
export function viewedMissingNodeTypes(): MissingNodeType[] {
  const rootGraphId = viewedRootGraphId()
  if (!rootGraphId) return []
  return (
    useMissingNodesErrorStore().missingNodesErrorFor(rootGraphId)?.nodeTypes ??
    []
  )
}
