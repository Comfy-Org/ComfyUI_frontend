import type { SerializedNodeId } from './nodeId'
import type { NodeLocatorId } from './nodeIdentification'
import type { WidgetId } from './widgetId'

export type AppMode =
  | 'graph'
  | 'app'
  | 'builder:inputs'
  | 'builder:outputs'
  | 'builder:arrange'

export type ViewMode = 'graph' | 'app'

type WorkflowModeSource = {
  activeMode: AppMode | null
  initialMode: AppMode | null | undefined
}

export function getWorkflowMode(
  workflow: WorkflowModeSource | null | undefined,
): AppMode {
  return workflow?.activeMode ?? workflow?.initialMode ?? 'graph'
}

export function isAppModeValue(mode: AppMode): boolean {
  return mode === 'app' || mode === 'builder:arrange'
}

export interface InputWidgetConfig {
  height?: number
  description?: string
}

type LinearInputId = WidgetId | NodeLocatorId | SerializedNodeId
type LinearOutputNodeId = SerializedNodeId
export type LinearInput = [LinearInputId, string, InputWidgetConfig?]

export interface LinearData {
  inputs: LinearInput[]
  outputs: LinearOutputNodeId[]
}
