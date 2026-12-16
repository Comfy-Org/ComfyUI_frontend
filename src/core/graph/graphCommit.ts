import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { reportError } from '@comfyorg/telemetry/reportError'

import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'

/** What made a commit of a workflow's saved state. */
export type GraphCommitSource = 'local' | 'load' | 'undo' | 'redo' | 'remote'

/** One change of a workflow's saved state, with the state of its last commit and the state now. */
export interface GraphCommit {
  readonly workflow: ComfyWorkflow
  readonly previous: ComfyWorkflowJSON
  readonly next: ComfyWorkflowJSON
  readonly source: GraphCommitSource
  readonly version: number
}

type GraphCommitListener = (commit: GraphCommit) => void

const listeners = new Set<GraphCommitListener>()

export function onGraphCommit(listener: GraphCommitListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function emitGraphCommit(commit: GraphCommit): void {
  const atStart = [...listeners]
  for (const listener of atStart) {
    if (!listeners.has(listener)) continue
    try {
      listener(commit)
    } catch (error) {
      reportError(error, {
        surface: 'graph',
        errorType: 'error_notifying_graph_commit_listener'
      })
    }
  }
}
