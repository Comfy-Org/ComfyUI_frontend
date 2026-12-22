import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { getErrorMessage } from '@comfyorg/shared-frontend-utils/errorUtil'

import type {
  ExecutableLGraphNode,
  LGraph,
} from '@/lib/litegraph/src/litegraph'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'

/** Marks the virtual node whose `applyToGraph` threw while `graph`'s prompt was built. */
export function recordVirtualNodeFailure(
  graph: LGraph,
  { id, type }: Pick<ExecutableLGraphNode, 'id' | 'type'>,
  error: unknown,
): void {
  const message = getErrorMessage(error) ?? ''
  const rootGraphId = toRootGraphId(graph.rootGraph.id)
  const executionErrorStore = useExecutionErrorStore()
  executionErrorStore.recordNodeErrors(rootGraphId, {
    ...executionErrorStore.nodeErrorsFor(rootGraphId),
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
