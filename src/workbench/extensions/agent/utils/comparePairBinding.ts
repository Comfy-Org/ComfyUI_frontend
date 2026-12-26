import type {
  CompareFileRef,
  ComparePair,
} from '@/workbench/extensions/agent/types/comparePair'
import type { ReplyAsset } from '@/workbench/extensions/agent/utils/replyAssets'

function fileKey(ref: CompareFileRef): string {
  return JSON.stringify([ref.filename, ref.subfolder, ref.type])
}

function pairKey(pair: ComparePair): string {
  return JSON.stringify([
    fileKey(pair.before),
    fileKey(pair.after),
    pair.align,
    pair.job_id,
    pair.job_started_at,
  ])
}

function matchesWorkspace(
  url: string,
  workspaceId: string | null,
  allowUnscoped: boolean,
): boolean {
  const workspaces = new URL(url, window.location.origin).searchParams.getAll(
    'workspace_id',
  )
  if (workspaces.length === 0) return allowUnscoped
  return workspaces.length === 1 && workspaces[0] === workspaceId
}

export function bindComparePair(
  asset: ReplyAsset,
  turnPairs: readonly ComparePair[],
  workspaceId: string | null = null,
  allowUnscoped = workspaceId === null,
): ComparePair | null {
  if (asset.kind !== 'image' || asset.type === undefined) return null
  if (!matchesWorkspace(asset.url, workspaceId, allowUnscoped)) return null
  const target = fileKey({
    filename: asset.filename,
    subfolder: asset.subfolder ?? '',
    type: asset.type,
  })
  const matches = new Map<string, ComparePair>()
  for (const pair of turnPairs) {
    if (fileKey(pair.after) === target) matches.set(pairKey(pair), pair)
  }
  if (matches.size !== 1) return null
  const [pair] = matches.values()
  return pair
}

export function classifyBeforeFreshness({
  lastModified,
  jobStartedAt,
}: {
  lastModified: string | null
  jobStartedAt: string
}): 'fresh' | 'stale' | 'unknown' {
  if (!lastModified) return 'unknown'
  const modified = Date.parse(lastModified)
  const started = Date.parse(jobStartedAt)
  if (Number.isNaN(modified) || Number.isNaN(started)) return 'unknown'
  return modified < Math.floor(started / 1000) * 1000 ? 'fresh' : 'stale'
}

export function compareFileViewQuery(ref: CompareFileRef): string {
  const params = new URLSearchParams({
    filename: ref.filename,
    subfolder: ref.subfolder,
    type: ref.type,
  })
  return `/view?${params.toString()}`
}
