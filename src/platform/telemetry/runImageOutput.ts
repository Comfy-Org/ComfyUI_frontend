import type { ResultItem } from '@comfyorg/api-client/executionTypes'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import type {
  RunImageOutputMetadata,
  RunImageOutputOutcome,
} from '@comfyorg/telemetry/types'
import { toRaw } from 'vue'

const DEADLINE_MS = 120_000
const MAX_EARLY_PROMPTS = 32

type ExecutionFailure = 'execution_failed' | 'cancelled'
type QueueClearStatus = 'cancelled' | 'unknown' | undefined
type ReadClearStatus = (promptId: string) => Promise<QueueClearStatus>
type QueueClear = {
  at: number
  confirmed: Promise<boolean | undefined>
  readStatus: ReadClearStatus
}
type ObservationEvent =
  | { outcome: 'image_visible'; nodeId: string }
  | { outcome: 'cache_recorded'; nodes: ReadonlySet<string> }
  | { outcome: ExecutionFailure | 'execution_completed' }
type Observation = ObservationEvent & { at: number }
type AcceptedAttempt = {
  hasOutput: (nodeId: string) => boolean
  settle: (observation: Observation) => void
  skip: (nodes: ReadonlySet<string> | undefined) => void
  checkClear: (clear: QueueClear) => Promise<void>
}
type PendingSubmission = {
  kind: 'submitting'
  at: number
  saveImageNodeIds: readonly string[]
}
type AttemptState =
  | { kind: 'queued' }
  | { kind: 'submittingWithoutImage' }
  | PendingSubmission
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
  const pendingSubmissions = new Set<PendingSubmission>()
  const evictedSkipPrompts = new Set<string>()
  let latestUnidentifiedSkipLossAt = -Infinity
  const pendingAcknowledgements = new Set<(clear: QueueClear) => void>()
  const queueClearsInFlight = new Set<QueueClear>()

  function reconcileQueueClear(
    response: Promise<boolean>,
    readStatus: ReadClearStatus,
  ): void {
    const confirmed = response.catch(() => undefined)
    const clear = { at: performance.now(), confirmed, readStatus }
    queueClearsInFlight.add(clear)
    void confirmed.then(() => queueClearsInFlight.delete(clear))
    for (const rememberClear of pendingAcknowledgements) rememberClear(clear)
    for (const attempt of accepted.values()) void attempt.checkClear(clear)
  }

  function admitEarlyObservation(promptId: string, observation: Observation) {
    if (early.size >= MAX_EARLY_PROMPTS) {
      const unexposed = [...early].find(
        ([, observations]) =>
          !observations.some(({ outcome }) => outcome === 'image_visible'),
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

  function isPendingOutputNode(nodeId: string): boolean {
    for (const { saveImageNodeIds } of pendingSubmissions)
      if (saveImageNodeIds.includes(nodeId)) return true
    return false
  }

  function repeatsEarlyObservation(
    observations: readonly Observation[],
    event: ObservationEvent,
  ) {
    return observations.some((observation) => {
      if (event.outcome === 'image_visible')
        return (
          observation.outcome === 'image_visible' &&
          observation.nodeId === event.nodeId
        )
      return observation.outcome === event.outcome
    })
  }

  function observe(promptId: string, event: ObservationEvent): void {
    const attempt = accepted.get(promptId)
    if (!attempt && !pendingSubmissions.size) return

    const observation = { ...event, at: performance.now() }
    if (attempt) return attempt.settle(observation)
    if (event.outcome === 'image_visible' && !isPendingOutputNode(event.nodeId))
      return

    const observations = early.get(promptId)
    if (!observations) return admitEarlyObservation(promptId, observation)
    if (!repeatsEarlyObservation(observations, event))
      observations.push(observation)
  }

  function evictEarlySkip() {
    const oldest = earlySkips.keys().next().value
    if (oldest === undefined) return
    earlySkips.delete(oldest)
    if (evictedSkipPrompts.size >= MAX_EARLY_PROMPTS) {
      evictedSkipPrompts.clear()
      latestUnidentifiedSkipLossAt = performance.now()
    }
    evictedSkipPrompts.add(oldest)
  }

  function recordSubmissionSkips(promptId: string, nodeErrors: unknown): void {
    const attempt = accepted.get(promptId)
    if (attempt) return attempt.skip(skippedOutputIds(nodeErrors))
    if (!pendingAcknowledgements.size) return
    const previous = earlySkips.get(promptId)
    if (!previous && earlySkips.size >= MAX_EARLY_PROMPTS) evictEarlySkip()
    const nodes = skippedOutputIds(nodeErrors)
    earlySkips.set(promptId, {
      at: previous?.at ?? performance.now(),
      nodes:
        nodes && (!previous || previous.nodes)
          ? new Set([...(previous?.nodes ?? []), ...nodes])
          : undefined,
    })
  }

  function acceptedOutputIds(
    promptId: string,
    requested: readonly string[],
    nodeErrors: unknown,
    submittedAt: number,
  ): readonly string[] {
    const responseSkips = skippedOutputIds(nodeErrors)
    const buffered = earlySkips.get(promptId)
    const socketSkips =
      buffered && buffered.at >= submittedAt ? buffered : undefined
    if (!responseSkips || (socketSkips && !socketSkips.nodes)) return []
    return requested.filter(
      (id) => !responseSkips.has(id) && !socketSkips?.nodes?.has(id),
    )
  }

  function isTrackedOutputNode(promptId: string, nodeId: string): boolean {
    const attempt = accepted.get(promptId)
    return attempt ? attempt.hasOutput(nodeId) : isPendingOutputNode(nodeId)
  }

  function notifyTrackingChanged(finishedPrompt?: string): void {
    for (const listener of trackingListeners) listener(finishedPrompt)
  }

  function start(
    executionMode: RunImageOutputMetadata['execution_mode'],
    emit: (event: RunImageOutputMetadata) => void,
    startedAt = performance.now(),
  ): RunImageOutputAttempt {
    const isCloudRun = executionMode === 'cloud'
    const deadlineAt = startedAt + DEADLINE_MS
    const cohort = {
      started_at_unix_ms: performance.timeOrigin + startedAt,
      execution_mode: executionMode,
      surface: 'vue_graph',
      output_kind: 'persisted_image',
    } as const
    let state: AttemptState = { kind: 'queued' }
    let executionCompleted = false
    let clearStatusUnknown = false
    let clearChecksInFlight = 0
    let deadlineReached = false
    const pendingClearsBeforeAcknowledgement = new Set<QueueClear>()
    let confirmedClearBeforeAcknowledgement: QueueClear | undefined
    let timer: number | undefined

    function emitStart() {
      emit({ ...cohort, phase: 'started', duration_ms: 1 })
    }

    function closeAttempt(finishedPrompt?: string) {
      state = { kind: 'resolved' }
      pendingClearsBeforeAcknowledgement.clear()
      confirmedClearBeforeAcknowledgement = undefined
      window.clearTimeout(timer)
      notifyTrackingChanged(finishedPrompt)
    }

    function closeAcceptedAttempt(promptId: string) {
      accepted.delete(promptId)
      cachedNodes.delete(promptId)
      closeAttempt(promptId)
    }

    function releaseSubmission() {
      if (state.kind === 'submitting') pendingSubmissions.delete(state)
      pendingAcknowledgements.delete(rememberClear)
      if (pendingAcknowledgements.size) return
      early.clear()
      earlySkips.clear()
      evictedSkipPrompts.clear()
      latestUnidentifiedSkipLossAt = -Infinity
    }

    function rememberClear(clear: QueueClear) {
      if (clear.at >= deadlineAt) return
      pendingClearsBeforeAcknowledgement.add(clear)
      void clear.confirmed.then((confirmed) => {
        if (!pendingClearsBeforeAcknowledgement.delete(clear)) return
        if (confirmed) confirmedClearBeforeAcknowledgement = clear
        if (confirmed === undefined) clearStatusUnknown = true
      })
    }

    function expireSubmission() {
      if (state.kind !== 'submitting') return
      pendingSubmissions.delete(state)
      state = { ...state, kind: 'submissionExpired' }
      notifyTrackingChanged()
    }

    function resolve(
      outcome: RunImageOutputOutcome,
      at = performance.now(),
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
      const resolvedOutcome =
        at >= deadlineAt && outcome !== 'queue_status_unknown'
          ? 'timed_out'
          : outcome
      emit({
        ...cohort,
        phase: 'resolved',
        outcome: resolvedOutcome,
        duration_ms: at >= deadlineAt ? DEADLINE_MS : Math.max(1, elapsed),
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
      if (state.kind !== 'accepted' || observation.at >= deadlineAt) return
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

    function settleAtDeadline() {
      if (state.kind !== 'accepted' || !deadlineReached || clearChecksInFlight)
        return
      resolve(
        clearStatusUnknown && !executionCompleted
          ? 'queue_status_unknown'
          : 'timed_out',
        deadlineAt,
      )
    }

    function pendingClearPromptId() {
      return state.kind === 'accepted' && !executionCompleted
        ? state.promptId
        : undefined
    }

    async function checkClear({ at, confirmed, readStatus }: QueueClear) {
      if (at >= deadlineAt || !pendingClearPromptId()) return
      clearChecksInFlight++
      try {
        const confirmation = await confirmed
        if (confirmation === undefined) clearStatusUnknown = true
        if (!confirmation) return
        const promptId = pendingClearPromptId()
        if (!promptId) return
        const status = await readStatus(promptId).catch(
          () => 'unknown' as const,
        )
        if (!pendingClearPromptId()) return
        if (status === 'cancelled') resolve('queue_status_unknown', deadlineAt)
        if (status === 'unknown') clearStatusUnknown = true
      } finally {
        clearChecksInFlight--
        settleAtDeadline()
      }
    }

    function registerAcceptance(
      promptId: string,
      saveImageNodeIds: readonly string[],
      observed: Observation[],
    ) {
      state = { kind: 'accepted', promptId, saveImageNodeIds }
      accepted.set(promptId, {
        hasOutput: (nodeId) =>
          state.kind === 'accepted' &&
          !deadlineReached &&
          state.saveImageNodeIds.includes(nodeId),
        settle: settleObservation,
        skip: settleSkippedOutputs,
        checkClear,
      })
      notifyTrackingChanged()
      if (!isCloudRun) emitStart()
      for (const observation of observed) settleObservation(observation)
      if (!accepted.has(promptId)) return
      if (confirmedClearBeforeAcknowledgement)
        void checkClear(confirmedClearBeforeAcknowledgement)
      for (const clear of pendingClearsBeforeAcknowledgement)
        void checkClear(clear)
      pendingClearsBeforeAcknowledgement.clear()
      confirmedClearBeforeAcknowledgement = undefined
      const expire = () => {
        deadlineReached = true
        notifyTrackingChanged(promptId)
        settleAtDeadline()
      }
      const remaining = deadlineAt - performance.now()
      if (remaining <= 0) expire()
      else timer = window.setTimeout(expire, remaining)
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
        pendingAcknowledgements.add(rememberClear)
        for (const clear of queueClearsInFlight) rememberClear(clear)
        if (remaining <= 0) {
          state = { kind: 'submissionExpired', at, saveImageNodeIds }
          return
        }
        state = { kind: 'submitting', at, saveImageNodeIds }
        pendingSubmissions.add(state)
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
        const canDetermineEligibility =
          !isCloudRun ||
          (latestUnidentifiedSkipLossAt < state.at &&
            !evictedSkipPrompts.has(promptId))
        const saveImageNodeIds = canDetermineEligibility
          ? acceptedOutputIds(
              promptId,
              state.saveImageNodeIds,
              nodeErrors,
              state.at,
            )
          : []
        const submittedAt = state.at
        const observed = (early.get(promptId) ?? []).filter(
          ({ at }) => at >= submittedAt && at < deadlineAt,
        )
        releaseSubmission()
        early.delete(promptId)
        earlySkips.delete(promptId)
        evictedSkipPrompts.delete(promptId)
        window.clearTimeout(timer)
        if (!saveImageNodeIds.length) return closeAttempt(promptId)
        registerAcceptance(promptId, saveImageNodeIds, observed)
      },
      rejectSubmission() {
        if (state.kind !== 'accepted') resolve('submission_failed')
      },
    }
  }

  function recordCachedNodes(
    promptId: string,
    nodes: readonly (string | number)[],
  ): void {
    if (
      cachedNodes.has(promptId) ||
      (!accepted.has(promptId) && !pendingSubmissions.size)
    )
      return
    observe(promptId, {
      outcome: 'cache_recorded',
      nodes: new Set(nodes.map(String)),
    })
  }

  function recordOutput(
    promptId: string,
    node: string | number,
    output: unknown,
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
    mirrorImages: readonly ResultItem[] | undefined,
  ): void {
    if (
      !Array.isArray(sourceImages) ||
      !Array.isArray(mirrorImages) ||
      (!accepted.size && !pendingSubmissions.size)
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
    projected: AugmentedResultItem,
  ): void {
    if (!accepted.size && !pendingSubmissions.size) return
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
        (source.subfolder ?? '') === parsed.subfolder,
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
    current: ResultItem | undefined,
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
        nodeId: origin.nodeId,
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
    reconcileQueueClear,
    observeFailure,
  }
}

export const runImageOutput = createRunImageOutputTracker()
