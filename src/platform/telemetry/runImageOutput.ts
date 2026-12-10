import { toRaw } from 'vue'
import type { ResultItem } from '@comfyorg/api-client/executionTypes'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import type {
  RunImageOutputMetadata,
  RunImageOutputOutcome
} from '@comfyorg/telemetry/types'

const DEADLINE_MS = 120_000
const MAX_EARLY_OUTCOMES = 32

type ExecutionFailure = 'execution_failed' | 'cancelled'
type ObservationEvent =
  | { outcome: 'image_visible'; nodeId: string }
  | { outcome: 'cache_recorded'; nodes: ReadonlySet<string> }
  | { outcome: ExecutionFailure | 'execution_completed' }
type Observation = ObservationEvent & { at: number }
type AcceptedAttempt = {
  saveImageNodeIds: readonly string[]
  settle: (observation: Observation) => void
}
type AttemptState =
  | { kind: 'queued' }
  | { kind: 'submittingWithoutImage' }
  | { kind: 'submitting'; at: number; saveImageNodeIds: readonly string[] }
  | { kind: 'submissionExpired'; saveImageNodeIds: readonly string[] }
  | {
      kind: 'accepted'
      promptId: string
      saveImageNodeIds: readonly string[]
    }
  | { kind: 'resolved' }

export interface RunImageOutputAttempt {
  beginSubmission(saveImageNodeIds: readonly string[]): void
  accept(promptId: string | undefined, nodeErrors?: unknown): void
  rejectSubmission(): void
}

export function canObserveVisibleRunImage(): boolean {
  return (
    typeof IntersectionObserver === 'function' &&
    Reflect.has(Element.prototype, 'checkVisibility')
  )
}

function isPersistedImage(image: unknown): image is object {
  return (
    typeof image === 'object' &&
    image !== null &&
    'type' in image &&
    image.type === 'output' &&
    'filename' in image &&
    typeof image.filename === 'string' &&
    image.filename.length > 0
  )
}

function skippedOutputIds(nodeErrors: unknown = {}) {
  if (
    !nodeErrors ||
    typeof nodeErrors !== 'object' ||
    Array.isArray(nodeErrors)
  )
    return
  const ids = new Set<string>()
  for (const [id, error] of Object.entries(nodeErrors)) {
    if (
      !error ||
      typeof error !== 'object' ||
      !('dependent_outputs' in error) ||
      !Array.isArray(error.dependent_outputs)
    )
      return
    ids.add(id)
    const outputs: readonly unknown[] = error.dependent_outputs
    for (const output of outputs) {
      if (typeof output !== 'string' && typeof output !== 'number') return
      ids.add(String(output))
    }
  }
  return ids
}

export function createRunImageOutputTracker() {
  const images = new WeakMap<object, { promptId: string; nodeId: string }>()
  const accepted = new Map<string, AcceptedAttempt>()
  const early = new Map<string, Observation[]>()
  const cachedNodes = new Map<string, ReadonlySet<string>>()
  const trackingListeners = new Set<(finishedPrompt?: string) => void>()
  let pendingSubmissions = 0

  function observe(promptId: string, event: ObservationEvent): void {
    const attempt = accepted.get(promptId)
    if (!attempt && !pendingSubmissions) return

    const observation = { ...event, at: performance.now() }
    if (attempt) return attempt.settle(observation)

    const observations = early.get(promptId)
    if (observations) {
      if (observation.outcome === 'cache_recorded') {
        if (!observations.some(({ outcome }) => outcome === 'cache_recorded'))
          observations.push(observation)
      } else if (observations.length < MAX_EARLY_OUTCOMES)
        observations.push(observation)
    } else if (early.size < MAX_EARLY_OUTCOMES) {
      early.set(promptId, [observation])
    }
  }

  function isTrackedOutputNode(promptId: string, nodeId: string): boolean {
    const attempt = accepted.get(promptId)
    return attempt
      ? attempt.saveImageNodeIds.includes(nodeId)
      : pendingSubmissions > 0
  }

  function notifyTrackingChanged(finishedPrompt?: string): void {
    for (const listener of trackingListeners) listener(finishedPrompt)
  }

  function start(
    executionMode: RunImageOutputMetadata['execution_mode'],
    emit: (event: RunImageOutputMetadata) => void,
    startedAt = performance.now()
  ): RunImageOutputAttempt {
    const cohort = {
      started_at_unix_ms: performance.timeOrigin + startedAt,
      execution_mode: executionMode,
      surface: 'vue_graph',
      output_kind: 'persisted_image'
    } as const
    let state: AttemptState = { kind: 'queued' }
    let executionCompleted = false
    let timer: number | undefined

    function emitStart() {
      emit({ ...cohort, phase: 'started', duration_ms: 1 })
    }

    function closeAttempt(finishedPrompt?: string) {
      state = { kind: 'resolved' }
      window.clearTimeout(timer)
      notifyTrackingChanged(finishedPrompt)
    }

    function releaseSubmission() {
      pendingSubmissions--
      if (pendingSubmissions) return
      early.clear()
    }

    function expireSubmission() {
      if (state.kind !== 'submitting') return
      state = {
        kind: 'submissionExpired',
        saveImageNodeIds: state.saveImageNodeIds
      }
      releaseSubmission()
      notifyTrackingChanged()
    }

    function resolve(
      outcome: RunImageOutputOutcome,
      at = performance.now()
    ): void {
      if (state.kind === 'resolved') return
      const finishedPrompt =
        state.kind === 'accepted' ? state.promptId : undefined
      if (state.kind === 'submitting') releaseSubmission()
      if (state.kind === 'accepted') {
        accepted.delete(state.promptId)
        cachedNodes.delete(state.promptId)
      }
      closeAttempt(finishedPrompt)
      if (!finishedPrompt) emitStart()
      const elapsed = at - startedAt
      const timedOut = outcome === 'timed_out' || elapsed >= DEADLINE_MS
      emit({
        ...cohort,
        phase: 'resolved',
        outcome: timedOut ? 'timed_out' : outcome,
        duration_ms: timedOut ? DEADLINE_MS : Math.max(1, elapsed)
      })
    }

    function settleObservation(observation: Observation): void {
      if (state.kind !== 'accepted') return
      const { at, outcome } = observation
      if (outcome === 'cache_recorded' && !cachedNodes.has(state.promptId))
        cachedNodes.set(state.promptId, observation.nodes)
      const cached = cachedNodes.get(state.promptId)

      if (outcome === 'image_visible') {
        const { nodeId } = observation
        if (state.saveImageNodeIds.includes(nodeId) && !cached?.has(nodeId))
          resolve(cached ? 'visible' : 'freshness_unknown', at)
        return
      }

      if (outcome === 'execution_completed') executionCompleted = true
      else if (outcome !== 'cache_recorded') return resolve(outcome, at)

      if (
        executionCompleted &&
        cached &&
        state.saveImageNodeIds.length > 0 &&
        state.saveImageNodeIds.every((nodeId) => cached.has(nodeId))
      )
        resolve('cache_only', at)
    }

    function registerAcceptance(
      promptId: string,
      saveImageNodeIds: readonly string[],
      observed: Observation[]
    ) {
      state = { kind: 'accepted', promptId, saveImageNodeIds }
      accepted.set(promptId, { saveImageNodeIds, settle: settleObservation })
      notifyTrackingChanged()
      emitStart()
      for (const observation of observed) settleObservation(observation)
      if (!accepted.has(promptId)) return
      const remaining = DEADLINE_MS - (performance.now() - startedAt)
      if (remaining <= 0) return resolve('timed_out')
      timer = window.setTimeout(() => resolve('timed_out'), remaining)
    }

    return {
      beginSubmission(saveImageNodeIds) {
        if (state.kind !== 'queued') return
        if (saveImageNodeIds.length === 0) {
          state = { kind: 'submittingWithoutImage' }
          return
        }
        const remaining = DEADLINE_MS - (performance.now() - startedAt)
        if (remaining <= 0) {
          state = { kind: 'submissionExpired', saveImageNodeIds }
          return
        }
        pendingSubmissions++
        state = {
          kind: 'submitting',
          at: performance.now(),
          saveImageNodeIds
        }
        timer = window.setTimeout(expireSubmission, remaining)
      },
      accept(promptId, nodeErrors) {
        if (state.kind === 'submittingWithoutImage') {
          if (promptId) closeAttempt(promptId)
          else resolve('submission_failed')
          return
        }
        if (state.kind !== 'submitting' && state.kind !== 'submissionExpired')
          return
        if (!promptId || accepted.has(promptId))
          return resolve('submission_failed')
        const skipped = skippedOutputIds(nodeErrors)
        const saveImageNodeIds = skipped
          ? state.saveImageNodeIds.filter((id) => !skipped.has(id))
          : []
        let observed: Observation[] = []
        if (state.kind === 'submitting') {
          const submittedAt = state.at
          observed = (early.get(promptId) ?? []).filter(
            ({ at }) => at >= submittedAt
          )
          releaseSubmission()
        }
        early.delete(promptId)
        window.clearTimeout(timer)
        if (!saveImageNodeIds.length) return closeAttempt(promptId)
        registerAcceptance(promptId, saveImageNodeIds, observed)
      },
      rejectSubmission() {
        if (state.kind !== 'accepted') resolve('submission_failed')
      }
    }
  }

  function recordCachedNodes(
    promptId: string,
    nodes: readonly (string | number)[]
  ): void {
    if (
      cachedNodes.has(promptId) ||
      (!accepted.has(promptId) && !pendingSubmissions)
    )
      return
    observe(promptId, {
      outcome: 'cache_recorded',
      nodes: new Set(nodes.map(String))
    })
  }

  function recordOutput(
    promptId: string,
    node: string | number,
    output: unknown
  ): void {
    const nodeId = String(node)
    if (
      !isTrackedOutputNode(promptId, nodeId) ||
      cachedNodes.get(promptId)?.has(nodeId)
    )
      return
    if (
      !output ||
      typeof output !== 'object' ||
      !('images' in output) ||
      !Array.isArray(output.images)
    )
      return
    const outputImages: readonly unknown[] = output.images
    for (const image of outputImages) {
      if (!isPersistedImage(image)) continue
      const raw = toRaw(image)
      if (images.get(raw)?.promptId !== promptId)
        images.set(raw, { promptId, nodeId })
    }
  }

  function mirrorImageOrigins(
    sourceImages: readonly ResultItem[] | undefined,
    mirrorImages: readonly ResultItem[] | undefined
  ): void {
    if (
      !Array.isArray(sourceImages) ||
      !Array.isArray(mirrorImages) ||
      (!accepted.size && !pendingSubmissions)
    )
      return
    for (const [index, source] of sourceImages.entries()) {
      const origin = images.get(toRaw(source))
      const mirrored = mirrorImages.at(index)
      if (origin && mirrored) images.set(mirrored, origin)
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
    const origin = images.get(toRaw(sources[0]))
    if (origin) images.set(projected, origin)
  }

  function hasTrackedImage(image: ResultItem): boolean {
    const origin = images.get(toRaw(image))
    return (
      origin !== undefined &&
      isTrackedOutputNode(origin.promptId, origin.nodeId)
    )
  }

  function watchTrackedImage(image: ResultItem, stop: () => void): () => void {
    const origin = images.get(toRaw(image))
    const listener = (finishedPrompt?: string) => {
      if (
        !origin ||
        origin.promptId === finishedPrompt ||
        !isTrackedOutputNode(origin.promptId, origin.nodeId)
      ) {
        trackingListeners.delete(listener)
        stop()
      }
    }
    trackingListeners.add(listener)
    return () => trackingListeners.delete(listener)
  }

  function isSameTrackedImage(
    image: ResultItem,
    current: ResultItem | undefined
  ): boolean {
    const origin = images.get(toRaw(image))
    return (
      origin !== undefined &&
      current !== undefined &&
      origin === images.get(toRaw(current))
    )
  }

  function observeVisibleImage(image: ResultItem): void {
    const origin = images.get(toRaw(image))
    if (origin)
      observe(origin.promptId, {
        outcome: 'image_visible',
        nodeId: origin.nodeId
      })
  }

  function observeExecutionCompleted(promptId: string): void {
    observe(promptId, { outcome: 'execution_completed' })
  }

  function observeFailure(promptId: string, outcome: ExecutionFailure): void {
    observe(promptId, { outcome })
  }

  return {
    start,
    recordCachedNodes,
    recordOutput,
    mirrorImageOrigins,
    projectImage,
    hasTrackedImage,
    watchTrackedImage,
    isSameTrackedImage,
    observeVisibleImage,
    observeExecutionCompleted,
    observeFailure
  }
}

export const runImageOutput = createRunImageOutputTracker()
