import type { NodeState } from '@comfyorg/graph-model/nodeState'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { GraphDiagnostics } from '@/platform/execution/diagnostics/graphDiagnostics'
import { locatorIdFromState } from '@/utils/graphTraversalUtil'

function hasNodeErrorIn(
  diagnostics: GraphDiagnostics,
  state: NodeState,
  node: LGraphNode | null,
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

export function nodeHasError(
  state: NodeState,
  diagnostics: GraphDiagnostics | null,
  node: LGraphNode | null,
): boolean {
  return !!diagnostics && hasNodeErrorIn(diagnostics, state, node)
}

export type NodeErrorSeverity = 'none' | 'warning' | 'missing' | 'error'

export function getNodeErrorSeverity(
  state: NodeState,
  diagnostics: GraphDiagnostics | null,
  node: LGraphNode | null,
): NodeErrorSeverity {
  if (!diagnostics) return 'none'
  const locator = locatorIdFromState(state, diagnostics.rootGraphId)
  if (locator && diagnostics.blockingErrorNodeLocatorIds.has(locator)) {
    return 'error'
  }
  if (hasNodeErrorIn(diagnostics, state, node)) return 'missing'
  return node && diagnostics.hasNodeWarning(node) ? 'warning' : 'none'
}

/** Whether all the node needs is a media file the user can pick on the node itself. */
export function needsOnlyMissingInput(
  state: NodeState,
  diagnostics: GraphDiagnostics | null,
  node: LGraphNode | null,
): boolean {
  if (!diagnostics || node?.isSubgraphNode()) return false
  const locator = locatorIdFromState(state, diagnostics.rootGraphId)
  return (
    locator !== null &&
    getNodeErrorSeverity(state, diagnostics, node) === 'missing' &&
    diagnostics.hasMissingMediaOnNode(locator) &&
    !diagnostics.hasMissingModelOnNode(locator)
  )
}
