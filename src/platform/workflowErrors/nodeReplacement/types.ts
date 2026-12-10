interface InputMapOldId {
  new_id: string
  old_id: string
}

interface InputMapSetValue {
  new_id: string
  set_value: unknown
}

type InputMap = InputMapOldId | InputMapSetValue

interface OutputMap {
  new_idx: number
  old_idx: number
}

/** Kinds that only swap two installed nodes: the fetch asks for them and the missing and deprecated lookups skip them. */
export const PACK_SWAP_KINDS = ['compatibility', 'restore'] as const

export type PackSwapKind = (typeof PACK_SWAP_KINDS)[number]

export interface NodeReplacement {
  new_node_id: string
  old_node_id: string
  old_widget_ids: string[] | null
  input_mapping: InputMap[] | null
  output_mapping: OutputMap[] | null
  old_pack?: string | null
  kind?: 'unknown' | 'deprecated' | 'equivalent' | PackSwapKind
  editorOnly?: true
}

export type NodeReplacementResponse = Record<string, NodeReplacement[]>

export type MissingNodeType =
  | string
  // Primarily used by group nodes.
  | {
      type: string
      nodeId?: string | number
      cnrId?: string
      hint?: string
      action?: {
        text: string
        callback: () => void
      }
      isReplaceable?: boolean
      replacement?: NodeReplacement
      editorReplacementCandidate?: NodeReplacement
    }

/** How the workflow with missing nodes came to be open: brought in by a drop, import or paste, or reopened as Comfy starts or a tab opens. */
export type WorkflowOpening = 'brought_in' | 'reopened'
