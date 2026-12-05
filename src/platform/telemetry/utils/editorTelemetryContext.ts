import type { ExecutionContext } from '@comfyorg/telemetry/types'

export interface EditorTelemetryContext {
  executionContext(): ExecutionContext
  isActiveWorkflowModified(): boolean
}

let context: EditorTelemetryContext | undefined

/** Supplies the graph editor's workflow state to telemetry providers. */
export function provideEditorTelemetryContext(
  editorContext: EditorTelemetryContext | undefined
): void {
  context = editorContext
}

/** The graph editor's workflow state, or undefined before the editor runtime is installed. */
export function readEditorTelemetryContext():
  | EditorTelemetryContext
  | undefined {
  return context
}
