import type {
  MissingNodeType,
  WorkflowOpening
} from '@/platform/workflowErrors/nodeReplacement/types'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'

type MissingNodesNotice = (
  nodeTypes: readonly MissingNodeType[],
  opening: WorkflowOpening
) => void

const showErrorOverlay: MissingNodesNotice = () =>
  useExecutionErrorStore().showErrorOverlay()

let notice: MissingNodesNotice = showErrorOverlay

export function showMissingNodesNotice(
  nodeTypes: readonly MissingNodeType[],
  opening: WorkflowOpening = 'brought_in'
): void {
  notice(nodeTypes, opening)
}

export function setMissingNodesNotice(next: MissingNodesNotice): () => void {
  notice = next
  return () => {
    if (notice === next) notice = showErrorOverlay
  }
}
