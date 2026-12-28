import { safeLocalStorage } from '@comfyorg/shared-frontend-utils/safeStorage'
/**
 * Structured performance tracing for the app startup/bootstrap sequence.
 *
 * Each phase maps to one of the known bottlenecks from profiling:
 *
 *   Phase                          | Typical range (cloud, Lighthouse)
 *   ───────────────────────────────┼──────────────────────────────────
 *   startup/entry-modules          | variable  (time origin → bootstrap(): HTML + static imports)
 *   startup/remote-config          | ~0–0.5 s  (pre-Firebase, blocking)
 *   startup/telemetry-init         | ~0–0.3 s
 *   startup/local-auth             | non-cloud (local web or desktop host session)
 *   startup/firebase-init          | ~0–0.1 s
 *   startup/router                 | ~0 s      (route table; cloud routes import)
 *   startup/sentry-init            | ~0–0.1 s
 *   auth-gate/initialized          | variable  (Firebase session restore + timeout/retry)
 *   auth-gate/user-store           | ~0–2.5 s  (GET /api/user/*)
 *   auth-gate/needs-login          | ~0 s      (computed resolution)
 *   bootstrap/settings             | ~0.2 s    (parallel, non-blocking)
 *   bootstrap/workflows            | ~0.3 s    (parallel, non-blocking)
 *   bootstrap/i18n                 | parallel  (custom node translations)
 *   bootstrap/graph-view-chunk     | variable  (lazy GraphView route import)
 *   bootstrap/new-user             | ~0 s      (new-user defaults)
 *   bootstrap/extensions-load      | ~0.5 s    (fetch + import /extensions JS)
 *     ├ extensions-load-core       | subset    (core entry-point import)
 *     └ extensions-load-custom     | subset    (backend-provided extension imports)
 *   bootstrap/deployment-pick      | cloud     (deployment lookup)
 *   bootstrap/sync-workflows       | ~0 s      (workflow store sync)
 *   bootstrap/extensions-init      | ~0.3 s    (extension.init() hooks)
 *   bootstrap/object-info          | ~0.7 s    (GET /api/object_info)
 *   bootstrap/extensions           | ~0.5 s    (addCustomNodeDefs + registerCustomNodes)
 *   bootstrap/vue-node-defs        | ~0.1 s    (node def store update)
 *   bootstrap/extensions-setup     | ~0.5 s    (extension.setup() hooks)
 *   bootstrap/workflow-restore     | ~0.3 s    (initial workflow, tabs, URL template)
 *
 * The two `extensions-load-*` rows are nested inside `extensions-load` rather
 * than replacing it: the aggregate stays intact for the existing monitors, and
 * the residual (aggregate minus both children) is `api.getExtensions()` plus
 * bookkeeping. So read the children and the residual against the aggregate —
 * never sum rows across the flattened phase map, which would double-count
 * extension load time.
 *
 * These children add two to `phase_count` when both run, so thresholds based
 * on the old count must shift. Each duration is rounded independently, so the
 * residual can be off by a millisecond or two in either direction and can read
 * negative on a fast load. The phase map carries only the rounded values.
 *
 * Startup ends when the loading screen comes down, not when any one subsystem
 * finishes. `complete()` is therefore called from the single place that owns
 * that transition (`GraphCanvas`'s onMounted `finally`), so the trace covers
 * the extension and object-info phases that run inside `ComfyApp.setup()` and
 * so a startup that threw still reports. A startup that never gets there is
 * reported by `armWatchdog()`, armed from `main.ts` before blocking startup
 * work begins.
 *
 * Usage:
 *   import { bootstrapTracer } from '@/platform/bootstrap/bootstrapTracer'
 *
 *   await bootstrapTracer.settle('bootstrap/object-info', () => this.getNodeDefs())
 */
import { useTelemetry } from '@comfyorg/telemetry'
import { getDatadogRum } from '@comfyorg/telemetry/rumContext'
import { TelemetryEvents } from '@comfyorg/telemetry/types'
import type { BootstrapCompleteMetadata } from '@comfyorg/telemetry/types'

import { perfMark, perfMeasureSinceOrigin, perfPoint } from './perfMark'
import type { PerfSpan } from './perfMark'

/**
 * Startup past this is abnormal by any reading — the slowest healthy cloud
 * load profiled is ~5 s, and the reports that prompted this instrumentation
 * were minutes.
 */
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

export type WorkflowVital = 'workflow_load' | 'workflow_switch'

interface CountableGraph {
  nodes: readonly unknown[]
  subgraphs: ReadonlyMap<unknown, { nodes: readonly unknown[] }>
}

/** Nodes in a root graph and all of its subgraph definitions. */
export function countWorkflowNodes(graph: CountableGraph): number {
  let nodeCount = graph.nodes.length
  for (const subgraph of graph.subgraphs.values())
    nodeCount += subgraph.nodes.length
  return nodeCount
}

export interface WorkflowLoadContext {
  outcome: 'loaded' | 'skipped' | 'failed'
  node_count?: number
}

export interface BootstrapPhaseTiming {
  name: BootstrapPhase
  startMs: number
  durationMs: number
}

function customScriptBucket(count: number) {
  if (count === 0) return '0'
  if (count <= 5) return '1-5'
  if (count <= 20) return '6-20'
  return '21+'
}

export class BootstrapTracer {
  private _customLoad?: {
    metadata: Pick<
      BootstrapCompleteMetadata,
      'custom_load_mode' | 'custom_script_count_bucket'
    >
    signal: AbortSignal
  }
  private _spans = new Map<BootstrapPhase, PerfSpan>()
  private _timings: BootstrapPhaseTiming[] = []
  private _completed = false
  private _outcome: 'completed' | 'failed' | undefined
  private _timeoutReported = false
  private _watchdog: ReturnType<typeof setTimeout> | undefined
  private _hidden = new HiddenTimeMeter()
  private _failurePhases = new Map<unknown, BootstrapPhase>()

  recordCustomLoad(
    mode: 'deadline' | 'parallel',
    count: number,
    signal: AbortSignal,
  ): void {
    if (signal.aborted) return
    this._customLoad = {
      metadata: {
        custom_load_mode: mode,
        custom_script_count_bucket: customScriptBucket(count),
      },
      signal,
    }
  }

  /**
   * Start timing a phase. Returns a handle; call `.stop()` when complete.
   * Calling startPhase for the same phase twice is safe (second call is a no-op
   * and returns the existing span's handle).
   */
  startPhase(phase: BootstrapPhase): { stop: () => number } {
    if (this._spans.has(phase)) {
      // Already running — return a no-op handle so callers don't have to guard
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

  /** Time `work`, record its phase, and preserve its settlement. */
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

  /** Time a workflow load or retained tab switch that starts after startup completed and report it as a RUM duration vital; work during startup runs untimed here. */
  traceWorkflowVital<T>(
    vital: WorkflowVital,
    work: () => Promise<T>,
    describe: (result: T) => WorkflowLoadContext,
  ): Promise<T> {
    if (!this._completed) return work()
    const span = perfMark(vital.replace('_', '-'))
    const loading = work()
    void loading.then(
      (result) =>
        this._reportWorkflowVital(vital, span, () => describe(result)),
      () =>
        this._reportWorkflowVital(vital, span, () => ({ outcome: 'failed' })),
    )
    return loading
  }

  private _reportWorkflowVital(
    vital: WorkflowVital,
    span: PerfSpan,
    describe: () => WorkflowLoadContext,
  ): void {
    try {
      const duration = span.stop()
      getDatadogRum()?.addDurationVital(vital, {
        startTime: performance.timeOrigin + span.startMs,
        duration,
        context: { ...describe() },
      })
    } catch {
      return
    }
  }

  noteFailure(phase: BootstrapPhase, error: unknown): void {
    if (!this._completed && !this._failurePhases.has(error)) {
      this._failurePhases.set(error, phase)
    }
  }

  /**
   * Record a phase that began at the navigation time origin, such as the
   * static module graph evaluated before any startup code can run.
   */
  recordSinceTimeOrigin(phase: BootstrapPhase): void {
    const durationMs = perfMeasureSinceOrigin(phase)
    this._publishRumTiming(phase)
    this._timings.push({
      name: phase,
      startMs: 0,
      durationMs: Math.round(durationMs),
    })
  }

  /**
   * Record a named milestone with no duration (e.g. "app shell mounted").
   */
  milestone(name: string): void {
    const milestoneName = `bootstrap/milestone/${name}`
    perfPoint(milestoneName)
    this._publishRumTiming(milestoneName)
  }

  private _publishRumTiming(name: string): void {
    getDatadogRum()?.addTiming(toRumTimingName(name))
  }

  /**
   * Completed phases, in the order they started.
   *
   * Built from what this tracer measured rather than re-scanned out of
   * `performance.getEntriesByType('measure')`: that buffer is shared with
   * every other measure in the app and can be cleared by anyone.
   */
  summary(): BootstrapPhaseTiming[] {
    return [...this._timings].sort((a, b) => a.startMs - b.startMs)
  }

  /**
   * `timed_out` is not terminal: startup can still finish after the watchdog
   * fires, and the outcome then becomes `completed` or `failed`.
   */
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

  /**
   * Report startup as still running if it has not completed by `deadlineMs`.
   *
   * A session that hangs never reaches `complete()`, so without this the loads
   * users actually report — the ones that spin for minutes — are the only ones
   * that produce no data at all. The watchdog row does not end the trace: the
   * terminal row still follows if startup eventually finishes.
   */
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
        ...(!this._customLoad?.signal.aborted
          ? this._customLoad?.metadata
          : undefined),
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

  /**
   * Log the startup summary to the console in a compact table.
   * Only emits in dev or when DEBUG_PERF is set.
   */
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

/** Singleton tracer — import and use directly. */
export const bootstrapTracer = new BootstrapTracer()
