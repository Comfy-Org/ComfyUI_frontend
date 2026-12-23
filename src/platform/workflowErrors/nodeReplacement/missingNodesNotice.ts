import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'

import type {
  MissingNodeType,
  WorkflowOpening,
} from '@/platform/workflowErrors/nodeReplacement/types'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'

type MissingNodesNotice = (
  rootGraphId: RootGraphId,
  nodeTypes: readonly MissingNodeType[],
  opening: WorkflowOpening,
) => void

const showErrorOverlay: MissingNodesNotice = (rootGraphId) =>
  useErrorOverlayStore().showErrorOverlay(rootGraphId)

let notice: MissingNodesNotice = showErrorOverlay

export function showMissingNodesNotice(
  rootGraphId: RootGraphId,
  nodeTypes: readonly MissingNodeType[],
  opening: WorkflowOpening = 'brought_in',
): void {
  notice(rootGraphId, nodeTypes, opening)
}

export function setMissingNodesNotice(next: MissingNodesNotice): () => void {
  notice = next
  return () => {
    if (notice === next) notice = showErrorOverlay
  }
}
