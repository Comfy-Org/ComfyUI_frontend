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

/** Tells the user that a workflow just opened needs nodes this editor lacks: the error overlay, unless a surface set its own notice. */
export function showMissingNodesNotice(
  rootGraphId: RootGraphId,
  nodeTypes: readonly MissingNodeType[],
  opening: WorkflowOpening = 'brought_in',
): void {
  notice(rootGraphId, nodeTypes, opening)
}

/** Replaces the notice `showMissingNodesNotice` gives; the returned function puts the error overlay back. */
export function setMissingNodesNotice(next: MissingNodesNotice): () => void {
  notice = next
  return () => {
    if (notice === next) notice = showErrorOverlay
  }
}
