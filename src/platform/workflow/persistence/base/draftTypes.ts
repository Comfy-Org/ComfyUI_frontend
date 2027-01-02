/**
 * Metadata for a single draft entry stored in the index.
 * The actual workflow data is stored separately in a Draft payload key.
 */
export interface DraftEntryMeta {
  /** Identifies one allocation across graph edits and metadata-only moves. */
  generation?: string
  /** Content timestamp retained across metadata-only moves. */
  payloadUpdatedAt?: number
  /** Workflow path (e.g., "workflows/Untitled.json") */
  path: string
  /** Display name of the workflow */
  name: string
  /** Whether this is an unsaved temporary workflow */
  isTemporary: boolean
  /** Cached sticky recovery protection; the payload remains authoritative. */
  protectedFromEviction?: boolean
  /** Legacy modification metadata; new writes store it with the payload. */
  isModified?: boolean
  /**
   * Last metadata update timestamp.
   * Use DraftPayloadV2.updatedAt for content freshness checks.
   */
  updatedAt: number
}

/**
 * Draft index stored in localStorage.
 * Contains LRU order and metadata for all drafts in a workspace.
 *
 * Key: `Comfy.Workflow.DraftIndex.v2:${workspaceId}`
 */
export interface DraftIndexV2 {
  /** Schema version */
  v: 2
  /** Last index update timestamp, including LRU-only touches. */
  updatedAt: number
  /** LRU order: oldest → newest (draftKey array) */
  order: string[]
  /** Metadata keyed by draftKey (hash of path) */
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

/**
 * Individual draft payload stored in localStorage.
 *
 * Key: `Comfy.Workflow.Draft.v2:${workspaceId}:${draftKey}`
 */
export interface DraftPayloadV2 {
  baseFingerprint?: string
  generation?: string
  /** Serialized workflow JSON */
  data: string
  /** Last workflow content write timestamp. */
  updatedAt: number
  lineage?: DraftLineage
  protectedFromEviction?: true
  persistenceEpoch?: string | null
  /** Whether this exact graph content differs from the backing file. */
  isModified?: boolean
}

export interface DraftLineage {
  workflowId: string
  lineageSeq: number
}

/**
 * Pointer stored in sessionStorage to track active workflow per tab.
 * Includes workspaceId for validation on read.
 *
 * Key: `Comfy.Workflow.ActivePath:${clientId}`
 */
export interface ActivePathPointer {
  /** Workspace ID for validation */
  workspaceId: string
  /** Path to the active workflow */
  path: string
}

/**
 * Pointer stored in sessionStorage to track open workflow tabs.
 * Includes workspaceId for validation on read.
 *
 * Key: `Comfy.Workflow.OpenPaths:${clientId}`
 */
export interface OpenPathsPointer {
  /** Workspace ID for validation */
  workspaceId: string
  /** Ordered list of open workflow paths */
  paths: string[]
  /** Index of the active workflow in paths array */
  activeIndex: number
  /** Original draft key per remembered path when persisted across project switches */
  draftKeys?: Record<string, string>
}

/** Default limit for explicitly bounded cache operations. */
export const MAX_DRAFTS = 32

export const PERSIST_DEBOUNCE_MS = 512

/** What startup did with the workflow, for callers deciding what to show next. */
export type StartupOutcome =
  /** A previously open workflow was loaded. */
  | 'restored'
  /** Nothing to restore; a blank workflow was loaded. */
  | 'fresh'
  /** Blank, but a `?share=`/`?template=` load is still inbound. */
  | 'url-intent'
