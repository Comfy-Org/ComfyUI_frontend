import type { SelectedNode } from '@/workbench/extensions/agent/composables/agent/useCanvasSelection'

export type NodeAskInputMethod =
  | 'selection_toolbox'
  | 'selection_toolbox_suggestion'

export interface AgentNodeAsk {
  text: string
  nodes: SelectedNode[]
  workflowPath?: string
  workflowInstanceId?: string
  inputMethod: NodeAskInputMethod
}
