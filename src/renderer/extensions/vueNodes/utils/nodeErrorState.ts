import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import { locatorIdFromState } from '@/utils/graphTraversalUtil'
import type { UUID } from '@/utils/uuid'

/** Reads the error stores directly; `node.has_errors` is untracked and would latch. */
export function nodeHasError(
  state: NodeState,
  rootGraphId: UUID | undefined,
  node: LGraphNode | null
): boolean {
  const executionErrorStore = useExecutionErrorStore()
  const missingModelStore = useMissingModelStore()
  const missingMediaStore = useMissingMediaStore()

  const locatorId = locatorIdFromState(state, rootGraphId)
  const hasNodeScopedError =
    locatorId !== null &&
    !!(
      executionErrorStore.lastExecutionErrorNodeLocatorId === locatorId ||
      executionErrorStore.getNodeErrors(locatorId) ||
      missingModelStore.hasMissingModelOnNode(locatorId) ||
      missingMediaStore.hasMissingMediaOnNode(locatorId)
    )
  if (hasNodeScopedError) return true

  return (
    node !== null &&
    (executionErrorStore.isContainerWithInternalError(node) ||
      useMissingNodesErrorStore().isContainerWithMissingNode(node) ||
      missingModelStore.isContainerWithMissingModel(node) ||
      missingMediaStore.isContainerWithMissingMedia(node))
  )
}

export type NodeErrorSeverity = 'none' | 'warning' | 'missing' | 'error'

export function getNodeErrorSeverity(
  state: NodeState,
  rootGraphId: UUID | undefined,
  node: LGraphNode | null
): NodeErrorSeverity {
  const locator = locatorIdFromState(state, rootGraphId)
  if (
    locator &&
    useExecutionErrorStore().blockingErrorNodeLocatorIds.has(locator)
  ) {
    return 'error'
  }
  if (nodeHasError(state, rootGraphId, node)) return 'missing'
  return node && useExecutionErrorStore().hasNodeWarning(node)
    ? 'warning'
    : 'none'
}
