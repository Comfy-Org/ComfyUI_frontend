import { UnauthorizedError } from '@comfyorg/api-client/ComfyApi'
import { useTelemetry as sharedUseTelemetry } from '@comfyorg/telemetry'
import { TelemetryEvents } from '@comfyorg/telemetry/types'
import type { DatadogRum } from '@datadog/browser-rum'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { BootstrapTracer } from './bootstrapTracer'

const {
  addAction,
  addDurationVital,
  addTiming,
  rumInstalled,
  setViewLoadingTime,
} = vi.hoisted(() => ({
  addAction: vi.fn(),
  addDurationVital: vi.fn(),
  addTiming: vi.fn(),
  rumInstalled: { value: true },
  setViewLoadingTime: vi.fn(),
}))

vi.mock(import('@comfyorg/telemetry/rumContext'), () => ({
  getDatadogRum: () =>
    rumInstalled.value
      ? fromPartial<DatadogRum>({
          addAction,
          addDurationVital,
          addTiming,
          setViewLoadingTime,
        })
      : undefined,
}))
vi.mock(import('@comfyorg/telemetry'))

describe('bootstrapTracer', () => {
  beforeEach(() => {
    rumInstalled.value = true
    const telemetry = sharedUseTelemetry()
    if (!telemetry) throw new Error('Expected telemetry mock')
    vi.mocked(sharedUseTelemetry).mockReturnValue(telemetry)
  })

  it('records a phase under its own name, not a doubled prefix', async () => {
    const tracer = new BootstrapTracer()

    await tracer.settle('bootstrap/object-info', () => Promise.resolve('defs'))

    expect(tracer.summary().map((r) => r.name)).toEqual([
      'bootstrap/object-info',
    ])
    expect(addTiming).toHaveBeenCalledExactlyOnceWith('bootstrap.object-info')
  })

  it('records extension loading subphases inside the aggregate load phase', async () => {
    const tracer = new BootstrapTracer()
    // happy-dom reports a constant performance.measure() duration, so
    // containment is read from mark order rather than from durations.
    const mark = vi.spyOn(performance, 'mark')

    await tracer.settle('bootstrap/extensions-load', async () => {
      await vi.advanceTimersByTimeAsync(5)
      await tracer.settle('bootstrap/extensions-load-core', () =>
        vi.advanceTimersByTimeAsync(40),
      )
      await tracer.settle('bootstrap/extensions-load-custom', () =>
        vi.advanceTimersByTimeAsync(7),
      )
    })

    expect(mark.mock.calls.map(([name]) => name)).toEqual([
      'bootstrap/extensions-load:start',
      'bootstrap/extensions-load-core:start',
      'bootstrap/extensions-load-core:end',
      'bootstrap/extensions-load-custom:start',
      'bootstrap/extensions-load-custom:end',
      'bootstrap/extensions-load:end',
    ])

    const rows = tracer.summary()
    expect(rows.map((r) => r.name)).toEqual([
      'bootstrap/extensions-load',
      'bootstrap/extensions-load-core',
      'bootstrap/extensions-load-custom',
    ])
    expect(rows.map((r) => r.startMs)).toEqual([0, 5, 45])
    expect(addTiming).toHaveBeenCalledWith('bootstrap.extensions-load-core')
    expect(addTiming).toHaveBeenCalledWith('bootstrap.extensions-load-custom')
  })

  it('publishes milestones under RUM-safe timing names', () => {
    new BootstrapTracer().milestone('stores-ready')

    expect(addTiming).toHaveBeenCalledExactlyOnceWith(
      'bootstrap.milestone.stores-ready',
    )
  })

  it('records a phase whose work rejects and rethrows', async () => {
    const tracer = new BootstrapTracer()

    await expect(
      tracer.settle('bootstrap/settings', () =>
        Promise.reject(new Error('settings failed')),
      ),
    ).rejects.toThrow('settings failed')

    expect(tracer.summary().map((r) => r.name)).toEqual(['bootstrap/settings'])
  })

  it('reports one event covering phases that finish after the store loads', async () => {
    const telemetry = sharedUseTelemetry()
    assert.exists(telemetry, 'Expected telemetry mock')
    const tracer = new BootstrapTracer()

    await tracer.settle('bootstrap/settings', () => Promise.resolve())
    await tracer.settle('bootstrap/object-info', () => Promise.resolve())
    await tracer.settle('bootstrap/extensions-setup', () => Promise.resolve())
    tracer.complete()

    expect(telemetry.trackBootstrapComplete).toHaveBeenCalledOnce()
    const metadata = vi.mocked(telemetry.trackBootstrapComplete).mock
      .calls[0][0]
    expect(metadata.outcome).toBe('completed')
    expect(metadata.phase_count).toBe(3)
    expect(Object.keys(metadata.phases)).toEqual([
      'bootstrap/settings',
      'bootstrap/object-info',
      'bootstrap/extensions-setup',
    ])
    expect(metadata.total_ms).toBeGreaterThanOrEqual(0)
    expect(addAction).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.BOOTSTRAP_COMPLETE,
      metadata,
    )
    expect(setViewLoadingTime).toHaveBeenCalledOnce()
  })

  it('reports the wall-clock time no phase covers, counting overlaps once', async () => {
    const telemetry = sharedUseTelemetry()
    assert.exists(telemetry, 'Expected telemetry mock')
    const tracer = new BootstrapTracer()

    await vi.advanceTimersByTimeAsync(10)
    tracer.recordSinceTimeOrigin('startup/entry-modules')
    const settings = tracer.startPhase('bootstrap/settings')
    await vi.advanceTimersByTimeAsync(50)
    const workflows = tracer.startPhase('bootstrap/workflows')
    await vi.advanceTimersByTimeAsync(50)
    settings.stop()
    await vi.advanceTimersByTimeAsync(50)
    workflows.stop()
    await vi.advanceTimersByTimeAsync(40)
    tracer.complete()

    const metadata = vi.mocked(telemetry.trackBootstrapComplete).mock
      .calls[0][0]
    expect(metadata).toMatchObject({
      total_ms: 200,
      untraced_ms: 40,
      phases: {
        'startup/entry-modules': 10,
        'bootstrap/settings': 100,
        'bootstrap/workflows': 100,
      },
    })
  })

  it('reports how long the tab was hidden during startup', async () => {
    const telemetry = sharedUseTelemetry()
    assert.exists(telemetry, 'Expected telemetry mock')
    const visibility = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('visible')
    const setVisibility = (state: DocumentVisibilityState) => {
      visibility.mockReturnValue(state)
      document.dispatchEvent(new Event('visibilitychange'))
    }
    const tracer = new BootstrapTracer()

    await vi.advanceTimersByTimeAsync(30)
    setVisibility('hidden')
    await vi.advanceTimersByTimeAsync(120)
    setVisibility('visible')
    await vi.advanceTimersByTimeAsync(20)
    setVisibility('hidden')
    await vi.advanceTimersByTimeAsync(30)
    tracer.complete()
    visibility.mockRestore()

    const metadata = vi.mocked(telemetry.trackBootstrapComplete).mock
      .calls[0][0]
    expect(metadata).toMatchObject({
      total_ms: 200,
      hidden_ms: 150,
      visible_ms: 50,
    })
  })

  it('counts time before the tracer existed as hidden when startup began hidden', async () => {
    const telemetry = sharedUseTelemetry()
    assert.exists(telemetry, 'Expected telemetry mock')
    await vi.advanceTimersByTimeAsync(40)
    const visibility = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('hidden')
    const tracer = new BootstrapTracer()

    await vi.advanceTimersByTimeAsync(60)
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(100)
    tracer.complete()
    visibility.mockRestore()

    const metadata = vi.mocked(telemetry.trackBootstrapComplete).mock
      .calls[0][0]
    expect(metadata).toMatchObject({
      total_ms: 200,
      hidden_ms: 100,
      visible_ms: 100,
    })
  })

  it('reads visibility changes from before the tracer existed when the browser buffers them', async () => {
    const telemetry = sharedUseTelemetry()
    assert.exists(telemetry, 'Expected telemetry mock')
    await vi.advanceTimersByTimeAsync(100)
    const entries = vi
      .spyOn(performance, 'getEntriesByType')
      .mockImplementation((type) =>
        type === 'visibility-state'
          ? [
              fromPartial<PerformanceEntry>({ name: 'hidden', startTime: 0 }),
              fromPartial<PerformanceEntry>({ name: 'visible', startTime: 70 }),
            ]
          : [],
      )
    const tracer = new BootstrapTracer()
    entries.mockRestore()

    await vi.advanceTimersByTimeAsync(100)
    tracer.complete()

    const metadata = vi.mocked(telemetry.trackBootstrapComplete).mock
      .calls[0][0]
    expect(metadata).toMatchObject({
      total_ms: 200,
      hidden_ms: 70,
      visible_ms: 130,
    })
  })

  it('reports visible time for a timed-out startup that is still hidden', async () => {
    const telemetry = sharedUseTelemetry()
    assert.exists(telemetry)
    const visibility = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('visible')
    const tracer = new BootstrapTracer()
    tracer.armWatchdog(300)

    await vi.advanceTimersByTimeAsync(100)
    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(200)
    visibility.mockRestore()

    const metadata = vi.mocked(telemetry.trackBootstrapComplete).mock
      .calls[0][0]
    expect(metadata).toMatchObject({
      outcome: 'timed_out',
      total_ms: 300,
      hidden_ms: 200,
      visible_ms: 100,
    })
  })

  it('reports a failed startup, closing phases still open', () => {
    const telemetry = sharedUseTelemetry()
    assert.exists(telemetry, 'Expected telemetry mock')
    const tracer = new BootstrapTracer()

    tracer.startPhase('bootstrap/object-info')
    tracer.complete('failed')

    const metadata = vi.mocked(telemetry.trackBootstrapComplete).mock
      .calls[0][0]
    expect(metadata.outcome).toBe('failed')
    expect(metadata.failure_phase).toBe('bootstrap/object-info')
    expect(metadata).not.toHaveProperty('failure_error')
    expect(Object.keys(metadata.phases)).toEqual(['bootstrap/object-info'])
    expect(addAction).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.BOOTSTRAP_COMPLETE,
      metadata,
    )
    expect(setViewLoadingTime).not.toHaveBeenCalled()
  })

  it('names the innermost phase whose work rejected when startup fails', async () => {
    const tracer = new BootstrapTracer()

    await expect(
      tracer.settle('bootstrap/extensions-load', () =>
        tracer.settle('bootstrap/extensions-load-custom', () =>
          Promise.reject(new UnauthorizedError('secret detail')),
        ),
      ),
    ).rejects.toThrow('secret detail')
    tracer.complete('failed')

    const [, metadata] = addAction.mock.calls[0]
    expect(metadata).toMatchObject({
      outcome: 'failed',
      failure_phase: 'bootstrap/extensions-load-custom',
      failure_error: 'Error',
    })
    expect(
      JSON.stringify(metadata),
      'error messages can carry user data and must never reach RUM',
    ).not.toContain('secret detail')
  })

  it('keeps the first rejection when a sibling phase rejects differently afterward', async () => {
    const tracer = new BootstrapTracer()
    const first = new RangeError('core failed')
    const second = new TypeError('custom failed')

    const core = tracer.settle('bootstrap/extensions-load-core', () =>
      Promise.reject(first),
    )
    await expect(core).rejects.toBe(first)

    const custom = tracer.settle('bootstrap/extensions-load-custom', () =>
      Promise.reject(second),
    )
    await expect(custom).rejects.toBe(second)

    tracer.complete('failed', { error: first })

    const [, metadata] = addAction.mock.calls[0]
    expect(metadata).toMatchObject({
      failure_phase: 'bootstrap/extensions-load-core',
      failure_error: 'RangeError',
    })
  })

  it('attributes a failure reported as data instead of a rejection', () => {
    const tracer = new BootstrapTracer()
    const error = new TypeError('settings fetch failed')

    tracer.noteFailure('bootstrap/settings', error)
    tracer.complete('failed', { error })

    const [, metadata] = addAction.mock.calls[0]
    expect(metadata).toMatchObject({
      failure_phase: 'bootstrap/settings',
      failure_error: 'TypeError',
    })
  })

  it('does not let a noted failure override an earlier settled rejection', async () => {
    const tracer = new BootstrapTracer()
    const rejection = new RangeError('bad defs')

    await expect(
      tracer.settle('bootstrap/object-info', () => Promise.reject(rejection)),
    ).rejects.toBe(rejection)

    tracer.noteFailure('bootstrap/settings', new TypeError('ignored'))
    tracer.complete('failed', { error: rejection })

    const [, metadata] = addAction.mock.calls[0]
    expect(metadata).toMatchObject({
      failure_phase: 'bootstrap/object-info',
      failure_error: 'RangeError',
    })
  })

  it('reports an unrecognized error name as Error', async () => {
    const tracer = new BootstrapTracer()
    const error = new Error('boom')
    error.name = 'Alice'

    await expect(
      tracer.settle('bootstrap/settings', () => Promise.reject(error)),
    ).rejects.toThrow('boom')
    tracer.complete('failed')

    const [, metadata] = addAction.mock.calls[0]
    expect(metadata).toMatchObject({
      failure_phase: 'bootstrap/settings',
      failure_error: 'Error',
    })
  })

  it('records a phase that rejected with undefined', async () => {
    const tracer = new BootstrapTracer()

    await expect(
      tracer.settle('bootstrap/workflows', () => Promise.reject(undefined)),
    ).rejects.toBeUndefined()
    tracer.complete('failed')

    const [, metadata] = addAction.mock.calls[0]
    expect(metadata).toMatchObject({
      failure_phase: 'bootstrap/workflows',
      failure_error: 'undefined',
    })
  })

  it('does not blame a handled rejection for a later, different terminal error', async () => {
    const tracer = new BootstrapTracer()

    await expect(
      tracer.settle('bootstrap/new-user', () =>
        Promise.reject(new Error('handled by the caller')),
      ),
    ).rejects.toThrow()
    tracer.complete('failed', { error: new TypeError('no canvas') })

    const [, metadata] = addAction.mock.calls[0]
    expect(metadata).toMatchObject({
      failure_phase: 'untraced',
      failure_error: 'TypeError',
    })
  })

  it('keeps a later phase failure after an earlier, different failure was recorded', async () => {
    const tracer = new BootstrapTracer()
    const earlier = new Error('handled by the caller')
    const terminal = new TypeError('workflow restore failed')

    await expect(
      tracer.settle('bootstrap/new-user', () => Promise.reject(earlier)),
    ).rejects.toBe(earlier)
    await expect(
      tracer.settle('bootstrap/workflow-restore', () =>
        Promise.reject(terminal),
      ),
    ).rejects.toBe(terminal)

    tracer.complete('failed', { error: terminal })

    const [, metadata] = addAction.mock.calls[0]
    expect(metadata).toMatchObject({
      failure_phase: 'bootstrap/workflow-restore',
      failure_error: 'TypeError',
    })
  })

  it('keeps the rejecting phase when the terminal error is that rejection', async () => {
    const tracer = new BootstrapTracer()
    const error = new RangeError('bad defs')

    await expect(
      tracer.settle('bootstrap/object-info', () => Promise.reject(error)),
    ).rejects.toBe(error)
    tracer.complete('failed', { error })

    const [, metadata] = addAction.mock.calls[0]
    expect(metadata).toMatchObject({
      failure_phase: 'bootstrap/object-info',
      failure_error: 'RangeError',
    })
  })

  it('reports uninspectable when reading the error name throws', () => {
    const tracer = new BootstrapTracer()
    const error = new Error('x')
    Object.defineProperty(error, 'name', {
      get() {
        throw new Error('getter')
      },
    })

    tracer.complete('failed', { error })

    const [, metadata] = addAction.mock.calls[0]
    expect(metadata).toMatchObject({ failure_error: 'uninspectable' })
    expect(tracer.outcome).toBe('failed')
  })

  it('reports uninspectable when a revoked error proxy cannot be classified', () => {
    const tracer = new BootstrapTracer()
    const { proxy, revoke } = Proxy.revocable(new Error('x'), {})
    revoke()

    expect(() => tracer.complete('failed', { error: proxy })).not.toThrow()

    const [, metadata] = addAction.mock.calls[0]
    expect(metadata).toMatchObject({ failure_error: 'uninspectable' })
    expect(tracer.outcome).toBe('failed')
  })

  it('reports a failure outside every phase as untraced', () => {
    const tracer = new BootstrapTracer()

    tracer.complete('failed')

    const [, metadata] = addAction.mock.calls[0]
    expect(metadata).toMatchObject({
      outcome: 'failed',
      failure_phase: 'untraced',
    })
  })

  it('adds no failure fields to a completed startup', async () => {
    const tracer = new BootstrapTracer()

    await expect(
      tracer.settle('bootstrap/new-user', () =>
        Promise.reject(new Error('handled by the caller')),
      ),
    ).rejects.toThrow()
    tracer.complete()

    const [, metadata] = addAction.mock.calls[0]
    expect(metadata).not.toHaveProperty('failure_phase')
    expect(metadata).not.toHaveProperty('failure_error')
  })

  it('still rethrows a phase rejection that settles after startup completed', async () => {
    const tracer = new BootstrapTracer()
    tracer.complete('failed', { error: new Error('settings failed') })
    addAction.mockClear()

    const lateRejection = new Error('workflows rejected after completion')
    await expect(
      tracer.settle('bootstrap/workflows', () => Promise.reject(lateRejection)),
    ).rejects.toBe(lateRejection)
    tracer.noteFailure('bootstrap/i18n', new Error('also late'))

    tracer.complete('failed', { error: lateRejection })
    expect(addAction).not.toHaveBeenCalled()
  })

  it('exposes the startup outcome once it is known', () => {
    const tracer = new BootstrapTracer()
    const before = tracer.outcome

    tracer.complete('failed')
    tracer.complete()

    expect([before, tracer.outcome]).toEqual(['pending', 'failed'])
  })

  it('exposes a timed-out startup as timed out, not pending', async () => {
    const tracer = new BootstrapTracer()

    tracer.armWatchdog(30_000)
    await vi.advanceTimersByTimeAsync(30_000)

    expect(tracer.outcome).toBe('timed_out')
  })

  it('reports only once', () => {
    const telemetry = sharedUseTelemetry()
    assert.exists(telemetry, 'Expected telemetry mock')
    const tracer = new BootstrapTracer()

    tracer.complete()
    tracer.complete('failed')

    expect(telemetry.trackBootstrapComplete).toHaveBeenCalledOnce()
  })

  it('reports a startup still running at the watchdog deadline', async () => {
    const telemetry = sharedUseTelemetry()
    assert.exists(telemetry, 'Expected telemetry mock')
    const tracer = new BootstrapTracer()

    await tracer.settle('startup/remote-config', () => Promise.resolve())
    tracer.startPhase('auth-gate/user-store')
    tracer.armWatchdog(30_000)
    await vi.advanceTimersByTimeAsync(30_000)

    const metadata = vi.mocked(telemetry.trackBootstrapComplete).mock
      .calls[0][0]
    expect(metadata.outcome).toBe('timed_out')
    expect(metadata.pending).toEqual(['auth-gate/user-store'])
    expect(Object.keys(metadata.phases)).toEqual(['startup/remote-config'])
    expect(setViewLoadingTime).not.toHaveBeenCalled()
  })

  it('reaches Datadog directly when the registry does not exist yet', async () => {
    const telemetry = sharedUseTelemetry()
    assert.exists(telemetry, 'Expected telemetry mock')
    vi.mocked(sharedUseTelemetry).mockReturnValueOnce(null)
    const tracer = new BootstrapTracer()

    tracer.startPhase('startup/remote-config')
    tracer.armWatchdog(30_000)
    await vi.advanceTimersByTimeAsync(30_000)

    expect(addAction.mock.calls).toMatchObject([
      [
        TelemetryEvents.BOOTSTRAP_COMPLETE,
        { outcome: 'timed_out', pending: ['startup/remote-config'] },
      ],
    ])
    expect(telemetry.trackBootstrapComplete).not.toHaveBeenCalled()
    expect(setViewLoadingTime).not.toHaveBeenCalled()
  })

  it('reaches Datadog directly for a terminal outcome with no registry', () => {
    const telemetry = sharedUseTelemetry()
    assert.exists(telemetry, 'Expected telemetry mock')
    vi.mocked(sharedUseTelemetry).mockReturnValue(null)

    new BootstrapTracer().complete()
    new BootstrapTracer().complete('failed')

    expect(addAction.mock.calls).toMatchObject([
      [TelemetryEvents.BOOTSTRAP_COMPLETE, { outcome: 'completed' }],
      [TelemetryEvents.BOOTSTRAP_COMPLETE, { outcome: 'failed' }],
    ])
    expect(telemetry.trackBootstrapComplete).not.toHaveBeenCalled()
    expect(setViewLoadingTime).toHaveBeenCalledOnce()
  })

  it('publishes nothing to RUM when the SDK is not installed', async () => {
    rumInstalled.value = false
    const tracer = new BootstrapTracer()

    await tracer.settle('bootstrap/settings', () => Promise.resolve())
    tracer.complete()

    expect(addTiming).not.toHaveBeenCalled()
    expect(addAction).not.toHaveBeenCalled()
    expect(setViewLoadingTime).not.toHaveBeenCalled()
  })

  it.for([
    [0, '0', 'parallel'],
    [1, '1-5', 'deadline'],
    [5, '1-5', 'deadline'],
    [6, '6-20', 'deadline'],
    [20, '6-20', 'deadline'],
    [21, '21+', 'deadline'],
  ] as const)(
    'buckets %i filtered scripts on timeout and completion',
    async ([count, bucket, mode]) => {
      const telemetry = sharedUseTelemetry()
      assert.exists(telemetry)
      const tracer = new BootstrapTracer()
      tracer.recordCustomLoad(mode, count, new AbortController().signal)
      tracer.armWatchdog(30_000)
      await vi.advanceTimersByTimeAsync(30_000)
      tracer.complete()

      expect(
        vi
          .mocked(telemetry.trackBootstrapComplete)
          .mock.calls.map(([row]) => [
            row.outcome,
            row.custom_load_mode,
            row.custom_script_count_bucket,
          ]),
      ).toEqual([
        ['timed_out', mode, bucket],
        ['completed', mode, bucket],
      ])
    },
  )

  it('ignores a custom-load selection from a superseded editor', () => {
    const telemetry = sharedUseTelemetry()
    assert.exists(telemetry)
    const tracer = new BootstrapTracer()
    const staleEditor = new AbortController()

    tracer.recordCustomLoad('parallel', 1, new AbortController().signal)
    staleEditor.abort()
    tracer.recordCustomLoad('deadline', 21, staleEditor.signal)
    tracer.complete()

    expect(telemetry.trackBootstrapComplete).toHaveBeenCalledWith(
      expect.objectContaining({
        custom_load_mode: 'parallel',
        custom_script_count_bucket: '1-5',
      }),
    )
  })

  it('drops an accepted selection when its editor is later superseded', () => {
    const telemetry = sharedUseTelemetry()
    assert.exists(telemetry)
    const tracer = new BootstrapTracer()
    const staleEditor = new AbortController()

    tracer.recordCustomLoad('deadline', 21, staleEditor.signal)
    staleEditor.abort()
    tracer.complete()

    expect(telemetry.trackBootstrapComplete).toHaveBeenCalledWith(
      expect.not.objectContaining({
        custom_load_mode: expect.anything(),
        custom_script_count_bucket: expect.anything(),
      }),
    )
  })

  it('still reports the terminal row after a watchdog row', async () => {
    const telemetry = sharedUseTelemetry()
    assert.exists(telemetry, 'Expected telemetry mock')
    const tracer = new BootstrapTracer()

    tracer.startPhase('auth-gate/user-store')
    tracer.armWatchdog(30_000)
    await vi.advanceTimersByTimeAsync(30_000)
    tracer.complete()

    expect(telemetry.trackBootstrapComplete).toHaveBeenCalledTimes(2)
    expect(
      vi
        .mocked(telemetry.trackBootstrapComplete)
        .mock.calls.map(([metadata]) => metadata.outcome),
    ).toEqual(['timed_out', 'completed'])
    expect(tracer.outcome).toBe('completed')
  })

  it('suspends cancellation reporting and lets a replacement complete', async () => {
    const tracer = new BootstrapTracer()
    tracer.armWatchdog()
    tracer.suspendWatchdog()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(addAction).not.toHaveBeenCalled()

    tracer.resumeWatchdog()
    tracer.complete()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(addAction).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.BOOTSTRAP_COMPLETE,
      expect.objectContaining({ outcome: 'completed' }),
    )
  })

  it('reports a stalled replacement after cancellation', async () => {
    const tracer = new BootstrapTracer()
    tracer.armWatchdog()
    tracer.suspendWatchdog()
    tracer.resumeWatchdog()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(addAction).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.BOOTSTRAP_COMPLETE,
      expect.objectContaining({ outcome: 'timed_out' }),
    )
  })

  it('reports only one timeout across suspended replacement editors', async () => {
    const tracer = new BootstrapTracer()
    tracer.armWatchdog()
    await vi.advanceTimersByTimeAsync(30_000)
    tracer.suspendWatchdog()
    tracer.resumeWatchdog()
    await vi.advanceTimersByTimeAsync(30_000)
    tracer.suspendWatchdog()
    tracer.resumeWatchdog()
    await vi.advanceTimersByTimeAsync(30_000)
    tracer.complete()

    expect(
      addAction.mock.calls.map(([, metadata]) => metadata.outcome),
    ).toEqual(['timed_out', 'completed'])
  })

  it('does not report another timeout when explicitly rearmed', async () => {
    const tracer = new BootstrapTracer()
    tracer.armWatchdog()
    await vi.advanceTimersByTimeAsync(30_000)
    tracer.armWatchdog()
    await vi.advanceTimersByTimeAsync(30_000)
    tracer.complete('failed')

    expect(
      addAction.mock.calls.map(([, metadata]) => metadata.outcome),
    ).toEqual(['timed_out', 'failed'])
  })

  it('keeps the original watchdog deadline when already active', async () => {
    const tracer = new BootstrapTracer()
    tracer.armWatchdog()
    await vi.advanceTimersByTimeAsync(20_000)
    tracer.resumeWatchdog()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(addAction).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.BOOTSTRAP_COMPLETE,
      expect.objectContaining({ outcome: 'timed_out' }),
    )
  })

  it('does not report a watchdog row once startup has completed', async () => {
    const telemetry = sharedUseTelemetry()
    assert.exists(telemetry, 'Expected telemetry mock')
    const tracer = new BootstrapTracer()

    tracer.armWatchdog(30_000)
    tracer.complete()
    await vi.advanceTimersByTimeAsync(30_000)

    expect(telemetry.trackBootstrapComplete).toHaveBeenCalledOnce()
  })

  describe('workflow loads after startup', () => {
    const loadTaking = (ms: number, loaded: number | false) => async () => {
      await vi.advanceTimersByTimeAsync(ms)
      return loaded
    }
    const describeLoad = (loaded: number | false) =>
      loaded === false
        ? { outcome: 'skipped' as const }
        : { outcome: 'loaded' as const, node_count: loaded }

    it('reports a load as a workflow_load vital from when it started, with its node count', async () => {
      const tracer = new BootstrapTracer()
      tracer.complete()
      await vi.advanceTimersByTimeAsync(100)

      await expect(
        tracer.traceWorkflowVital(
          'workflow_load',
          loadTaking(250, 1200),
          describeLoad,
        ),
      ).resolves.toBe(1200)

      expect(addDurationVital).toHaveBeenCalledExactlyOnceWith(
        'workflow_load',
        expect.objectContaining({
          startTime: performance.timeOrigin + 100,
          context: { outcome: 'loaded', node_count: 1200 },
        }),
      )
    })

    it('reports a skipped load as skipped', async () => {
      const tracer = new BootstrapTracer()
      tracer.complete()

      await tracer.traceWorkflowVital(
        'workflow_load',
        loadTaking(5, false),
        describeLoad,
      )

      expect(addDurationVital).toHaveBeenCalledExactlyOnceWith(
        'workflow_load',
        expect.objectContaining({ context: { outcome: 'skipped' } }),
      )
    })

    it('reports a rejected load as failed and rethrows', async () => {
      const tracer = new BootstrapTracer()
      tracer.complete()
      const error = new Error('configure failed')

      await expect(
        tracer.traceWorkflowVital(
          'workflow_load',
          () => Promise.reject(error),
          describeLoad,
        ),
      ).rejects.toBe(error)

      expect(addDurationVital).toHaveBeenCalledExactlyOnceWith(
        'workflow_load',
        expect.objectContaining({ context: { outcome: 'failed' } }),
      )
    })

    it('leaves loads during startup to the workflow-restore phase', async () => {
      const tracer = new BootstrapTracer()

      await tracer.traceWorkflowVital(
        'workflow_load',
        loadTaking(5, 3),
        describeLoad,
      )

      expect(addDurationVital).not.toHaveBeenCalled()
      expect(tracer.summary()).toEqual([])
    })

    it('returns the load result when reporting it throws', async () => {
      addDurationVital.mockImplementationOnce(() => {
        throw new Error('rum failed')
      })
      const tracer = new BootstrapTracer()
      tracer.complete()

      await expect(
        tracer.traceWorkflowVital(
          'workflow_load',
          loadTaking(5, 3),
          describeLoad,
        ),
      ).resolves.toBe(3)
    })
  })
})
