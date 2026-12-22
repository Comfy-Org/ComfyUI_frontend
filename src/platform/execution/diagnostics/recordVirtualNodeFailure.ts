import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { getErrorMessage } from '@comfyorg/shared-frontend-utils/errorUtil'

import type {
  ExecutableLGraphNode,
  LGraph,
} from '@/lib/litegraph/src/litegraph'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'

function readMessage(error: unknown): string {
  try {
    return getErrorMessage(error) ?? ''
  } catch {
    return ''
  }
}

/** Marks the virtual node whose `applyToGraph` threw while `graph`'s prompt was built, then asks the store to show the errors overlay. */
export function recordVirtualNodeFailure({
  graph,
  node: { id, type },
  error,
}: {
  graph: LGraph
  node: Pick<ExecutableLGraphNode, 'id' | 'type'>
  error: unknown
}): void {
  const message = readMessage(error)
  const rootGraphId = toRootGraphId(graph.rootGraph.id)
  const executionErrorStore = useExecutionErrorStore()
  executionErrorStore.mergeNodeErrors(rootGraphId, {
    [id]: {
      class_type: type,
      dependent_outputs: [],
      errors: [
        { type: 'exception_during_validation', message, details: message },
      ],
    },
  })
  executionErrorStore.showErrorOverlayIfViewed(rootGraphId)
}
