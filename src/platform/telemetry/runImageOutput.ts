import { toRaw } from 'vue'
import type { ResultItem } from '@comfyorg/api-client/executionTypes'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import type {
  RunImageOutputMetadata,
  RunImageOutputOutcome
} from '@comfyorg/telemetry/types'

const DEADLINE_MS = 120_000
const MAX_EARLY_OUTCOMES = 32

type ObservedOutcome = Extract<
  RunImageOutputOutcome,
  'visible' | 'execution_failed' | 'cancelled'
>
type Observation = { at: number; outcome: ObservedOutcome }
type AttemptState =
  | { kind: 'queued' }
  | { kind: 'submitting'; at: number }
  | { kind: 'accepted'; promptId: string }
  | { kind: 'resolved' }

export interface RunImageOutputAttempt {
  beginSubmission(): void
  accept(promptId: string | undefined): void
  rejectSubmission(): void
}

export function canObserveVisibleRunImage(): boolean {
  return (
    typeof IntersectionObserver === 'function' &&
    Reflect.has(Element.prototype, 'checkVisibility')
  )
}

export function createRunImageOutputTracker() {
  const images = new WeakMap<ResultItem, string>()
  const accepted = new Map<string, (observation: Observation) => void>()
  const early = new Map<string, Observation>()
  let pendingSubmissions = 0

  function observe(promptId: string, outcome: ObservedOutcome): void {
    const observation = { at: performance.now(), outcome }
    const resolve = accepted.get(promptId)
    if (resolve) resolve(observation)
    else if (
      pendingSubmissions &&
      !early.has(promptId) &&
      early.size < MAX_EARLY_OUTCOMES
    ) {
      early.set(promptId, observation)
    }
  }

  function start(
    executionMode: RunImageOutputMetadata['execution_mode'],
    emit: (event: RunImageOutputMetadata) => void
  ): RunImageOutputAttempt {
    const startedAt = performance.now()
    const cohort = {
      started_at_unix_ms: performance.timeOrigin + startedAt,
      execution_mode: executionMode,
      surface: 'vue_graph',
      output_kind: 'persisted_image'
    } as const
    let state: AttemptState = { kind: 'queued' }
    const timer = window.setTimeout(() => resolve('timed_out'), DEADLINE_MS)
    emit({ ...cohort, phase: 'started', duration_ms: 1 })

    function releaseSubmission() {
      pendingSubmissions--
      if (!pendingSubmissions) early.clear()
    }

    function resolve(
      outcome: RunImageOutputOutcome,
      at = performance.now()
    ): void {
      if (state.kind === 'resolved') return
      if (state.kind === 'submitting') releaseSubmission()
      if (state.kind === 'accepted') accepted.delete(state.promptId)
      state = { kind: 'resolved' }
      window.clearTimeout(timer)
      const elapsed = at - startedAt
      const timedOut = outcome === 'timed_out' || elapsed >= DEADLINE_MS
      emit({
        ...cohort,
        phase: 'resolved',
        outcome: timedOut ? 'timed_out' : outcome,
        duration_ms: timedOut ? DEADLINE_MS : Math.max(1, elapsed)
      })
    }

    return {
      beginSubmission() {
        if (state.kind !== 'queued') return
        pendingSubmissions++
        state = { kind: 'submitting', at: performance.now() }
      },
      accept(promptId) {
        if (state.kind !== 'submitting') return
        if (!promptId || accepted.has(promptId))
          return resolve('submission_failed')
        const submissionAt = state.at
        const observed = early.get(promptId)
        early.delete(promptId)
        releaseSubmission()
        state = { kind: 'accepted', promptId }
        accepted.set(promptId, ({ at, outcome }) => resolve(outcome, at))
        if (observed && observed.at >= submissionAt)
          resolve(observed.outcome, observed.at)
      },
      rejectSubmission() {
        if (state.kind !== 'accepted') resolve('submission_failed')
      }
    }
  }

  function recordOutput(promptId: string, outputImages?: ResultItem[]): void {
    if (!accepted.has(promptId) && !pendingSubmissions) return
    for (const image of outputImages ?? []) {
      if (image.type === 'output' && image.filename)
        images.set(toRaw(image), promptId)
    }
  }

  function projectImage(
    outputImages: readonly (ResultItem | null)[] | undefined,
    parsed: AugmentedResultItem,
    projected: AugmentedResultItem
  ): void {
    if (!accepted.size && !pendingSubmissions) return
    if (
      parsed.mediaType !== 'images' ||
      parsed.type !== 'output' ||
      projected.type !== 'output'
    )
      return
    const sources = outputImages?.filter(
      (source) =>
        source?.type === 'output' &&
        source.filename === parsed.filename &&
        (source.subfolder ?? '') === parsed.subfolder
    )
    if (sources?.length !== 1 || !sources[0]) return
    const promptId = images.get(toRaw(sources[0]))
    if (promptId) images.set(projected, promptId)
  }

  function hasTrackedImage(image: ResultItem): boolean {
    const promptId = images.get(toRaw(image))
    return (
      promptId !== undefined &&
      (accepted.has(promptId) || pendingSubmissions > 0)
    )
  }

  function observeVisibleImage(image: ResultItem): void {
    const promptId = images.get(toRaw(image))
    if (promptId) observe(promptId, 'visible')
  }

  function observeFailure(
    promptId: string,
    outcome: Exclude<ObservedOutcome, 'visible'>
  ): void {
    observe(promptId, outcome)
  }

  return {
    start,
    recordOutput,
    projectImage,
    hasTrackedImage,
    observeVisibleImage,
    observeFailure
  }
}

export const runImageOutput = createRunImageOutputTracker()
