import { toOwningGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { LGraph, LGraphNode } from '@comfyorg/litegraph/litegraph'
import { SubgraphNode } from '@comfyorg/litegraph/litegraph'
import { getExecutionIdByNode } from '@comfyorg/litegraph/utils/graphTraversalUtil'
import { computed, toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import { useExecutionErrorStore } from '@/stores/executionErrorStore'

interface ErrorsTabSelection {
  hasSelection: MaybeRefOrGetter<boolean>
  selectedNodes: MaybeRefOrGetter<readonly LGraphNode[]>
  currentGraph: MaybeRefOrGetter<LGraph | null | undefined>
}

/**
 * Whether the errors tab has issues relevant to a selection (or to the whole
 * workflow when nothing is selected), and whether any of them block a run.
 */
export function useErrorsTabIndicator({
  hasSelection,
  selectedNodes,
  currentGraph,
}: ErrorsTabSelection) {
  const executionErrorStore = useExecutionErrorStore()

  const diagnostics = computed(() => {
    const root = toValue(currentGraph)?.rootGraph
    return root ? executionErrorStore.diagnosticsFor(root) : null
  })

  function someSelectedNode(predicate: (node: LGraphNode) => boolean) {
    return toValue(selectedNodes).some(predicate)
  }

  function selectedNodeIn(ids: Set<string>) {
    return someSelectedNode((node) => ids.has(String(node.id)))
  }

  const hasRelevantNonWarnings = computed(() => {
    const graph = toValue(currentGraph)
    const current = diagnostics.value
    if (!graph || !current) return false
    if (!toValue(hasSelection)) return current.hasNonWarningIssue
    const owningGraphId = toOwningGraphId(graph.id)
    return (
      selectedNodeIn(current.errorNodeIdsIn(owningGraphId)) ||
      (current.allErrorExecutionIds.length > 0 &&
        someSelectedNode(
          (node) =>
            node instanceof SubgraphNode &&
            current.isContainerWithInternalError(node),
        )) ||
      selectedNodeIn(current.missingResourceNodeIdsIn(owningGraphId))
    )
  })

  const hasRelevantWarnings = computed(() => {
    const current = diagnostics.value
    if (!current) return false
    return toValue(hasSelection)
      ? someSelectedNode(current.hasNodeWarning)
      : current.nodeWarnings !== null
  })

  const hasRelevantErrors = computed(
    () => hasRelevantNonWarnings.value || hasRelevantWarnings.value,
  )
  const hasOnlyWarnings = computed(
    () => hasRelevantWarnings.value && !hasRelevantNonWarnings.value,
  )

  const hasPendingErrorScanSelected = computed(() => {
    const rootGraph = toValue(currentGraph)?.rootGraph
    if (!rootGraph) return false
    return someSelectedNode((node) => {
      const executionId = getExecutionIdByNode(rootGraph, node)
      return (
        executionId !== null &&
        executionErrorStore.hasPendingAddedNodeErrorScan(rootGraph, executionId)
      )
    })
  })

  return {
    hasRelevantErrors,
    hasOnlyWarnings,
    hasPendingErrorScanSelected,
    hasBlockingError: computed(
      () => !!diagnostics.value?.errorClassification.hasBlockingError,
    ),
  }
}
