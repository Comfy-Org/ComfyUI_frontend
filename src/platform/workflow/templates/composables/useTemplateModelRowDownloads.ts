import type { ComfyDownloadProgress } from '@comfyorg/comfyui-desktop-bridge-types'
import { DownloadStatus } from '@comfyorg/comfyui-electron-types'
import { shallowReactive } from 'vue'

import {
  createTemplateModelDownloadState,
  getTemplateModelDownloadIdentity,
  reduceTemplateModelDownloadState,
} from '@/platform/workflow/templates/utils/templateModelDownloadState'
import type {
  TemplateModelDownloadEvent,
  TemplateModelDownloadHostEvent,
  TemplateModelDownloadState,
} from '@/platform/workflow/templates/utils/templateModelDownloadState'
import { dispatchModelDownload } from '@/platform/workflowErrors/missingModel/missingModelDownload'
import type {
  ModelDownloadDispatchOutcome,
  ModelWithUrl,
} from '@/platform/workflowErrors/missingModel/missingModelDownload'
import { useElectronDownloadStore } from '@/stores/electronDownloadStore'
import type { ElectronDownload } from '@/stores/electronDownloadStore'

type FolderPaths = Record<string, string[]>

type SubscribeDesktopProgress = (
  listener: (progress: ComfyDownloadProgress) => void,
) => () => void

type SubscribeLegacyProgress = (
  listener: (download: ElectronDownload) => void,
) => () => void

type TemplateModelRowDownloadDependencies = {
  folderPaths: FolderPaths
  dispatchDownload?: (
    model: ModelWithUrl,
    paths: FolderPaths,
    options: { revealLegacyDownload: false },
  ) => ModelDownloadDispatchOutcome
  subscribeDesktopProgress?: SubscribeDesktopProgress
  subscribeLegacyProgress?: SubscribeLegacyProgress
}

function modelMatchesProgress(
  model: ModelWithUrl,
  progress: { url: string; filename: string; directory?: string },
): boolean {
  return (
    model.url === progress.url &&
    model.name === progress.filename &&
    (progress.directory === undefined || model.directory === progress.directory)
  )
}

function activeAttempt(
  state: TemplateModelDownloadState | undefined,
): number | undefined {
  if (!state) return undefined
  if (!['queued', 'starting', 'downloading'].includes(state.status)) return
  return state.attempt
}

function subscribeToDesktopProgress(
  listener: (progress: ComfyDownloadProgress) => void,
): () => void {
  return window.__comfyDesktop2?.onDownloadProgress?.(listener) ?? (() => {})
}

function subscribeToLegacyProgress(
  listener: (download: ElectronDownload) => void,
): () => void {
  return useElectronDownloadStore().subscribeToDownloadProgress(listener)
}

function validByteCount(value: number | undefined): number | null {
  return value !== undefined && Number.isFinite(value) && value >= 0
    ? value
    : null
}

function validFraction(value: number | undefined): number | null {
  return value !== undefined &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1
    ? value
    : null
}

function downloadFraction(
  receivedBytes: number | null,
  totalBytes: number | null,
): number | null {
  if (receivedBytes === null || totalBytes === null) return null
  if (totalBytes <= 0 || receivedBytes > totalBytes) return null
  return receivedBytes / totalBytes
}

function desktopProgressEvent(
  progress: ComfyDownloadProgress,
  attempt: number,
): TemplateModelDownloadHostEvent {
  switch (progress.status) {
    case 'pending':
      return { type: 'started', attempt }
    case 'downloading':
    case 'paused': {
      const receivedBytes = validByteCount(progress.receivedBytes)
      const totalBytes = validByteCount(progress.totalBytes)
      return {
        type: 'progress',
        attempt,
        activity: progress.status === 'paused' ? 'paused' : 'active',
        receivedBytes,
        totalBytes,
        fraction:
          downloadFraction(receivedBytes, totalBytes) ??
          validFraction(progress.progress),
      }
    }
    case 'completed':
    case 'error':
    case 'cancelled':
      return { type: progress.status, attempt }
    default:
      return progress.status satisfies never
  }
}

function legacyProgressEvent(
  download: ElectronDownload,
  attempt: number,
): TemplateModelDownloadHostEvent | null {
  switch (download.status) {
    case DownloadStatus.PENDING:
      return { type: 'started', attempt }
    case DownloadStatus.IN_PROGRESS:
    case DownloadStatus.PAUSED:
      return {
        type: 'progress',
        attempt,
        activity:
          download.status === DownloadStatus.PAUSED ? 'paused' : 'active',
        receivedBytes: validByteCount(download.receivedBytes),
        totalBytes: validByteCount(download.totalBytes),
        fraction: validFraction(download.progress),
      }
    case DownloadStatus.COMPLETED:
      return { type: 'completed', attempt }
    case DownloadStatus.ERROR:
      return { type: 'error', attempt }
    case DownloadStatus.CANCELLED:
      return { type: 'cancelled', attempt }
    case undefined:
      return null
    default:
      return download.status satisfies never
  }
}

type TrackedRow = {
  model: ModelWithUrl
  state: TemplateModelDownloadState
  attemptReportingActivity?: number
  jobClaimingAttempt?: { attempt: number; jobId: string }
  jobsEndedByTerminalEvent?: ReadonlySet<string>
}

export function useTemplateModelRowDownloads({
  folderPaths,
  dispatchDownload = dispatchModelDownload,
  subscribeDesktopProgress = subscribeToDesktopProgress,
  subscribeLegacyProgress = subscribeToLegacyProgress,
}: TemplateModelRowDownloadDependencies) {
  let disposed = false
  const rows = shallowReactive(new Map<string, TrackedRow>())

  function initializeState(model: ModelWithUrl): TemplateModelDownloadState {
    const identity = getTemplateModelDownloadIdentity(model)
    const existing = rows.get(identity)
    if (existing && existing.model.url === model.url) return existing.state

    const state = createTemplateModelDownloadState()
    rows.set(identity, { model, state })
    return state
  }

  function stateFor(model: ModelWithUrl): Readonly<TemplateModelDownloadState> {
    const identity = getTemplateModelDownloadIdentity(model)
    const row = rows.get(identity)
    if (row?.model.url !== model.url) {
      return createTemplateModelDownloadState()
    }
    return row.state
  }

  function applyEvent(
    model: ModelWithUrl,
    event: TemplateModelDownloadEvent,
  ): void {
    const identity = getTemplateModelDownloadIdentity(model)
    const row = rows.get(identity)
    if (row?.model.url !== model.url) return

    let current = row.state
    if (
      current.status === 'queued' &&
      event.type !== 'started' &&
      event.type !== 'error' &&
      event.type !== 'cancelled'
    ) {
      current = reduceTemplateModelDownloadState(current, {
        type: 'started',
        attempt: current.attempt,
      })
    }
    rows.set(identity, {
      ...row,
      state: reduceTemplateModelDownloadState(current, event),
    })
  }

  function applyNativeEvent(
    model: ModelWithUrl,
    event: TemplateModelDownloadHostEvent,
    jobId?: string,
  ): void {
    const identity = getTemplateModelDownloadIdentity(model)
    if (jobId !== undefined && !acceptsJob(identity, event, jobId)) return
    if (event.type === 'started' || event.type === 'progress') {
      const row = rows.get(identity)
      if (row)
        rows.set(identity, { ...row, attemptReportingActivity: event.attempt })
    } else if (
      event.attempt > 1 &&
      rows.get(identity)?.attemptReportingActivity !== event.attempt
    ) {
      return
    }

    applyEvent(model, event)
  }

  function claimantOf(row: TrackedRow, attempt: number): string | undefined {
    return row.jobClaimingAttempt?.attempt === attempt
      ? row.jobClaimingAttempt.jobId
      : undefined
  }

  function acceptsTerminal(
    identity: string,
    row: TrackedRow,
    attempt: number,
    jobId: string,
  ): boolean {
    if (claimantOf(row, attempt) !== jobId) return false
    rows.set(identity, {
      ...row,
      jobsEndedByTerminalEvent: new Set([
        ...(row.jobsEndedByTerminalEvent ?? []),
        jobId,
      ]),
    })
    return true
  }

  function acceptsActivity(
    identity: string,
    row: TrackedRow,
    attempt: number,
    jobId: string,
  ): boolean {
    const claimant = claimantOf(row, attempt)
    if (claimant !== undefined) return claimant === jobId
    if (row.jobsEndedByTerminalEvent?.has(jobId)) return false

    rows.set(identity, { ...row, jobClaimingAttempt: { attempt, jobId } })
    return true
  }

  function acceptsJob(
    identity: string,
    event: TemplateModelDownloadHostEvent,
    jobId: string,
  ): boolean {
    const row = rows.get(identity)
    if (!row) return false
    return event.type === 'started' || event.type === 'progress'
      ? acceptsActivity(identity, row, event.attempt, jobId)
      : acceptsTerminal(identity, row, event.attempt, jobId)
  }

  function forMatchingModels(
    progress: { url: string; filename: string; directory?: string },
    apply: (model: ModelWithUrl, attempt: number) => void,
  ): void {
    const matches: { model: ModelWithUrl; attempt: number }[] = []
    for (const { model, state } of rows.values()) {
      if (!modelMatchesProgress(model, progress)) continue
      const attempt = activeAttempt(state)
      if (attempt === undefined) continue
      matches.push({ model, attempt })
    }

    if (progress.directory === undefined && matches.length !== 1) return
    for (const { model, attempt } of matches) apply(model, attempt)
  }

  const stopDesktopProgress = subscribeDesktopProgress((progress) => {
    forMatchingModels(progress, (model, attempt) => {
      applyNativeEvent(
        model,
        desktopProgressEvent(progress, attempt),
        progress.id,
      )
    })
  })
  let stopLegacyProgress: (() => void) | undefined

  function ensureLegacyProgress(): void {
    stopLegacyProgress ??= subscribeLegacyProgress((download) => {
      forMatchingModels(download, (model, attempt) => {
        const event = legacyProgressEvent(download, attempt)
        if (event) applyNativeEvent(model, event)
      })
    })
  }

  function fail(model: ModelWithUrl, attempt: number): void {
    applyEvent(model, { type: 'error', attempt })
  }

  function handleOutcome(
    model: ModelWithUrl,
    attempt: number,
    outcome: ModelDownloadDispatchOutcome,
  ): void {
    switch (outcome.status) {
      case 'host-requested':
        if (outcome.host === 'electron') ensureLegacyProgress()
        applyEvent(model, { type: 'started', attempt })
        void outcome.hostResult.then(
          (accepted) => {
            if (!accepted) fail(model, attempt)
          },
          () => fail(model, attempt),
        )
        return
      case 'browser-requested':
      case 'dispatch-failed':
        fail(model, attempt)
        return
      case 'not-dispatched':
        fail(model, attempt)
        return
      default:
        return outcome satisfies never
    }
  }

  function dispatch(model: ModelWithUrl, attempt: number): void {
    try {
      handleOutcome(
        model,
        attempt,
        dispatchDownload(model, folderPaths, { revealLegacyDownload: false }),
      )
    } catch {
      fail(model, attempt)
    }
  }

  function request(model: ModelWithUrl): void {
    if (disposed) return
    const identity = getTemplateModelDownloadIdentity(model)
    const current = initializeState(model)
    const queued = reduceTemplateModelDownloadState(current, {
      type: 'request',
    })
    if (queued === current) return

    const row = rows.get(identity)
    if (row) rows.set(identity, { ...row, state: queued })
    dispatch(model, queued.attempt)
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    stopDesktopProgress()
    stopLegacyProgress?.()
  }

  function canResume(_model: ModelWithUrl): boolean {
    return false
  }

  return { stateFor, request, canResume, dispose }
}
