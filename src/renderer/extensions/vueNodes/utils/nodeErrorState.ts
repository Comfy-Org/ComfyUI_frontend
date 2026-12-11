import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import type { GraphDiagnostics } from '@/stores/executionErrorStore'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import { locatorIdFromState } from '@/utils/graphTraversalUtil'

function diagnosticsForNode(
  rootGraph: LGraph | undefined,
  node: LGraphNode | null
): GraphDiagnostics | undefined {
  const root = node?.graph?.rootGraph ?? rootGraph
  return root ? useExecutionErrorStore().diagnosticsFor(root) : undefined
}

function hasNodeErrorIn(
  diagnostics: GraphDiagnostics,
  state: NodeState,
  node: LGraphNode | null
): boolean {
  const locatorId = locatorIdFromState(state, diagnostics.rootGraphId)
  const hasNodeScopedError =
    locatorId !== null &&
    !!(
      diagnostics.executionErrorNodeLocatorId === locatorId ||
      diagnostics.getNodeErrors(locatorId) ||
      diagnostics.hasMissingModelOnNode(locatorId) ||
      diagnostics.hasMissingMediaOnNode(locatorId)
    )
  if (hasNodeScopedError) return true

  return (
    node !== null &&
    (diagnostics.isContainerWithInternalError(node) ||
      diagnostics.isContainerWithMissingResource(node))
  )
}

/**
 * Reads diagnostics of the node's root graph, or `rootGraph` without a live
 * node; `node.has_errors` is untracked and would latch.
 */
export function nodeHasError(
  state: NodeState,
  rootGraph: LGraph | undefined,
  node: LGraphNode | null
): boolean {
  const diagnostics = diagnosticsForNode(rootGraph, node)
  return !!diagnostics && hasNodeErrorIn(diagnostics, state, node)
}

export function getNodeErrorSeverity(
  state: NodeState,
  rootGraph: LGraph | undefined,
  node: LGraphNode | null
): 'none' | 'missing' | 'error' {
  const diagnostics = diagnosticsForNode(rootGraph, node)
  if (!diagnostics) return 'none'
  const locator = locatorIdFromState(state, diagnostics.rootGraphId)
  if (locator && diagnostics.blockingErrorNodeLocatorIds.has(locator)) {
    return 'error'
  }
  return hasNodeErrorIn(diagnostics, state, node) ? 'missing' : 'none'
}
