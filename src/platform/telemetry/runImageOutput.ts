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
  hasOutput: (nodeId: string) => boolean
  settle: (observation: Observation) => void
  skip: (nodes: ReadonlySet<string> | undefined) => void
}
type AttemptState =
  | { kind: 'queued' }
  | { kind: 'submittingWithoutImage' }
  | { kind: 'submitting'; at: number; saveImageNodeIds: readonly string[] }
  | {
      kind: 'submissionExpired'
      at: number
      saveImageNodeIds: readonly string[]
    }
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
  const earlySkips = new Map<
    string,
    { at: number; nodes: ReadonlySet<string> | undefined }
  >()
  const trackingListeners = new Set<(finishedPrompt?: string) => void>()
  let pendingSubmissions = 0
  let pendingAcknowledgements = 0

  function admitEarlyObservation(promptId: string, observation: Observation) {
    if (early.size >= MAX_EARLY_OUTCOMES) {
      const unexposed = [...early].find(
        ([, observations]) =>
          !observations.some(({ outcome }) => outcome === 'image_visible')
      )?.[0]
      const evicted =
        unexposed ??
        (observation.outcome === 'image_visible'
          ? early.keys().next().value
          : undefined)
      if (evicted === undefined) return
      early.delete(evicted)
    }
    early.set(promptId, [observation])
  }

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
    } else {
      admitEarlyObservation(promptId, observation)
    }
  }

  function recordSubmissionSkips(promptId: string, nodeErrors: unknown): void {
    const attempt = accepted.get(promptId)
    if (attempt) return attempt.skip(skippedOutputIds(nodeErrors))
    if (!pendingAcknowledgements) return
    const previous = earlySkips.get(promptId)
    if (!previous && earlySkips.size >= MAX_EARLY_OUTCOMES) {
      const oldest = earlySkips.keys().next().value
      if (oldest !== undefined) earlySkips.delete(oldest)
    }
    const nodes = skippedOutputIds(nodeErrors)
    earlySkips.set(promptId, {
      at: previous?.at ?? performance.now(),
      nodes:
        nodes && (!previous || previous.nodes)
          ? new Set([...(previous?.nodes ?? []), ...nodes])
          : undefined
    })
  }

  function acceptedOutputIds(
    promptId: string,
    requested: readonly string[],
    nodeErrors: unknown,
    submittedAt: number
  ): readonly string[] {
    const responseSkips = skippedOutputIds(nodeErrors)
    const buffered = earlySkips.get(promptId)
    const socketSkips =
      buffered && buffered.at >= submittedAt ? buffered : undefined
    if (!responseSkips || (socketSkips && !socketSkips.nodes)) return []
    return requested.filter(
      (id) => !responseSkips.has(id) && !socketSkips?.nodes?.has(id)
    )
  }

  function isTrackedOutputNode(promptId: string, nodeId: string): boolean {
    const attempt = accepted.get(promptId)
    return attempt ? attempt.hasOutput(nodeId) : pendingSubmissions > 0
  }

  function notifyTrackingChanged(finishedPrompt?: string): void {
    for (const listener of trackingListeners) listener(finishedPrompt)
  }

  function start(
    executionMode: RunImageOutputMetadata['execution_mode'],
    emit: (event: RunImageOutputMetadata) => void,
    startedAt = performance.now()
  ): RunImageOutputAttempt {
    const isCloudRun = executionMode === 'cloud'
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

    function closeAcceptedAttempt(promptId: string) {
      accepted.delete(promptId)
      cachedNodes.delete(promptId)
      closeAttempt(promptId)
    }

    function releaseSubmission() {
      if (state.kind === 'submitting') pendingSubmissions--
      pendingAcknowledgements--
      if (pendingAcknowledgements) return
      early.clear()
      earlySkips.clear()
    }

    function expireSubmission() {
      if (state.kind !== 'submitting') return
      state = { ...state, kind: 'submissionExpired' }
      pendingSubmissions--
      notifyTrackingChanged()
    }

    function resolve(
      outcome: RunImageOutputOutcome,
      at = performance.now()
    ): void {
      if (state.kind === 'resolved') return
      const finishedPrompt =
        state.kind === 'accepted' ? state.promptId : undefined
      if (state.kind === 'submitting' || state.kind === 'submissionExpired')
        releaseSubmission()
      if (finishedPrompt) closeAcceptedAttempt(finishedPrompt)
      else closeAttempt()
      if (!finishedPrompt || isCloudRun) emitStart()
      const elapsed = at - startedAt
      const timedOut = outcome === 'timed_out' || elapsed >= DEADLINE_MS
      emit({
        ...cohort,
        phase: 'resolved',
        outcome: timedOut ? 'timed_out' : outcome,
        duration_ms: timedOut ? DEADLINE_MS : Math.max(1, elapsed)
      })
    }

    function settleCacheOnly(at: number): void {
      if (state.kind !== 'accepted' || !executionCompleted) return
      const cached = cachedNodes.get(state.promptId)
      if (
        cached &&
        state.saveImageNodeIds.every((nodeId) => cached.has(nodeId))
      )
        resolve('cache_only', at)
    }

    function settleSkippedOutputs(nodes: ReadonlySet<string> | undefined) {
      if (!isCloudRun || state.kind !== 'accepted') return
      const { promptId } = state
      const remaining = nodes
        ? state.saveImageNodeIds.filter((nodeId) => !nodes.has(nodeId))
        : []
      if (!remaining.length) return closeAcceptedAttempt(promptId)
      if (remaining.length === state.saveImageNodeIds.length) return
      state = { ...state, saveImageNodeIds: remaining }
      notifyTrackingChanged()
      settleCacheOnly(performance.now())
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

      settleCacheOnly(at)
    }

    function registerAcceptance(
      promptId: string,
      saveImageNodeIds: readonly string[],
      observed: Observation[]
    ) {
      state = { kind: 'accepted', promptId, saveImageNodeIds }
      accepted.set(promptId, {
        hasOutput: (nodeId) =>
          state.kind === 'accepted' && state.saveImageNodeIds.includes(nodeId),
        settle: settleObservation,
        skip: settleSkippedOutputs
      })
      notifyTrackingChanged()
      if (!isCloudRun) emitStart()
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
        const at = performance.now()
        const remaining = DEADLINE_MS - (at - startedAt)
        pendingAcknowledgements++
        if (remaining <= 0) {
          state = { kind: 'submissionExpired', at, saveImageNodeIds }
          return
        }
        pendingSubmissions++
        state = { kind: 'submitting', at, saveImageNodeIds }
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
        const saveImageNodeIds = acceptedOutputIds(
          promptId,
          state.saveImageNodeIds,
          nodeErrors,
          state.at
        )
        const submittedAt = state.at
        const deadline = startedAt + DEADLINE_MS
        const observed = (early.get(promptId) ?? []).filter(
          ({ at }) => at >= submittedAt && at < deadline
        )
        releaseSubmission()
        early.delete(promptId)
        earlySkips.delete(promptId)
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
    recordSubmissionSkips,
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
