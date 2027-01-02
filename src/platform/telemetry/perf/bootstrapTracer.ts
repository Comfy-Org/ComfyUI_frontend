import { useTelemetry } from '@comfyorg/telemetry'
import { getDatadogRum } from '@comfyorg/telemetry/rumContext'
import { TelemetryEvents } from '@comfyorg/telemetry/types'
import type { BootstrapCompleteMetadata } from '@comfyorg/telemetry/types'

import { safeLocalStorage } from '@/base/storage/safeStorage'

import { perfMark, perfMeasureSinceOrigin, perfPoint } from './perfMark'
import type { PerfSpan } from './perfMark'

const BOOTSTRAP_WATCHDOG_MS = 30_000

const SAFE_ERROR_NAMES = new Set([
  'AggregateError',
  'DOMException',
  'Error',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'UnauthorizedError',
  'URIError',
])

function safeErrorName(error: unknown): string {
  try {
    if (!(error instanceof Error)) return typeof error
    const { name } = error
    return typeof name === 'string' && SAFE_ERROR_NAMES.has(name)
      ? name
      : 'Error'
  } catch {
    return 'uninspectable'
  }
}

function toRumTimingName(name: string): string {
  return name.replace(/\//g, '.')
}

const BOOTSTRAP_PHASES = {
  startup: [
    'entry-modules',
    'remote-config',
    'telemetry-init',
    'local-auth',
    'firebase-init',
    'router',
    'sentry-init',
  ],
  'auth-gate': [
    'initialized',
    'identity',
    'sign-in',
    'user-store',
    'needs-login',
  ],
  bootstrap: [
    'settings',
    'workflows',
    'i18n',
    'graph-view-chunk',
    'new-user',
    'extensions-load',
    'extensions-load-core',
    'extensions-load-custom',
    'deployment-pick',
    'sync-workflows',
    'extensions-init',
    'object-info',
    'extensions',
    'vue-node-defs',
    'extensions-setup',
    'workflow-restore',
  ],
} as const satisfies Record<string, readonly string[]>

type BootstrapPhaseNamespace = keyof typeof BOOTSTRAP_PHASES

type BootstrapSubphase<Namespace extends BootstrapPhaseNamespace> =
  (typeof BOOTSTRAP_PHASES)[Namespace][number]

export type BootstrapPhase = {
  [
    Namespace in BootstrapPhaseNamespace
  ]: `${Namespace}/${BootstrapSubphase<Namespace>}`
}[BootstrapPhaseNamespace]

function untracedMs(rows: BootstrapPhaseTiming[], totalMs: number): number {
  let tracedMs = 0
  let coveredUntil = 0
  for (const { startMs, durationMs } of rows) {
    const endMs = Math.min(startMs + durationMs, totalMs)
    tracedMs += Math.max(0, endMs - Math.max(startMs, coveredUntil))
    coveredUntil = Math.max(coveredUntil, endMs)
  }
  return totalMs - tracedMs
}

class HiddenTimeMeter {
  private _hiddenMs = 0
  private _hiddenSince: number | undefined
  private _listening = new AbortController()

  constructor() {
    if (typeof document === 'undefined') return
    const buffered = performance.getEntriesByType('visibility-state')
    if (buffered.length > 0) {
      for (const entry of buffered)
        this._record(entry.name === 'hidden', entry.startTime)
    } else if (document.visibilityState === 'hidden') {
      this._hiddenSince = 0
    }
    document.addEventListener(
      'visibilitychange',
      () =>
        this._record(document.visibilityState === 'hidden', performance.now()),
      { signal: this._listening.signal },
    )
  }

  private _record(hidden: boolean, atMs: number): void {
    if (hidden) {
      this._hiddenSince ??= atMs
    } else if (this._hiddenSince !== undefined) {
      this._hiddenMs += atMs - this._hiddenSince
      this._hiddenSince = undefined
    }
  }

  stop(): void {
    this._listening.abort()
  }

  hiddenMsUntil(nowMs: number): number {
    const open = this._hiddenSince === undefined ? 0 : nowMs - this._hiddenSince
    return Math.round(this._hiddenMs + Math.max(0, open))
  }
}

export interface BootstrapPhaseTiming {
  name: BootstrapPhase
  startMs: number
  durationMs: number
}

export class BootstrapTracer {
  private _spans = new Map<BootstrapPhase, PerfSpan>()
  private _timings: BootstrapPhaseTiming[] = []
  private _completed = false
  private _outcome: 'completed' | 'failed' | undefined
  private _timeoutReported = false
  private _watchdog: ReturnType<typeof setTimeout> | undefined
  private _hidden = new HiddenTimeMeter()
  private _failurePhases = new Map<unknown, BootstrapPhase>()

  startPhase(phase: BootstrapPhase): { stop: () => number } {
    if (this._spans.has(phase)) {
      return { stop: () => 0 }
    }
    this._spans.set(phase, perfMark(phase))
    return { stop: () => this._stopPhase(phase) }
  }

  private _stopPhase(phase: BootstrapPhase): number {
    const span = this._spans.get(phase)
    if (!span) return 0
    this._spans.delete(phase)
    const durationMs = span.stop()
    this._publishRumTiming(phase)
    this._timings.push({
      name: phase,
      startMs: Math.round(span.startMs),
      durationMs: Math.round(durationMs),
    })
    return durationMs
  }

  async settle<T>(phase: BootstrapPhase, work: () => Promise<T>): Promise<T> {
    const span = this.startPhase(phase)
    try {
      return await work()
    } catch (error) {
      if (!this._completed && !this._failurePhases.has(error)) {
        this._failurePhases.set(error, phase)
      }
      throw error
    } finally {
      span.stop()
    }
  }

  noteFailure(phase: BootstrapPhase, error: unknown): void {
    if (!this._completed && !this._failurePhases.has(error)) {
      this._failurePhases.set(error, phase)
    }
  }

  recordSinceTimeOrigin(phase: BootstrapPhase): void {
    const durationMs = perfMeasureSinceOrigin(phase)
    this._publishRumTiming(phase)
    this._timings.push({
      name: phase,
      startMs: 0,
      durationMs: Math.round(durationMs),
    })
  }

  milestone(name: string): void {
    const milestoneName = `bootstrap/milestone/${name}`
    perfPoint(milestoneName)
    this._publishRumTiming(milestoneName)
  }

  private _publishRumTiming(name: string): void {
    getDatadogRum()?.addTiming(toRumTimingName(name))
  }

  summary(): BootstrapPhaseTiming[] {
    return [...this._timings].sort((a, b) => a.startMs - b.startMs)
  }

  get outcome(): 'completed' | 'failed' | 'timed_out' | 'pending' {
    return this._outcome ?? (this._timeoutReported ? 'timed_out' : 'pending')
  }

  complete(
    outcome: 'completed' | 'failed' = 'completed',
    terminal?: { error: unknown },
  ): void {
    if (this._completed) return
    this._completed = true
    this._outcome = outcome
    clearTimeout(this._watchdog)
    const failure =
      outcome === 'failed' ? this._failureCause(terminal) : undefined
    this._failurePhases = new Map()
    for (const phase of Array.from(this._spans.keys())) this._stopPhase(phase)
    this._report(outcome, undefined, failure)
    this._hidden.stop()
  }

  private _failureCause(
    terminal: { error: unknown } | undefined,
  ): Pick<BootstrapCompleteMetadata, 'failure_phase' | 'failure_error'> {
    const newestOpen = Array.from(this._spans.keys()).at(-1)
    if (terminal) {
      return {
        failure_phase:
          this._failurePhases.get(terminal.error) ?? newestOpen ?? 'untraced',
        failure_error: safeErrorName(terminal.error),
      }
    }
    const first = this._failurePhases.entries().next().value
    if (first) {
      const [error, phase] = first
      return {
        failure_phase: phase,
        failure_error: safeErrorName(error),
      }
    }
    return { failure_phase: newestOpen ?? 'untraced' }
  }

  armWatchdog(deadlineMs = BOOTSTRAP_WATCHDOG_MS): void {
    clearTimeout(this._watchdog)
    if (this._completed || this._timeoutReported) return
    this._watchdog = setTimeout(() => {
      if (this._completed || this._timeoutReported) return
      this._timeoutReported = true
      this._report('timed_out', [...this._spans.keys()])
    }, deadlineMs)
  }

  suspendWatchdog(): void {
    clearTimeout(this._watchdog)
    this._watchdog = undefined
  }

  resumeWatchdog(): void {
    if (!this._completed && this._watchdog === undefined) this.armWatchdog()
  }

  private _report(
    outcome: BootstrapCompleteMetadata['outcome'],
    pending?: BootstrapPhase[],
    failure?: Pick<
      BootstrapCompleteMetadata,
      'failure_phase' | 'failure_error'
    >,
  ): void {
    try {
      const totalMs = Math.round(performance.now())
      const rows = this.summary()
      const hiddenMs = Math.min(this._hidden.hiddenMsUntil(totalMs), totalMs)
      const metadata: BootstrapCompleteMetadata = {
        total_ms: totalMs,
        outcome,
        phase_count: rows.length,
        untraced_ms: untracedMs(rows, totalMs),
        hidden_ms: hiddenMs,
        visible_ms: totalMs - hiddenMs,
        phases: Object.fromEntries(rows.map((r) => [r.name, r.durationMs])),
        ...(pending?.length ? { pending } : {}),
        ...failure,
      }
      getDatadogRum()?.addAction(TelemetryEvents.BOOTSTRAP_COMPLETE, metadata)
      useTelemetry()?.trackBootstrapComplete(metadata)
      if (outcome === 'completed') getDatadogRum()?.setViewLoadingTime()
      this._logSummary(rows, totalMs)
    } catch {
      return
    }
  }

  private _logSummary(rows: BootstrapPhaseTiming[], totalMs: number): void {
    if (
      !import.meta.env.DEV &&
      safeLocalStorage.getItem('DEBUG_PERF') !== 'true'
    )
      return
    if (rows.length === 0) return
    console.warn(
      '[Bootstrap] Startup trace\n' +
        rows
          .map((r) => `  ${r.startMs}ms  ${r.name}: ${r.durationMs}ms`)
          .join('\n') +
        `\n  Total wall-clock: ${totalMs}ms` +
        `\n  Untraced: ${untracedMs(rows, totalMs)}ms`,
    )
  }
}

export const bootstrapTracer = new BootstrapTracer()
