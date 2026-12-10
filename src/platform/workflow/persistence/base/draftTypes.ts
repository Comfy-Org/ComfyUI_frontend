export interface DraftEntryMeta {
  path: string
  name: string
  isTemporary: boolean
  updatedAt: number
}

export interface DraftIndexV2 {
  v: 2
  updatedAt: number
  order: string[]
  entries: Record<string, DraftEntryMeta>
}

export interface DraftPayloadV2 {
  data: string
  updatedAt: number
  lineage?: DraftLineage
  protectedFromEviction?: true
}

export interface DraftLineage {
  workflowId: string
  lineageSeq: number
}

export interface ActivePathPointer {
  workspaceId: string
  path: string
}

export interface OpenPathsPointer {
  workspaceId: string
  paths: string[]
  activeIndex: number
  draftKeys?: Record<string, string>
}

export const MAX_DRAFTS = 32

export const PERSIST_DEBOUNCE_MS = 512

export type StartupOutcome = 'restored' | 'fresh' | 'url-intent'
