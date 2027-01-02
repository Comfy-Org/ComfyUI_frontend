import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { reportError } from '@comfyorg/telemetry/reportError'

import type { LGraph } from '@/lib/litegraph/src/LGraph'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'

/** A workflow's own graph after an undo/redo restore, with its serialized state before and after. */
export interface GraphRestore {
  workflow: ComfyWorkflow
  graph: LGraph
  previous: ComfyWorkflowJSON
  next: ComfyWorkflowJSON
  /**
   * The undo or redo entry that was loaded, by identity. It is the same object
   * an earlier {@link GraphStateCapture} or restore published as its state.
   */
  entry?: ComfyWorkflowJSON
}

/**
 * A state the change tracker captured from the live graph. A capture that
 * found nothing changed announces the active state as both fields.
 */
export interface GraphStateCapture {
  workflow: ComfyWorkflow
  graph: LGraph
  state: ComfyWorkflowJSON
  /** The state it replaced; the one pushed for undo, if any was. */
  previous: ComfyWorkflowJSON
}

type GraphRestoreListener = (restore: GraphRestore) => void
type GraphStateCaptureListener = (capture: GraphStateCapture) => void

const listeners = new Set<GraphRestoreListener>()

export function onGraphRestored(listener: GraphRestoreListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function emitGraphRestored(restore: GraphRestore): void {
  for (const listener of listeners) {
    try {
      listener(restore)
    } catch (error) {
      reportError(error, {
        surface: 'graph',
        errorType: 'error_notifying_graph_restore_listener',
      })
    }
  }
}

const captureListeners = new Set<GraphStateCaptureListener>()

/**
 * Listens for each state the change tracker captures from the live graph. A
 * listener can keep live-only facts about that state, keyed by the state
 * object, for when an undo or redo loads it back as {@link GraphRestore.entry}.
 */
export function onGraphStateCaptured(
  listener: GraphStateCaptureListener,
): () => void {
  captureListeners.add(listener)
  return () => captureListeners.delete(listener)
}

export function emitGraphStateCaptured(capture: GraphStateCapture): void {
  for (const listener of captureListeners) {
    try {
      listener(capture)
    } catch (error) {
      reportError(error, {
        surface: 'graph',
        errorType: 'error_notifying_graph_capture_listener',
      })
    }
  }
}
