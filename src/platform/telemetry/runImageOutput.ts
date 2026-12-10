import { toRaw } from 'vue'
import type { ResultItem } from '@comfyorg/api-client/executionTypes'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import type {
  RunImageOutputMetadata,
  RunImageOutputOutcome
} from '@comfyorg/telemetry/types'

const DEADLINE_MS = 120_000
const MAX_EARLY_OUTCOMES = 32

type ImageOutcome = Extract<
  RunImageOutputOutcome,
  'visible' | 'freshness_unknown'
>
type ObservedOutcome = ImageOutcome | 'execution_failed' | 'cancelled'
type Observation = {
  at: number
  outcome: ObservedOutcome | 'execution_completed'
}
type AttemptState =
  | { kind: 'queued' }
  | { kind: 'submitting'; at: number; saveImageNodeIds: readonly string[] }
  | { kind: 'accepted'; promptId: string; saveImageNodeIds: readonly string[] }
  | { kind: 'resolved' }

export interface RunImageOutputAttempt {
  beginSubmission(saveImageNodeIds?: readonly string[]): void
  accept(promptId: string | undefined): void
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

export function createRunImageOutputTracker() {
  const images = new WeakMap<object, { promptId: string; nodeId: string }>()
  const accepted = new Map<string, (observation: Observation) => void>()
  const early = new Map<string, Observation>()
  const cachedNodes = new Map<string, Set<string>>()
  const freshOutputPrompts = new Set<string>()
  let pendingSubmissions = 0

  function observe(promptId: string, outcome: Observation['outcome']): void {
    const observation = { at: performance.now(), outcome }
    const resolve = accepted.get(promptId)
    if (resolve) resolve(observation)
    else if (pendingSubmissions && canRememberEarlyOutcome(promptId)) {
      early.set(promptId, observation)
    }
  }

  function canRememberEarlyOutcome(promptId: string): boolean {
    const recorded = early.get(promptId)
    return recorded
      ? recorded.outcome === 'execution_completed'
      : early.size < MAX_EARLY_OUTCOMES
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
      if (pendingSubmissions) return
      early.clear()
      for (const id of cachedNodes.keys()) {
        if (!accepted.has(id)) {
          cachedNodes.delete(id)
          freshOutputPrompts.delete(id)
        }
      }
    }

    function resolve(
      outcome: RunImageOutputOutcome,
      at = performance.now()
    ): void {
      if (state.kind === 'resolved') return
      if (state.kind === 'submitting') releaseSubmission()
      if (state.kind === 'accepted') {
        accepted.delete(state.promptId)
        cachedNodes.delete(state.promptId)
        freshOutputPrompts.delete(state.promptId)
      }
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

    function settleObservation({ at, outcome }: Observation): void {
      if (outcome !== 'execution_completed') return resolve(outcome, at)
      if (state.kind !== 'accepted' || !state.saveImageNodeIds.length) return
      const cached = cachedNodes.get(state.promptId)
      if (
        cached &&
        !freshOutputPrompts.has(state.promptId) &&
        state.saveImageNodeIds.every((node) => cached.has(node))
      )
        resolve('cache_only', at)
    }

    return {
      beginSubmission(saveImageNodeIds = []) {
        if (state.kind !== 'queued') return
        pendingSubmissions++
        state = { kind: 'submitting', at: performance.now(), saveImageNodeIds }
      },
      accept(promptId) {
        if (state.kind !== 'submitting') return
        if (!promptId || accepted.has(promptId))
          return resolve('submission_failed')
        const { at: submissionAt, saveImageNodeIds } = state
        const observed = early.get(promptId)
        early.delete(promptId)
        state = { kind: 'accepted', promptId, saveImageNodeIds }
        accepted.set(promptId, settleObservation)
        releaseSubmission()
        if (observed && observed.at >= submissionAt) settleObservation(observed)
      },
      rejectSubmission() {
        if (state.kind !== 'accepted') resolve('submission_failed')
      }
    }
  }

  function hasEarlyCacheCapacity(): boolean {
    let pendingFrames = 0
    for (const promptId of cachedNodes.keys()) {
      if (accepted.has(promptId)) continue
      if (++pendingFrames >= MAX_EARLY_OUTCOMES) return false
    }
    return true
  }

  function recordCachedNodes(
    promptId: string,
    nodes: readonly (string | number)[]
  ): void {
    if (cachedNodes.has(promptId)) return
    if (
      !accepted.has(promptId) &&
      (!pendingSubmissions || !hasEarlyCacheCapacity())
    )
      return
    cachedNodes.set(promptId, new Set(nodes.map(String)))
  }

  function recordOutput(
    promptId: string,
    node: string | number,
    output: unknown,
    source: 'live' | 'replay' = 'live'
  ): void {
    const cached = cachedNodes.get(promptId)
    const nodeId = String(node)
    if (cached?.has(nodeId)) return
    if (!cached && (source !== 'replay' || !accepted.has(promptId))) return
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
      if (cached) freshOutputPrompts.add(promptId)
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
    const promptId = images.get(toRaw(image))?.promptId
    return (
      promptId !== undefined &&
      (accepted.has(promptId) || pendingSubmissions > 0)
    )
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
    if (!origin) return
    const cached = cachedNodes.get(origin.promptId)
    if (cached?.has(origin.nodeId)) return
    observe(origin.promptId, cached ? 'visible' : 'freshness_unknown')
  }

  function observeExecutionCompleted(promptId: string): void {
    observe(promptId, 'execution_completed')
  }

  function observeFailure(
    promptId: string,
    outcome: Exclude<ObservedOutcome, ImageOutcome>
  ): void {
    observe(promptId, outcome)
  }

  return {
    start,
    recordCachedNodes,
    recordOutput,
    mirrorImageOrigins,
    projectImage,
    hasTrackedImage,
    isSameTrackedImage,
    observeVisibleImage,
    observeExecutionCompleted,
    observeFailure
  }
}

export const runImageOutput = createRunImageOutputTracker()
