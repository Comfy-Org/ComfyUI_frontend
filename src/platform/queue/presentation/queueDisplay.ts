import type { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import { isImageResult } from '@comfyorg/api-client/results/resultItem'
import { zJobDeployment } from '@comfyorg/ingest-types/zod'
import { z } from 'zod'

import type { WaitReason } from '@/platform/queue/components/capacity/runCapacity'
import { waitReasonKey } from '@/platform/queue/components/capacity/runCapacity'
import type { JobModelDownload } from '@/platform/queue/stores/jobModelDownloadStore'
import { formatDuration, formatSize } from '@/utils/formatUtil'
import { clampPercentInt, formatPercent0 } from '@/utils/numberUtil'
import { resultItemUrl } from '@/utils/resultItemUrl'
export type BuildJobDisplayCtx = {
  t: (k: string, v?: Record<string, unknown>) => string
  locale: string
  formatClockTimeFn: (ts: number, locale: string) => string
  isActive: boolean
  totalPercent?: number
  currentNodePercent?: number
  currentNodeName?: string
  showAddedHint?: boolean
  isCloud?: boolean
  waitReason?: WaitReason
  modelDownload?: Omit<JobModelDownload, 'progress'>
}
type JobDisplay = {
  iconName: string
  iconImageUrl?: string
  primary: string
  secondary: string
  showClear: boolean
}
export const iconForJobState = (state: JobState): string => {
  switch (state) {
    case 'pending':
      return 'icon-[lucide--loader-circle]'
    case 'initialization':
      return 'icon-[lucide--server-crash]'
    case 'running':
      return 'icon-[lucide--zap]'
    case 'held':
      return 'icon-[lucide--circle-pause]'
    case 'completed':
      return 'icon-[lucide--check-check]'
    case 'failed':
      return 'icon-[lucide--alert-circle]'
    case 'cancelled':
      return 'icon-[lucide--circle-slash]'
    default:
      return 'icon-[lucide--circle]'
  }
}
const buildTitle = (task: TaskItemImpl, t: (k: string) => string): string => {
  const prefix = t('g.job')
  const shortId = task.jobId.split('-')[0]
  const idx = task.job.priority
  if (typeof idx === 'number') return `${prefix} #${idx}`
  if (shortId) return `${prefix} ${shortId}`
  return prefix
}
const buildQueuedTime = (
  task: TaskItemImpl,
  locale: string,
  formatClockTimeFn: (ts: number, locale: string) => string,
): string => {
  const ts = task.createTime
  return formatClockTimeFn(ts, locale)
}

const zDeploymentNames = z.object({
  build_name: zJobDeployment.shape.build_name.nullable().catch(undefined),
  name: zJobDeployment.shape.name.nullable().catch(undefined),
})

const deploymentBuildName = (task: TaskItemImpl): string | undefined => {
  const deployment = zDeploymentNames.safeParse(task.job.deployment)
  if (!deployment.success) return undefined
  const { build_name, name } = deployment.data
  return build_name?.trim() || name?.trim() || undefined
}

type PlainTextTranslate = (
  key: string,
  named: Record<string, unknown>,
  options: { escapeParameter: boolean },
) => string

export const withDeploymentBuildName = (
  secondary: string,
  task: TaskItemImpl,
  t: PlainTextTranslate,
): string => {
  const build = deploymentBuildName(task)
  if (!build) return secondary
  if (!secondary) return build
  return t(
    'queue.onBuild',
    { detail: secondary, build },
    { escapeParameter: false },
  )
}

export const BUDGET_CAP_HOLD_REASONS: ReadonlySet<string> = new Set([
  'workspace_cap_exceeded',
  'user_cap_exceeded',
  'api_key_cap_exceeded',
])

const budgetHoldReasonText = (
  reason: string | undefined,
  t: (k: string) => string,
): string => {
  if (reason === 'budget_check_unavailable')
    return t('queue.heldBudgetCheckUnavailable')
  if (reason && BUDGET_CAP_HOLD_REASONS.has(reason))
    return t('queue.heldBudgetUsedUp')
  return ''
}

const buildRunningJobDisplay = (
  state: JobState,
  ctx: BuildJobDisplayCtx,
): JobDisplay => {
  if (ctx.isActive) {
    const total = formatPercent0(ctx.locale, clampPercentInt(ctx.totalPercent))
    const curr = formatPercent0(
      ctx.locale,
      clampPercentInt(ctx.currentNodePercent),
    )
    const primary = ctx.t('sideToolbar.queueProgressOverlay.total', {
      percent: total,
    })
    const right = ctx.currentNodeName
      ? `${ctx.currentNodeName} ${ctx.t(
          'sideToolbar.queueProgressOverlay.colonPercent',
          { percent: curr },
        )}`
      : ''
    return {
      iconName: iconForJobState(state),
      primary,
      secondary: right,
      showClear: true,
    }
  }
  return {
    iconName: iconForJobState(state),
    primary: ctx.t('g.running'),
    secondary: '',
    showClear: true,
  }
}

export const buildJobDisplay = (
  task: TaskItemImpl,
  state: JobState,
  ctx: BuildJobDisplayCtx,
): JobDisplay => {
  if (ctx.modelDownload) {
    const { name, index, count, bytesDownloaded, bytesTotal } =
      ctx.modelDownload
    return {
      iconName: 'icon-[lucide--download]',
      primary:
        count > 1
          ? ctx.t('queue.downloadingModelOf', { name, index, count })
          : ctx.t('queue.downloadingModel', { name }),
      secondary:
        bytesTotal === null
          ? formatSize(bytesDownloaded)
          : ctx.t('queue.downloadedOfTotal', {
              downloaded: formatSize(bytesDownloaded),
              total: formatSize(bytesTotal),
            }),
      showClear: true,
    }
  }
  if (state === 'pending') {
    if (ctx.showAddedHint) {
      return {
        iconName: 'icon-[lucide--check]',
        primary: ctx.t('queue.jobAddedToQueue'),
        secondary: buildQueuedTime(task, ctx.locale, ctx.formatClockTimeFn),
        showClear: true,
      }
    }
    if (ctx.waitReason) {
      return {
        iconName: 'icon-[lucide--hourglass]',
        primary: ctx.t(waitReasonKey(ctx.waitReason)),
        secondary: buildQueuedTime(task, ctx.locale, ctx.formatClockTimeFn),
        showClear: true,
      }
    }
    return {
      iconName: iconForJobState(state),
      primary: ctx.t('queue.inQueue'),
      secondary: buildQueuedTime(task, ctx.locale, ctx.formatClockTimeFn),
      showClear: true,
    }
  }
  if (state === 'initialization') {
    return {
      iconName: iconForJobState(state),
      primary: ctx.t('queue.initializingAlmostReady'),
      secondary: buildQueuedTime(task, ctx.locale, ctx.formatClockTimeFn),
      showClear: true,
    }
  }
  if (state === 'running') return buildRunningJobDisplay(state, ctx)
  if (state === 'held') {
    return {
      iconName: iconForJobState(state),
      primary: ctx.t('queue.onHold'),
      secondary: budgetHoldReasonText(task.job.budget_hold?.reason, ctx.t),
      showClear: false,
    }
  }
  if (state === 'completed') {
    const time = task.executionTimeInSeconds
    const preview = task.previewOutput
    const iconImageUrl =
      preview && isImageResult(preview) ? resultItemUrl(preview) : undefined
    const primary = ctx.isCloud
      ? ctx.t('queue.completedIn', {
          duration: formatDuration(task.executionTime ?? 0),
        })
      : preview?.filename && preview.filename.length
        ? preview.filename
        : buildTitle(task, ctx.t)
    return {
      iconName: iconForJobState(state),
      iconImageUrl,
      primary,
      secondary: time !== undefined ? `${time.toFixed(2)}s` : '',
      showClear: false,
    }
  }
  if (state === 'cancelled') {
    return {
      iconName: iconForJobState(state),
      primary: ctx.t('g.cancelled'),
      secondary: buildQueuedTime(task, ctx.locale, ctx.formatClockTimeFn),
      showClear: true,
    }
  }
  return {
    iconName: iconForJobState(state),
    primary: ctx.t('g.failed'),
    secondary: ctx.t('g.failed'),
    showClear: true,
  }
}
export type JobState =
  | 'pending'
  | 'initialization'
  | 'running'
  | 'held'
  | 'completed'
  | 'failed'
  | 'cancelled'
export const jobSortModes = ['mostRecent', 'totalGenerationTime'] as const
export type JobSortMode = (typeof jobSortModes)[number]
export type JobListItem = {
  id: string
  title: string
  meta: string
  /** The workflow name, for a run that has no result to show. */
  runName?: string
  /** Why a waiting run waits, or its place in the queue. */
  queuedSubtitle?: string
  isDownloadingModel?: boolean
  state: JobState
  iconName?: string
  iconImageUrl?: string
  showClear?: boolean
  canResume?: boolean
  taskRef?: TaskItemImpl
  progressTotalPercent?: number
  progressCurrentPercent?: number
  runningNodeName?: string
  isFocused?: boolean
  /** The canvas shows the progress of this run now. */
  isOnCanvas?: boolean
  canFocus?: boolean
  executionTimeMs?: number
  computeHours?: number
}
export type JobGroup = {
  key: string
  label: string
  items: JobListItem[]
}
export function isActiveJobState(state: JobState): boolean {
  return (
    state === 'pending' || state === 'initialization' || state === 'running'
  )
}
export const jobStateFromTask = (
  task: TaskItemImpl,
  { isInitializing = false }: { isInitializing?: boolean } = {},
): JobState => {
  const status = task.displayStatus
  switch (status) {
    case 'Running':
      return 'running'
    case 'Pending':
      return isInitializing ? 'initialization' : 'pending'
    case 'Held':
      return 'held'
    case 'Completed':
      return 'completed'
    case 'Failed':
      return 'failed'
    case 'Cancelled':
      return 'cancelled'
  }
  return 'failed'
}
