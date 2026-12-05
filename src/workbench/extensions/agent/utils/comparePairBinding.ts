import type {
  CompareFileRef,
  ComparePair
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
    pair.job_started_at
  ])
}

/**
 * The one pair from the same assistant turn whose output is this reply image,
 * or null. The asset must carry an explicit `type` from its `/view` URL, and
 * exactly one distinct pair must match its filename + subfolder + type: the
 * same pair repeated by two waits on one output counts once, while two
 * different pairs for the same file are ambiguous and bind nothing.
 */
export function bindComparePair(
  asset: ReplyAsset,
  turnPairs: readonly ComparePair[]
): ComparePair | null {
  if (asset.kind !== 'image' || asset.type === undefined) return null
  const target = fileKey({
    filename: asset.filename,
    subfolder: asset.subfolder ?? '',
    type: asset.type
  })
  const matches = new Map<string, ComparePair>()
  for (const pair of turnPairs) {
    if (fileKey(pair.after) === target) matches.set(pairKey(pair), pair)
  }
  if (matches.size !== 1) return null
  const [pair] = matches.values()
  return pair
}

/**
 * Local inputs are mutable paths, so a Before is trusted only when its file
 * was last modified strictly before the job started. `Last-Modified` has
 * whole-second precision, so the job start is truncated to match: a write in the same second as the job start is
 * ambiguous and fails closed, as does a missing or unparseable header. Cloud
 * inputs are content-addressed and skip the check.
 */
export function isBeforeFresh({
  isCloud,
  lastModified,
  jobStartedAt
}: {
  isCloud: boolean
  lastModified: string | null
  jobStartedAt: string
}): boolean {
  if (isCloud) return true
  if (!lastModified) return false
  const modified = Date.parse(lastModified)
  const started = Date.parse(jobStartedAt)
  if (Number.isNaN(modified) || Number.isNaN(started)) return false
  return modified < Math.floor(started / 1000) * 1000
}

/** The `/view` query for a file a pair names. */
export function compareFileViewQuery(ref: CompareFileRef): string {
  const params = new URLSearchParams({
    filename: ref.filename,
    subfolder: ref.subfolder,
    type: ref.type
  })
  return `/view?${params.toString()}`
}
