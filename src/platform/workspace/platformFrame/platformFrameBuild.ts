import type { zWorkspaceDeployment } from '@comfyorg/ingest-types/zod'
import {
  safeLocalStorage,
  safeSessionStorage,
} from '@comfyorg/shared-frontend-utils/safeStorage'
import { z } from 'zod'

import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'
import type { FrameMessage } from '@/platform/workspace/platformFrame/platformFrameMessages'

type BuildStarted = Extract<FrameMessage, { type: 'build-started' }>

export type BuildStage = 'building' | 'deploying' | 'finishing' | 'failed'

export interface BuildOwner {
  accountId: string | null
  workspaceId: string | null
}

export interface FollowedBuild extends BuildOwner {
  kind: 'new' | 'update'
  buildId: string
  deploymentId: string
  deploymentName: string
  buildName?: string
  models?: string[]
  releaseId: string
  version: number
  previousReleaseId: string | null
  previousVersion: number | null
  stage: BuildStage
  progress: { step: number; of: number } | null
  startedAt: number
  adopted?: true
}

type ListedDeployment = z.infer<typeof zWorkspaceDeployment>

type RunningRelease = Pick<ListedDeployment, 'release_id' | 'release_version'>

const LISTED_BUILD_STAGES: Partial<
  Record<ListedDeployment['status'], BuildStage>
> = {
  queued: 'building',
  provisioning: 'deploying',
  starting: 'deploying',
}

export const KEPT_BUILD_KEY = 'Comfy.Deployment.FollowedBuild'

export const KEPT_BUILD_MAX_AGE_MS = 2 * 60 * 60 * 1000

const KEPT_PARKED_KEY = 'Comfy.Deployment.ParkedBuilds'

const KEPT_TOLD_KEY = 'Comfy.Deployment.ToldReleases'

const KEPT_STARTED_KEY = 'Comfy.Deployment.StartedHere'

const KEPT_IDS_LIMIT = 50

const BROWSER_BUILDS_KEY = 'Comfy.Deployment.BrowserBuilds'

const BROWSER_BUILDS_LIMIT = 10

export function startFollowing(
  message: BuildStarted,
  running: RunningRelease | undefined,
  owner: BuildOwner,
): FollowedBuild {
  return {
    ...owner,
    kind: message.kind,
    buildId: message.buildId,
    deploymentId: message.deploymentId,
    deploymentName: message.deploymentName,
    ...(message.buildName ? { buildName: message.buildName } : {}),
    ...(message.models?.length ? { models: message.models } : {}),
    releaseId: message.releaseId,
    version: message.version,
    previousReleaseId: running?.release_id ?? null,
    previousVersion: running?.release_version ?? null,
    stage: 'building',
    progress: null,
    startedAt: Date.now(),
  }
}

/** A repeated start for the release already followed keeps when it started and whether it was adopted. */
export function keepStartOf(
  current: FollowedBuild | null,
  started: FollowedBuild,
): FollowedBuild {
  if (current?.releaseId !== started.releaseId) return started
  return {
    ...started,
    startedAt: current.startedAt,
    ...(current.adopted ? { adopted: true } : {}),
  }
}

export function listedBuildStage(
  deployment: ListedDeployment,
): BuildStage | null {
  return pendingServerFact(
    'BE-28271',
    LISTED_BUILD_STAGES[deployment.status] ?? null,
  )
}

export function listedCreatedAt(deployment: ListedDeployment): number {
  const createdAt = Date.parse(deployment.created_at)
  return Number.isFinite(createdAt) ? createdAt : Number.NEGATIVE_INFINITY
}

export function followingListed(
  deployment: ListedDeployment,
  owner: BuildOwner,
  now = Date.now(),
): FollowedBuild | null {
  const { build_id: buildId, release_version: version } = deployment
  if (!buildId || !version || !isListedNewBuild(deployment, now)) return null
  return {
    ...owner,
    kind: 'new',
    buildId,
    deploymentId: deployment.deployment_id,
    deploymentName:
      deployment.deployment_name ||
      deployment.build_name ||
      deployment.deployment_id.slice(0, 12),
    ...(deployment.build_name ? { buildName: deployment.build_name } : {}),
    releaseId: deployment.release_id,
    version,
    previousReleaseId: null,
    previousVersion: null,
    stage: 'building',
    progress: null,
    startedAt: now,
    adopted: true,
  }
}

function isListedNewBuild(deployment: ListedDeployment, now: number): boolean {
  return pendingServerFact(
    'BE-28271',
    deployment.status === 'queued' &&
      !isStale({ startedAt: listedCreatedAt(deployment) }, now),
  )
}

export function isListedInFlight(deployment: ListedDeployment): boolean {
  return listedBuildStage(deployment) !== null
}

/** The listing runs a newer release than the update, so another update replaced it. */
export function isSupersededUpdate(
  update: FollowedBuild,
  listed: ListedDeployment,
): boolean {
  return (
    listed.release_id !== update.releaseId &&
    listed.release_version !== undefined &&
    listed.release_version > update.version
  )
}

export function listedReleaseKey(deployment: ListedDeployment): string {
  return `${deployment.deployment_id}:${deployment.release_id}`
}

export function buildingName(build: FollowedBuild): string {
  return build.buildName || build.deploymentName
}

export function isAbout(build: FollowedBuild, message: FrameMessage): boolean {
  return 'releaseId' in message && message.releaseId === build.releaseId
}

export function isOwnedBy(build: BuildOwner, owner: BuildOwner): boolean {
  return (
    build.accountId !== null &&
    build.accountId === owner.accountId &&
    build.workspaceId === owner.workspaceId
  )
}

export function isInFlight(build: FollowedBuild | null): boolean {
  return build?.stage === 'building' || build?.stage === 'deploying'
}

export interface BuildRowProgress {
  percent: number
  minutesLeft: number | null
  deploying: boolean
}

const MS_PER_MINUTE = 60_000

interface StepCount {
  finished: number
  of: number
}

function stepCount(build: FollowedBuild): StepCount | null {
  const progress = build.progress
  if (!progress || !(progress.of >= 1)) return null
  const of = Math.floor(progress.of)
  const finished = Math.min(Math.max(Math.floor(progress.step) - 1, 0), of)
  return { finished, of }
}

const TYPICAL_BUILD_MS = 12 * MS_PER_MINUTE

function minutesLeft(build: FollowedBuild, now: number): number | null {
  if (build.stage !== 'building' || build.adopted) return null
  const left = TYPICAL_BUILD_MS - Math.max(0, now - build.startedAt)
  if (left <= 0) return null
  return Math.max(1, Math.round(left / MS_PER_MINUTE))
}

export function buildRowProgress(
  build: FollowedBuild,
  now: number,
): BuildRowProgress {
  if (build.stage !== 'building')
    return { percent: 100, minutesLeft: null, deploying: true }
  const steps = stepCount(build)
  const percent = steps ? Math.round((steps.finished / steps.of) * 100) : 0
  return { percent, minutesLeft: minutesLeft(build, now), deploying: false }
}

export function holdsFrame(build: FollowedBuild | null): boolean {
  return isInFlight(build) || build?.stage === 'finishing'
}

export function isReadyNewsFor(
  build: FollowedBuild,
  message: FrameMessage,
): boolean {
  return (
    message.type !== 'deployment-ready' ||
    build.kind === 'new' ||
    message.deploymentId === build.deploymentId
  )
}

function isFailure(message: FrameMessage): boolean {
  return message.type === 'build-failed' || message.type === 'deploy-failed'
}

function withDeploymentId(
  build: FollowedBuild,
  deploymentId: string,
): FollowedBuild {
  return deploymentId ? { ...build, deploymentId } : build
}

export function advanceBuild(
  build: FollowedBuild,
  message: FrameMessage,
): FollowedBuild {
  if (!isAbout(build, message)) return build
  if (build.stage === 'finishing' && !isFailure(message)) return build
  switch (message.type) {
    case 'build-progress':
      return {
        ...build,
        progress: { step: message.step, of: message.of },
      }
    case 'deploy-sent':
      return {
        ...withDeploymentId(build, message.deploymentId),
        stage: 'deploying',
      }
    case 'deployment-ready':
      return withDeploymentId(build, message.deploymentId)
    case 'build-failed':
    case 'deploy-failed':
      return { ...build, stage: 'failed' }
    default:
      return build
  }
}

const zKeptBuild = z.object({
  kind: z.enum(['new', 'update']),
  buildId: z.string(),
  accountId: z.string().nullable(),
  workspaceId: z.string().nullable(),
  deploymentId: z.string(),
  deploymentName: z.string(),
  buildName: z.string().optional(),
  models: z.array(z.string()).optional(),
  releaseId: z.string(),
  version: z.number(),
  previousReleaseId: z.string().nullable(),
  previousVersion: z.number().nullable(),
  stage: z.enum(['building', 'deploying']),
  progress: z.null(),
  startedAt: z.number(),
  adopted: z.literal(true).optional(),
})

export function keepBuild(build: FollowedBuild): void {
  try {
    safeSessionStorage.setItem(
      KEPT_BUILD_KEY,
      JSON.stringify({ ...build, progress: null }),
    )
  } catch {
    return
  }
}

export function forgetBuild(): void {
  safeSessionStorage.removeItem(KEPT_BUILD_KEY)
}

export function readKeptBuild(): FollowedBuild | null {
  const outcome = safeSessionStorage.read(KEPT_BUILD_KEY)
  if (!outcome.ok) return null
  let kept: unknown
  try {
    const raw = outcome.value
    kept = raw === null ? null : JSON.parse(raw)
  } catch {
    return null
  }
  const parsed = zKeptBuild.safeParse(kept)
  if (!parsed.success || isStale(parsed.data)) {
    forgetBuild()
    return null
  }
  return parsed.data
}

function readStored(storage: typeof safeSessionStorage, key: string): unknown {
  const outcome = storage.read(key)
  if (!outcome.ok || outcome.value === null) return null
  try {
    return JSON.parse(outcome.value)
  } catch {
    return null
  }
}

function readFreshBuilds(
  storage: typeof safeSessionStorage,
  key: string,
): FollowedBuild[] {
  const kept = readStored(storage, key)
  if (!Array.isArray(kept)) return []
  return kept.flatMap((entry: unknown) => {
    const parsed = zKeptBuild.safeParse(entry)
    return parsed.success && !isStale(parsed.data) ? [parsed.data] : []
  })
}

export function readBrowserBuilds(): FollowedBuild[] {
  const kept = readStored(safeLocalStorage, BROWSER_BUILDS_KEY)
  const fresh = readFreshBuilds(safeLocalStorage, BROWSER_BUILDS_KEY)
  if (Array.isArray(kept) && kept.length !== fresh.length)
    keepBrowserBuilds(fresh)
  return fresh
}

function keepBrowserBuilds(builds: FollowedBuild[]): void {
  if (builds.length === 0) {
    safeLocalStorage.removeItem(BROWSER_BUILDS_KEY)
    return
  }
  safeLocalStorage.setItem(
    BROWSER_BUILDS_KEY,
    JSON.stringify(
      builds
        .slice(-BROWSER_BUILDS_LIMIT)
        .map((build) => ({ ...build, progress: null })),
    ),
  )
}

export function keepForBrowser(build: FollowedBuild): void {
  const kept = readBrowserBuilds()
  const deploymentId =
    build.deploymentId ||
    kept.find((entry) => entry.releaseId === build.releaseId)?.deploymentId ||
    ''
  keepBrowserBuilds([
    ...kept.filter((entry) => entry.releaseId !== build.releaseId),
    { ...build, deploymentId },
  ])
}

export function keepResolvedForBrowser(build: FollowedBuild): void {
  const kept = readBrowserBuilds()
  const index = kept.findIndex(
    (entry) => entry.releaseId === build.releaseId && !entry.deploymentId,
  )
  if (index === -1 || !build.deploymentId) return
  kept[index] = { ...kept[index], deploymentId: build.deploymentId }
  keepBrowserBuilds(kept)
}

export function forgetForBrowser(releaseId: string): void {
  const kept = readBrowserBuilds()
  const left = kept.filter((build) => build.releaseId !== releaseId)
  if (left.length !== kept.length) keepBrowserBuilds(left)
}

export function isStale(
  build: Pick<FollowedBuild, 'startedAt'>,
  now = Date.now(),
): boolean {
  return now - build.startedAt > KEPT_BUILD_MAX_AGE_MS
}

export function keepParked(builds: FollowedBuild[]): void {
  if (builds.length === 0) {
    safeSessionStorage.removeItem(KEPT_PARKED_KEY)
    return
  }
  try {
    safeSessionStorage.setItem(
      KEPT_PARKED_KEY,
      JSON.stringify(builds.map((build) => ({ ...build, progress: null }))),
    )
  } catch {
    return
  }
}

export function readParked(): FollowedBuild[] {
  return readFreshBuilds(safeSessionStorage, KEPT_PARKED_KEY)
}

function keepIds(key: string, ids: Iterable<string>): void {
  try {
    safeSessionStorage.setItem(
      key,
      JSON.stringify([...ids].slice(-KEPT_IDS_LIMIT)),
    )
  } catch {
    return
  }
}

function readIds(key: string): string[] {
  const parsed = z
    .array(z.string())
    .safeParse(readStored(safeSessionStorage, key))
  return parsed.success ? parsed.data : []
}

export function keepTold(releaseIds: Iterable<string>): void {
  keepIds(KEPT_TOLD_KEY, releaseIds)
}

export function readTold(): string[] {
  return readIds(KEPT_TOLD_KEY)
}

export function keepStartedHere(deploymentIds: Iterable<string>): void {
  keepIds(KEPT_STARTED_KEY, deploymentIds)
}

export function readStartedHere(): string[] {
  return readIds(KEPT_STARTED_KEY)
}
