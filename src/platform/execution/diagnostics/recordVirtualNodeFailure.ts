import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { getErrorMessage } from '@comfyorg/shared-frontend-utils/errorUtil'

import type {
  ExecutableLGraphNode,
  LGraph,
} from '@/lib/litegraph/src/litegraph'
import { viewedRootGraph } from '@/platform/workflow/management/viewedRootGraph'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'

function readMessage(error: unknown): string {
  try {
    return getErrorMessage(error) ?? ''
  } catch {
    return ''
  }
}

/** Replaces the node errors of the root graph on screen with one for the virtual node whose `applyToGraph` threw; a build of any other graph records nothing. */
export function recordVirtualNodeFailure({
  graph,
  node: { id, type },
  error,
}: {
  graph: LGraph
  node: Pick<ExecutableLGraphNode, 'id' | 'type'>
  error: unknown
}): void {
  if (viewedRootGraph() !== graph) return
  const message = readMessage(error)
  useExecutionErrorStore().recordNodeErrors(toRootGraphId(graph.id), {
    [id]: {
      class_type: type,
      dependent_outputs: [],
      errors: [
        { type: 'exception_during_validation', message, details: message },
      ],
    },
  })
}
