import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import type { MissingNodeType } from '@/platform/workflowErrors/nodeReplacement/types'
import { viewedRootGraphId } from '@/platform/workflow/management/viewedRootGraph'

export function viewedMissingNodeTypes(): MissingNodeType[] {
  const rootGraphId = viewedRootGraphId()
  if (!rootGraphId) return []
  return (
    useMissingNodesErrorStore().missingNodesErrorFor(rootGraphId)?.nodeTypes ??
    []
  )
}
