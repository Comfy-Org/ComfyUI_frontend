import type { ResultItem } from '@comfyorg/api-client/executionTypes'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createRunImageOutputTracker } from './runImageOutput'

const image: ResultItem = { filename: 'example.png', type: 'output' }

function setup() {
  const emit = vi.fn()
  const tracker = createRunImageOutputTracker()
  const attempt = tracker.start('cloud', emit)
  return { emit, tracker, attempt }
}

function pendingClearStatus() {
  let confirmClear!: (status: 'cancelled') => void
  const status = new Promise<'cancelled'>((resolve) => {
    confirmClear = resolve
  })
  const lookup = vi.fn(() => status)
  return { lookup, confirmClear }
}

type Tracker = ReturnType<typeof createRunImageOutputTracker>

function unrelatedPrompts(count: number) {
  return Array.from({ length: count }, (_, index) => `unrelated-${index}`)
}

function recordUnrelatedSkips(
  tracker: Tracker,
  count: number,
  skipped: unknown,
) {
  unrelatedPrompts(count).forEach((promptId) =>
    tracker.recordSubmissionSkips(promptId, skipped),
  )
}

function acceptUnrelatedRuns(tracker: Tracker, count: number) {
  unrelatedPrompts(count).forEach((promptId) => {
    const waiting = tracker.start('cloud', vi.fn())
    waiting.beginSubmission(['1'])
    waiting.accept(promptId)
    tracker.recordCachedNodes(promptId, [])
  })
}

function recordVisibleOutput(
  tracker: Tracker,
  promptId: string,
  nodeId: number,
  output: ResultItem,
) {
  tracker.recordCachedNodes(promptId, [])
  tracker.recordOutput(promptId, nodeId, { images: [output] })
  tracker.observeVisibleImage(output)
}

function recordVisibleOutputs(tracker: Tracker, count: number) {
  const outputs = Array.from({ length: count }, (_, index) => ({
    ...image,
    filename: `other-${index}.png`,
  }))
  outputs.forEach((output) => {
    tracker.recordOutput('own', 2, { images: [output] })
    tracker.observeVisibleImage(output)
  })
}

beforeEach(() => vi.useFakeTimers())

describe('Run to visible persisted image', () => {
  it('records submission refusal against the same start cohort', () => {
    const { emit, attempt } = setup()
    vi.advanceTimersByTime(20)
    attempt.rejectSubmission()
    attempt.rejectSubmission()

    expect(emit.mock.calls.map(([event]) => event)).toEqual([
      {
        phase: 'started',
        started_at_unix_ms: performance.timeOrigin,
        duration_ms: 1,
        surface: 'vue_graph',
        output_kind: 'persisted_image',
        execution_mode: 'cloud',
      },
      {
        phase: 'resolved',
        started_at_unix_ms: performance.timeOrigin,
        duration_ms: 20,
        surface: 'vue_graph',
        output_kind: 'persisted_image',
        execution_mode: 'cloud',
        outcome: 'submission_failed',
      },
    ])
  })

  it('does not record a settled submission without an eligible output', () => {
    const { emit, attempt, tracker } = setup()
    attempt.beginSubmission([])
    attempt.accept('preview-only')
    tracker.observeExecutionCompleted('preview-only')
    vi.advanceTimersByTime(120_000)

    expect(emit).not.toHaveBeenCalled()
  })

  it('keeps a refusal without an eligible output in the original click cohort', () => {
    const { emit, attempt } = setup()
    vi.advanceTimersByTime(20)
    attempt.beginSubmission([])
    expect(emit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(10)
    attempt.rejectSubmission()

    expect(emit.mock.calls.map(([event]) => event)).toEqual([
      expect.objectContaining({
        phase: 'started',
        started_at_unix_ms: performance.timeOrigin,
      }),
      expect.objectContaining({
        phase: 'resolved',
        started_at_unix_ms: performance.timeOrigin,
        outcome: 'submission_failed',
        duration_ms: 30,
      }),
    ])
  })

  it('does not record a pending submission without an eligible output at the deadline', () => {
    const { emit, attempt } = setup()
    attempt.beginSubmission([])
    vi.advanceTimersByTime(120_000)
    attempt.accept('preview-only')

    expect(emit).not.toHaveBeenCalled()
  })

  it('keeps a Run untracked when the queue wait exceeds the deadline and only previews are submitted', () => {
    const { emit, attempt } = setup()
    vi.advanceTimersByTime(120_000)
    attempt.beginSubmission([])
    attempt.accept('preview-only')

    expect(emit).not.toHaveBeenCalled()
  })

  it('records a timeout when an eligible Run is acknowledged beyond the deadline', () => {
    const { emit, attempt } = setup()
    attempt.beginSubmission(['1'])
    vi.advanceTimersByTime(120_005)
    expect(emit).not.toHaveBeenCalled()
    attempt.accept('late')

    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'timed_out', duration_ms: 120_000 }),
    )
  })

  it.for([null, { '7': { errors: [] } }, { '7': { dependent_outputs: [{}] } }])(
    'omits timing when the server does not identify skipped outputs (%j)',
    (nodeErrors) => {
      const { emit, attempt } = setup()
      attempt.beginSubmission(['1'])
      attempt.accept('partially-accepted', nodeErrors)
      vi.advanceTimersByTime(120_000)

      expect(emit).not.toHaveBeenCalled()
    },
  )

  it('rechecks the remaining SaveImage targets when late skips narrow a completed Run', () => {
    const { emit, tracker, attempt } = setup()
    attempt.beginSubmission(['1', '2'])
    attempt.accept('partially-skipped')
    tracker.recordCachedNodes('partially-skipped', ['1'])
    tracker.observeExecutionCompleted('partially-skipped')
    vi.advanceTimersByTime(35)
    tracker.recordSubmissionSkips('partially-skipped', {
      '7': { dependent_outputs: ['2'] },
    })

    expect(emit).toHaveBeenCalledTimes(2)
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'cache_only', duration_ms: 35 }),
    )
  })

  it('excludes a skipped SaveImage when acknowledgement arrives after the deadline', () => {
    const { emit, tracker, attempt } = setup()
    attempt.beginSubmission(['1'])
    vi.advanceTimersByTime(50)
    tracker.recordSubmissionSkips('skipped', {
      '7': { dependent_outputs: ['1'] },
    })
    vi.advanceTimersByTime(120_000)
    attempt.accept('skipped')

    expect(emit).not.toHaveBeenCalled()
  })

  it('uses visibility recorded before the deadline when acknowledgement arrives after it', () => {
    const { emit, tracker, attempt } = setup()
    const output = { ...image }
    attempt.beginSubmission(['1'])
    tracker.recordCachedNodes('late', [])
    tracker.recordOutput('late', 1, { images: [output] })
    vi.advanceTimersByTime(40)
    tracker.observeVisibleImage(output)
    vi.advanceTimersByTime(120_000)
    attempt.accept('late')

    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'visible', duration_ms: 40 }),
    )
  })

  it('checks a pre-deadline clear when status arrives after expiry', async () => {
    const { emit, tracker, attempt } = setup()
    attempt.beginSubmission(['1'])
    attempt.accept('cleared')
    const { lookup, confirmClear } = pendingClearStatus()

    vi.advanceTimersByTime(119_999)
    tracker.reconcileQueueClear(Promise.resolve(true), lookup)
    await vi.advanceTimersByTimeAsync(2)
    const laterLookup = vi.fn(async () => undefined)
    tracker.reconcileQueueClear(Promise.resolve(true), laterLookup)

    expect(laterLookup).not.toHaveBeenCalled()
    expect(lookup).toHaveBeenCalledWith('cleared')
    expect(emit).not.toHaveBeenCalled()
    confirmClear('cancelled')
    await vi.advanceTimersByTimeAsync(0)

    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        outcome: 'queue_status_unknown',
        duration_ms: 120_000,
      }),
    )
  })

  it('checks a pre-deadline clear when acknowledgement arrives after expiry', async () => {
    const { emit, tracker, attempt } = setup()
    attempt.beginSubmission(['1'])
    const { lookup, confirmClear } = pendingClearStatus()

    vi.advanceTimersByTime(119_999)
    tracker.reconcileQueueClear(Promise.resolve(true), lookup)
    await vi.advanceTimersByTimeAsync(2)
    const laterLookup = vi.fn(async () => undefined)
    tracker.reconcileQueueClear(Promise.resolve(true), laterLookup)
    attempt.accept('cleared')
    await vi.advanceTimersByTimeAsync(0)

    expect(laterLookup).not.toHaveBeenCalled()
    expect(lookup).toHaveBeenCalledWith('cleared')
    expect(emit).not.toHaveBeenCalled()
    confirmClear('cancelled')
    await vi.advanceTimersByTimeAsync(0)

    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        outcome: 'queue_status_unknown',
        duration_ms: 120_000,
      }),
    )
  })

  it('does not assign a cancellation time to either of two clears before acknowledgement', async () => {
    const { emit, tracker, attempt } = setup()
    attempt.beginSubmission(['1'])
    const { lookup, confirmClear } = pendingClearStatus()

    vi.advanceTimersByTime(25)
    tracker.reconcileQueueClear(Promise.resolve(true), lookup)
    vi.advanceTimersByTime(50)
    tracker.reconcileQueueClear(Promise.resolve(true), lookup)
    attempt.accept('cleared')
    await vi.advanceTimersByTimeAsync(0)
    confirmClear('cancelled')
    await vi.advanceTimersByTimeAsync(120_000)

    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        outcome: 'queue_status_unknown',
        duration_ms: 120_000,
      }),
    )
  })

  it.for([
    [0, 1],
    [1, 0],
  ] as const)(
    'preserves cancellation-time uncertainty for overlapping checks in response order %j',
    async ([firstResponse, secondResponse]) => {
      const { emit, tracker, attempt } = setup()
      attempt.beginSubmission(['1'])
      attempt.accept('cleared')
      const checks = [pendingClearStatus(), pendingClearStatus()] as const

      vi.advanceTimersByTime(25)
      tracker.reconcileQueueClear(Promise.resolve(true), checks[0].lookup)
      vi.advanceTimersByTime(50)
      tracker.reconcileQueueClear(Promise.resolve(true), checks[1].lookup)
      await vi.advanceTimersByTimeAsync(0)
      checks[firstResponse].confirmClear('cancelled')
      await vi.advanceTimersByTimeAsync(0)
      checks[secondResponse].confirmClear('cancelled')
      await vi.advanceTimersByTimeAsync(0)

      expect(emit).toHaveBeenLastCalledWith(
        expect.objectContaining({
          outcome: 'queue_status_unknown',
          duration_ms: 120_000,
        }),
      )
      expect(emit).toHaveBeenCalledTimes(2)
    },
  )

  it('stops watching previews at the deadline while an ambiguous clear is checked', async () => {
    const output = { ...image }
    const emit = vi.fn()
    const tracker = createRunImageOutputTracker()
    const attempt = tracker.start('local', emit)
    attempt.beginSubmission(['1'])
    attempt.accept('missing')
    tracker.recordOutput('missing', 1, { images: [output] })
    const stop = vi.fn()
    tracker.watchTrackedImage(output, stop)
    let confirmMissing!: (status: 'unknown') => void
    const lookup = () =>
      new Promise<'unknown'>((resolve) => {
        confirmMissing = resolve
      })

    vi.advanceTimersByTime(119_999)
    tracker.reconcileQueueClear(Promise.resolve(true), lookup)
    await vi.advanceTimersByTimeAsync(2)

    expect(stop).toHaveBeenCalledOnce()
    expect(tracker.hasTrackedImage(output)).toBe(false)
    tracker.observeVisibleImage(output)
    expect(emit).toHaveBeenCalledTimes(1)
    confirmMissing('unknown')
    await vi.advanceTimersByTimeAsync(0)
    expect(emit).toHaveBeenCalledTimes(2)
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        phase: 'resolved',
        outcome: 'queue_status_unknown',
        duration_ms: 120_000,
      }),
    )
  })

  it('stops watching an expired output even while another submission waits', () => {
    const { tracker, attempt } = setup()
    const output = { ...image }
    attempt.beginSubmission(['1'])
    attempt.accept('expires')
    tracker.recordOutput('expires', 1, { images: [output] })
    const stop = vi.fn()
    const unwatch = tracker.watchTrackedImage(output, stop)
    const waiting = tracker.start('cloud', vi.fn())
    waiting.beginSubmission(['2'])

    vi.advanceTimersByTime(120_000)

    expect(stop).toHaveBeenCalledOnce()
    unwatch()
    waiting.rejectSubmission()
    expect(stop).toHaveBeenCalledOnce()
  })

  it('stops enrolling outputs when an eligible submission waits past the deadline', () => {
    const { tracker, attempt, emit } = setup()
    attempt.beginSubmission(['1'])
    const seen = { ...image }
    tracker.recordOutput('unacknowledged', 1, { images: [seen] })
    const stop = vi.fn()
    const unwatch = tracker.watchTrackedImage(seen, stop)

    vi.advanceTimersByTime(120_000)
    const late = { ...image }
    tracker.recordOutput('unrelated', 1, { images: [late] })
    expect(tracker.hasTrackedImage(late)).toBe(false)
    expect(stop).toHaveBeenCalledOnce()
    expect(emit).not.toHaveBeenCalled()
    unwatch()

    attempt.accept('unacknowledged')
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'timed_out', duration_ms: 120_000 }),
    )
  })

  it('uses the click time when the submission decision delays the start event', () => {
    const emit = vi.fn()
    const tracker = createRunImageOutputTracker()
    const clickedAt = performance.now()
    vi.advanceTimersByTime(15)
    const attempt = tracker.start('cloud', emit, clickedAt)
    expect(emit).not.toHaveBeenCalled()
    attempt.beginSubmission(['1'])
    tracker.recordCachedNodes('own', [])
    tracker.recordOutput('own', 1, { images: [image] })
    vi.advanceTimersByTime(25)
    tracker.observeVisibleImage(image)
    vi.advanceTimersByTime(5)
    attempt.accept('own')

    expect(emit.mock.calls.map(([event]) => event)).toEqual([
      expect.objectContaining({
        phase: 'started',
        started_at_unix_ms: performance.timeOrigin,
      }),
      expect.objectContaining({
        phase: 'resolved',
        started_at_unix_ms: performance.timeOrigin,
        outcome: 'visible',
        duration_ms: 40,
      }),
    ])
  })

  it('requires acceptance and a rendered image from the matching attempt, even when visibility precedes acceptance', () => {
    const { emit, tracker, attempt } = setup()
    attempt.beginSubmission(['1'])
    tracker.recordCachedNodes('foreign', [])
    tracker.recordOutput('foreign', 1, { images: [image] })
    tracker.observeVisibleImage(image)
    vi.advanceTimersByTime(25)
    const own = { ...image }
    tracker.recordCachedNodes('own', [])
    tracker.recordOutput('own', 1, { images: [own] })
    tracker.observeVisibleImage(own)
    expect(emit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(5)
    attempt.accept('own')
    tracker.observeVisibleImage(own)
    expect(emit).toHaveBeenCalledTimes(2)
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'visible', duration_ms: 25 }),
    )
  })

  it('records unknown freshness when a recovered persisted image becomes visible without its cache frame', () => {
    const { tracker, emit, attempt } = setup()
    const recovered = { ...image }
    attempt.beginSubmission(['1'])
    attempt.accept('own')
    tracker.recordOutput('own', 1, { images: [recovered] })
    tracker.observeExecutionCompleted('own')
    expect(emit).not.toHaveBeenCalled()

    vi.advanceTimersByTime(40)
    tracker.observeVisibleImage(recovered)
    expect(emit).toHaveBeenCalledTimes(2)
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        outcome: 'freshness_unknown',
        duration_ms: 40,
      }),
    )
  })

  it('reports visible when fresh cache evidence precedes replay', () => {
    const { tracker, emit, attempt } = setup()
    const recovered = { ...image }
    attempt.beginSubmission(['1'])
    attempt.accept('own')
    tracker.recordCachedNodes('own', [])
    tracker.recordOutput('own', 1, { images: [recovered] })
    tracker.observeVisibleImage(recovered)
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'visible' }),
    )
  })

  it('reports visible when fresh cache evidence follows replay but precedes display', () => {
    const { tracker, emit, attempt } = setup()
    const recovered = { ...image }
    attempt.beginSubmission(['1'])
    attempt.accept('own')
    tracker.recordOutput('own', 1, { images: [recovered] })
    tracker.recordCachedNodes('own', [])
    tracker.observeVisibleImage(recovered)
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'visible' }),
    )
  })

  it('ignores a visible replayed image when a delayed cache frame identifies it as cached', () => {
    const { tracker, emit, attempt } = setup()
    const recovered = { ...image }
    attempt.beginSubmission(['1'])
    attempt.accept('own')
    tracker.recordOutput('own', 1, { images: [recovered] })
    tracker.recordCachedNodes('own', ['1'])
    tracker.observeVisibleImage(recovered)
    expect(emit).not.toHaveBeenCalled()
    tracker.observeExecutionCompleted('own')
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'cache_only' }),
    )
  })

  it('resolves cache-only when completion precedes acknowledgement and cache evidence arrives last', () => {
    const { tracker, emit, attempt } = setup()
    attempt.beginSubmission(['1', '2'])
    tracker.observeExecutionCompleted('own')
    attempt.accept('own')
    expect(emit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(20)

    tracker.recordCachedNodes('own', ['1', '2'])
    expect(emit).toHaveBeenCalledTimes(2)
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'cache_only', duration_ms: 20 }),
    )
  })

  it('resolves cache-only when completion follows acknowledgement and cache evidence arrives last', () => {
    const { tracker, emit, attempt } = setup()
    attempt.beginSubmission(['1', '2'])
    attempt.accept('own')
    tracker.observeExecutionCompleted('own')
    expect(emit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(20)

    tracker.recordCachedNodes('own', ['1', '2'])
    expect(emit).toHaveBeenCalledTimes(2)
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'cache_only', duration_ms: 20 }),
    )
  })

  it('uses the late cache frame time when completion and cache arrive before acknowledgement', () => {
    const { tracker, emit, attempt } = setup()
    attempt.beginSubmission(['1'])
    vi.advanceTimersByTime(10)
    tracker.observeExecutionCompleted('own')
    vi.advanceTimersByTime(20)
    tracker.recordCachedNodes('own', ['1'])
    attempt.accept('own')

    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'cache_only', duration_ms: 30 }),
    )
  })

  it('preserves unknown freshness when visibility precedes cache and acknowledgement', () => {
    const { tracker, emit, attempt } = setup()
    const visible = { ...image }
    attempt.beginSubmission(['1'])
    vi.advanceTimersByTime(10)
    tracker.recordOutput('own', 1, { images: [visible] })
    tracker.observeVisibleImage(visible)
    tracker.recordCachedNodes('own', ['1'])
    tracker.observeExecutionCompleted('own')
    attempt.accept('own')

    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        outcome: 'freshness_unknown',
        duration_ms: 10,
      }),
    )
  })

  it('reports unknown freshness for a live output that resumes without the cache frame', () => {
    const { tracker, emit, attempt } = setup()
    const resumed = { ...image }
    attempt.beginSubmission(['1'])
    attempt.accept('own')
    tracker.recordOutput('own', 1, { images: [resumed] })
    tracker.observeVisibleImage(resumed)
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'freshness_unknown' }),
    )
  })

  it('keeps a Run cache-only when a different output node publishes a fresh image', () => {
    const { tracker, emit, attempt } = setup()
    attempt.beginSubmission(['1'])
    attempt.accept('own')
    tracker.recordCachedNodes('own', ['1'])
    tracker.recordOutput('own', 2, { images: [{ ...image }] })
    tracker.observeExecutionCompleted('own')
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'cache_only' }),
    )
  })

  it('skips an unrelated image seen before acknowledgement and measures the submitted SaveImage', () => {
    const { tracker, emit, attempt } = setup()
    const unrelated = { ...image }
    const submitted = { ...image }
    attempt.beginSubmission(['1'])
    tracker.recordCachedNodes('own', [])
    tracker.recordOutput('own', 2, { images: [unrelated] })
    tracker.observeVisibleImage(unrelated)
    vi.advanceTimersByTime(35)
    tracker.recordOutput('own', 1, { images: [submitted] })
    tracker.observeVisibleImage(submitted)
    attempt.accept('own')
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'visible', duration_ms: 35 }),
    )
  })

  it('ignores temporary previews, stale images and images from other nodes', () => {
    const { tracker, emit, attempt } = setup()
    const preview: ResultItem = { ...image, type: 'temp' }
    const stale = { ...image }
    tracker.recordCachedNodes('own', [])
    tracker.recordOutput('own', 1, { images: [stale] })
    attempt.beginSubmission(['1'])
    attempt.accept('own')
    tracker.recordOutput('own', 2, { images: [image] })
    tracker.recordCachedNodes('own', [])
    tracker.recordOutput('own', 1, { images: [preview] })
    tracker.observeVisibleImage(image)
    tracker.observeVisibleImage(preview)
    tracker.observeVisibleImage(stale)
    expect(emit).not.toHaveBeenCalled()
    vi.spyOn(performance, 'now').mockReturnValue(119_999.5)
    vi.advanceTimersByTime(120_000)
    tracker.observeVisibleImage(image)
    expect(emit).toHaveBeenCalledTimes(2)
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'timed_out', duration_ms: 120_000 }),
    )
  })

  it('keeps pre-acknowledgement visibility when unrelated frames arrive before it', () => {
    const { tracker, emit, attempt } = setup()
    attempt.beginSubmission(['1'])
    vi.advanceTimersByTime(25)
    unrelatedPrompts(32).forEach(tracker.observeExecutionCompleted)
    recordVisibleOutput(tracker, 'own', 1, { ...image })
    attempt.accept('own')

    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'visible', duration_ms: 25 }),
    )
  })

  it('keeps pre-acknowledgement visibility when unrelated frames arrive after it', () => {
    const { tracker, emit, attempt } = setup()
    attempt.beginSubmission(['1'])
    vi.advanceTimersByTime(25)
    recordVisibleOutput(tracker, 'own', 1, { ...image })
    unrelatedPrompts(32).forEach(tracker.observeExecutionCompleted)
    attempt.accept('own')

    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'visible', duration_ms: 25 }),
    )
  })

  it.for([
    { node: 'PreviewImage', saveImages: ['1'], nodeErrors: {} },
    {
      node: 'skipped SaveImage',
      saveImages: ['1', '2'],
      nodeErrors: { '7': { dependent_outputs: ['2'] } },
    },
  ])(
    'keeps an eligible early output after multiple images from one $node',
    ({ saveImages, nodeErrors }) => {
      const { tracker, emit, attempt } = setup()
      attempt.beginSubmission(saveImages)
      tracker.recordCachedNodes('own', [])
      recordVisibleOutputs(tracker, 40)

      vi.advanceTimersByTime(30)
      const own = { ...image }
      tracker.recordOutput('own', 1, { images: [own] })
      tracker.observeVisibleImage(own)
      attempt.accept('own', nodeErrors)

      expect(emit).toHaveBeenLastCalledWith(
        expect.objectContaining({ outcome: 'visible', duration_ms: 30 }),
      )
    },
  )

  it('keeps timing when only another prompt loses skip evidence', () => {
    const { tracker, emit, attempt } = setup()
    attempt.beginSubmission(['1'])
    recordUnrelatedSkips(tracker, 33, { '8': { dependent_outputs: ['2'] } })
    const own = { ...image }
    tracker.recordCachedNodes('own', [])
    tracker.recordOutput('own', 1, { images: [own] })
    tracker.observeVisibleImage(own)
    attempt.accept('own')

    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'visible' }),
    )
  })

  it.for([32, 64])(
    'omits timing when a pending Run loses its early SaveImage skip among %i other prompts',
    (otherPrompts) => {
      const { tracker, emit, attempt } = setup()
      attempt.beginSubmission(['1'])
      tracker.recordSubmissionSkips('own', {
        '7': { dependent_outputs: ['1'] },
      })
      recordUnrelatedSkips(tracker, otherPrompts, {
        '8': { dependent_outputs: ['2'] },
      })
      attempt.accept('own')
      vi.advanceTimersByTime(120_000)

      expect(emit).not.toHaveBeenCalled()
    },
  )

  it('retains an early SaveImage skip after unrelated skip frames fill the buffer', () => {
    const { tracker, emit, attempt } = setup()
    attempt.beginSubmission(['1'])
    const skipped = { '7': { dependent_outputs: ['1'] } }
    recordUnrelatedSkips(tracker, 32, skipped)
    tracker.recordSubmissionSkips('own', skipped)
    attempt.accept('own')
    vi.advanceTimersByTime(120_000)

    expect(emit).not.toHaveBeenCalled()
  })

  it('keeps pre-acknowledgment cache data when 32 accepted jobs are waiting for visibility', () => {
    const { tracker, emit, attempt } = setup()
    acceptUnrelatedRuns(tracker, 32)
    attempt.beginSubmission(['1'])
    tracker.recordCachedNodes('own', [])
    tracker.recordOutput('own', 1, { images: [image] })
    attempt.accept('own')
    tracker.observeVisibleImage(image)
    expect(emit).toHaveBeenCalledTimes(2)
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'visible' }),
    )
  })

  it('ignores malformed executed outputs while preserving a later valid image', () => {
    const { tracker, emit, attempt } = setup()
    attempt.beginSubmission(['1'])
    attempt.accept('own')
    tracker.recordCachedNodes('own', [])
    tracker.recordOutput('own', 1, null)
    tracker.recordOutput('own', 1, { images: 'not-an-array' })
    tracker.recordOutput('own', 1, {
      images: [null, { type: 'output', filename: 3 }, image],
    })
    expect(emit).not.toHaveBeenCalled()
    tracker.observeVisibleImage(image)
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'visible' }),
    )
  })

  it('preserves fresh ownership across the legacy mirror without qualifying cached output', () => {
    const { tracker, emit, attempt } = setup()
    attempt.beginSubmission(['1', '2'])
    attempt.accept('own')
    tracker.recordCachedNodes('own', [1])
    tracker.recordOutput('own', 1, { images: [image] })
    const mirror = { ...image }
    tracker.mirrorImageOrigins([image], [mirror])
    tracker.observeVisibleImage(mirror)
    expect(emit).not.toHaveBeenCalled()

    const fresh = { ...image }
    tracker.recordOutput('own', 2, { images: [fresh] })
    tracker.mirrorImageOrigins([fresh], [mirror])
    tracker.observeVisibleImage(mirror)
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'visible' }),
    )
  })

  it.for([
    { cached: [1], events: [] },
    {
      cached: [1, 2],
      events: [
        { phase: 'started' },
        { phase: 'resolved', outcome: 'cache_only' },
      ],
    },
  ])(
    'requires every submitted SaveImage node to be cached before resolving cache-only ($cached)',
    ({ cached, events }) => {
      const { tracker, emit, attempt } = setup()
      attempt.beginSubmission(['1', '2'])
      attempt.accept('own')
      tracker.recordCachedNodes('own', cached)
      expect(emit).not.toHaveBeenCalled()
      tracker.observeExecutionCompleted('own')
      expect(emit.mock.calls.map(([event]) => event)).toEqual(
        events.map((event) => expect.objectContaining(event)),
      )
    },
  )

  it.for(['execution_failed', 'cancelled'] as const)(
    'settles %s once and ignores later output',
    (outcome) => {
      const { tracker, emit, attempt } = setup()
      attempt.beginSubmission(['1'])
      attempt.accept('own')
      tracker.recordCachedNodes('own', [])
      tracker.recordOutput('own', 1, { images: [image] })
      tracker.observeFailure('own', outcome)
      tracker.observeVisibleImage(image)
      vi.advanceTimersByTime(120_000)
      expect(emit).toHaveBeenCalledTimes(2)
      expect(emit).toHaveBeenLastCalledWith(
        expect.objectContaining({ outcome }),
      )
    },
  )
})
