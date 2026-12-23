import type { NodeState } from '@comfyorg/graph-model/nodeState'
import type { LGraphNode } from '@comfyorg/litegraph/litegraph'
import { locatorIdFromState } from '@comfyorg/litegraph/utils/graphTraversalUtil'

import type { GraphDiagnostics } from '@/platform/execution/diagnostics/graphDiagnostics'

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
