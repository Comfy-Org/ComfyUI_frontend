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

export function isDraftIndexV2(value: unknown): value is DraftIndexV2 {
  if (typeof value !== 'object' || value === null) return false
  const obj = value as Record<string, unknown>
  return (
    obj.v === 2 &&
    typeof obj.updatedAt === 'number' &&
    Array.isArray(obj.order) &&
    typeof obj.entries === 'object' &&
    obj.entries !== null
  )
}

export interface DraftPayloadV2 {
  data: string
  updatedAt: number
  lineage?: DraftLineage
  protectedFromEviction?: true
  persistenceEpoch?: string | null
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
