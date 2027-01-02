import type { ComfyDesktop2TelemetryProperties } from '@comfyorg/comfyui-desktop-bridge-types'
import { toError } from '@comfyorg/shared-frontend-utils/errorUtil'
import { REPORTED_ERROR_PREFIX } from '@comfyorg/shared-frontend-utils/telemetry'
import type { DatadogRum } from '@datadog/browser-rum'
import type * as Sentry from '@sentry/vue'

import { redactTelemetryValues } from './redactTelemetryUrls'
import { getDatadogRum } from './rumContext'
export type Surface =
  | 'agent'
  | 'billing'
  | 'graph'
  | 'auth'
  | 'assets'
  | 'workspace'
  | 'platform'
export type SentryReportingMode = 'always' | 'once_per_page' | 'never'
export interface ReportErrorOptions {
  errorType: string
  surface: Surface
  tags?: Record<string, string | number | boolean | undefined>
  context?: Record<string, unknown>
  level?: 'warning' | 'error'
  fingerprint?: string[]
  logToConsole?: boolean
  sentryMode?: SentryReportingMode
  oncePerPage?: string
}
export interface ErrorReporterDependencies {
  captureException: typeof Sentry.captureException
  isSentryEnabled: typeof Sentry.isEnabled
  isCloud: () => boolean
  isHostTelemetryEnabled: () => boolean
  /**
   * True only when the host has said telemetry is off (not merely unknown yet).
   * A report raised or still held while this is true never reaches the host,
   * even after telemetry turns on; the other sinks still get it.
   */
  isHostTelemetryOptedOut?: () => boolean
  getDesktopTelemetry: () => unknown
  frontendVersion?: string
}
let dependencies: ErrorReporterDependencies | undefined

export function configureErrorReporter(next: ErrorReporterDependencies): void {
  dependencies = next
}

interface DeliveryState {
  sentry: boolean
  datadog: boolean
  desktop: boolean
  desktopDeclined: boolean
}
interface PendingReport {
  error: Error
  options: ReportErrorOptions
  delivered: DeliveryState
}
const NO_DELIVERY: DeliveryState = {
  sentry: false,
  datadog: false,
  desktop: false,
  desktopDeclined: false,
}
const pendingReports: PendingReport[] = []
const MAX_PENDING_REPORTS = 25
const reportedErrors = new WeakSet<object>()
const sentryErrorTypesDeliveredOnce = new Set<string>()
const admittedOncePerPage = new Set<string>()
export function markErrorReported(error: Error): void {
  reportedErrors.add(error)
}
function liveDatadogRum(): DatadogRum | undefined {
  const rum = getDatadogRum()
  return rum?.getInitConfiguration() ? rum : undefined
}
const definedEntriesOf = <V>(
  values: Record<string, V> | undefined,
): Record<string, Exclude<V, undefined>> =>
  Object.fromEntries(
    Object.entries(values ?? {}).filter(
      (entry): entry is [string, Exclude<V, undefined>] =>
        entry[1] !== undefined,
    ),
  )
const RESERVED_TAG_KEYS = new Set(['error_type', 'level', 'surface'])
let dispatching = false
const definedTagsOf = (
  tags: ReportErrorOptions['tags'],
): Record<string, string | number | boolean> =>
  Object.fromEntries(
    Object.entries(tags ?? {}).filter(
      (entry): entry is [string, string | number | boolean] => {
        const [key, value] = entry
        return (
          !RESERVED_TAG_KEYS.has(key) &&
          (typeof value === 'string' ||
            typeof value === 'number' ||
            typeof value === 'boolean')
        )
      },
    ),
  )
type DesktopCaptureException = (
  error: {
    message: string
    stack?: string
  },
  properties: ComfyDesktop2TelemetryProperties,
) => void
function desktopExceptionSink(): DesktopCaptureException | undefined {
  if (!dependencies?.isHostTelemetryEnabled()) return
  const telemetry = dependencies.getDesktopTelemetry()
  if (!telemetry || typeof telemetry !== 'object') return
  if (!('captureException' in telemetry)) return
  const capture = telemetry.captureException
  if (typeof capture !== 'function') return
  return (error, properties) => {
    Reflect.apply(capture, telemetry, [error, properties])
  }
}
function isHostTelemetryOptedOut(): boolean {
  try {
    return dependencies?.isHostTelemetryOptedOut?.() === true
  } catch (probeFailure) {
    console.error('[reportError] host consent probe failed', probeFailure)
    return false
  }
}
function dispatchToDesktop(
  error: Error,
  errorType: string,
  surface: Surface,
  tags: Record<string, string | number | boolean>,
  level?: ReportErrorOptions['level'],
): boolean {
  try {
    const capture = desktopExceptionSink()
    if (!capture) return false
    capture(
      {
        message: error.message,
        ...(error.stack ? { stack: error.stack } : {}),
      },
      {
        ...tags,
        error_type: errorType,
        surface,
        ...(level ? { level } : {}),
        ...(dependencies?.frontendVersion
          ? { frontend_version: dependencies.frontendVersion }
          : {}),
      },
    )
    return true
  } catch (reporterFailure) {
    console.error(
      '[reportError] Desktop delivery failed',
      reporterFailure,
      error,
    )
    return false
  }
}
function dispatchToSentry(
  error: Error,
  errorType: string,
  surface: Surface,
  tags: Record<string, string | number | boolean>,
  context: Record<string, unknown>,
  level: ReportErrorOptions['level'],
  fingerprint: ReportErrorOptions['fingerprint'],
): boolean {
  if (!dependencies) return false
  try {
    dependencies.captureException(error, {
      tags: { ...tags, error_type: errorType, surface },
      extra: context,
      level,
      ...(fingerprint ? { fingerprint } : {}),
    })
    return true
  } catch (reporterFailure) {
    console.error(
      '[reportError] Sentry delivery failed',
      reporterFailure,
      error,
    )
    return false
  }
}
function dispatchToDatadog(
  datadogRum: DatadogRum,
  error: Error,
  errorType: string,
  surface: Surface,
  tags: Record<string, string | number | boolean>,
  context: Record<string, unknown>,
  level: ReportErrorOptions['level'],
): boolean {
  try {
    const redactedCause = redactTelemetryValues({ cause: error.cause })?.cause
    const datadogError = Object.assign(new Error(error.message), error, {
      name: errorType,
      stack: error.stack,
      cause: redactedCause,
    })
    datadogRum.addError(datadogError, {
      ...context,
      ...tags,
      error_type: errorType,
      surface,
      ...(level ? { level } : {}),
    })
    return true
  } catch (reporterFailure) {
    console.error(
      '[reportError] Datadog delivery failed',
      reporterFailure,
      error,
    )
    return false
  }
}
function isSentryDeliverySatisfied(
  errorType: string,
  sentryMode: SentryReportingMode,
): boolean {
  if (sentryMode === 'never') return true
  return (
    sentryMode === 'once_per_page' &&
    sentryErrorTypesDeliveredOnce.has(errorType)
  )
}
function dispatch(
  error: Error,
  options: ReportErrorOptions,
  alreadyDelivered: DeliveryState = NO_DELIVERY,
): DeliveryState {
  const {
    errorType,
    surface,
    level,
    fingerprint,
    sentryMode = 'always',
  } = options
  const context = definedEntriesOf(options.context)
  const tags = definedTagsOf(options.tags)
  const sentryDeliverySatisfied = isSentryDeliverySatisfied(
    errorType,
    sentryMode,
  )
  const sentryLive =
    !alreadyDelivered.sentry &&
    !sentryDeliverySatisfied &&
    dependencies?.isSentryEnabled()
  const datadogRum = alreadyDelivered.datadog ? undefined : liveDatadogRum()
  let sentryDelivered = alreadyDelivered.sentry || sentryDeliverySatisfied
  let datadogDelivered = alreadyDelivered.datadog
  dispatching = true
  try {
    if (sentryLive) {
      sentryDelivered = dispatchToSentry(
        error,
        errorType,
        surface,
        tags,
        context,
        level,
        fingerprint,
      )
      if (sentryDelivered && sentryMode === 'once_per_page') {
        sentryErrorTypesDeliveredOnce.add(errorType)
      }
    }
    if (datadogRum) {
      datadogDelivered = dispatchToDatadog(
        datadogRum,
        error,
        errorType,
        surface,
        tags,
        context,
        level,
      )
    }
  } finally {
    dispatching = false
  }
  const desktopDeclined =
    alreadyDelivered.desktopDeclined ||
    (!alreadyDelivered.desktop && isHostTelemetryOptedOut())
  const desktopDelivered =
    alreadyDelivered.desktop ||
    (!desktopDeclined &&
      dispatchToDesktop(error, errorType, surface, tags, level))
  return {
    sentry: sentryDelivered,
    datadog: datadogDelivered,
    desktop: desktopDelivered,
    desktopDeclined,
  }
}
function isSentryExcluded({ options }: PendingReport): boolean {
  return options.sentryMode === 'never'
}
function enqueuePendingReport(report: PendingReport): void {
  if (pendingReports.length >= MAX_PENDING_REPORTS) {
    if (report.delivered.sentry) return
    const excluded = pendingReports.findIndex(isSentryExcluded)
    if (excluded === -1) return
    pendingReports.splice(excluded, 1)
  }
  pendingReports.push(report)
}
function isPending(
  delivered: DeliveryState,
  { sentryMode = 'always' }: ReportErrorOptions,
): boolean {
  if (dependencies?.isCloud()) return !delivered.sentry || !delivered.datadog
  if (sentryMode === 'never') {
    return !delivered.datadog && !delivered.desktop
  }
  return !delivered.sentry && !delivered.datadog && !delivered.desktop
}
function hasLiveSink(): boolean {
  try {
    return (
      dependencies?.isSentryEnabled() ||
      !!liveDatadogRum() ||
      !!desktopExceptionSink()
    )
  } catch (probeFailure) {
    console.error('[reportError] sink probe failed', probeFailure)
    return false
  }
}
export function flushErrorReports(): void {
  if (!pendingReports.length) return
  if (isHostTelemetryOptedOut()) {
    for (const report of pendingReports) {
      report.delivered = { ...report.delivered, desktopDeclined: true }
    }
  }
  if (!hasLiveSink()) return
  const drained = pendingReports.splice(0, pendingReports.length)
  for (const report of drained) {
    const { error, options } = report
    try {
      const delivered = dispatch(error, options, report.delivered)
      if (isPending(delivered, options)) {
        enqueuePendingReport({ error, options, delivered })
      }
    } catch (reporterFailure) {
      enqueuePendingReport(report)
      console.error('[reportError] failed to flush', reporterFailure, error)
    }
  }
}
function logReport(
  cause: unknown,
  options: ReportErrorOptions,
  suffix = '',
): void {
  if (options.logToConsole === false) return
  const log = options.level === 'warning' ? console.warn : console.error
  log(`${REPORTED_ERROR_PREFIX}${options.errorType}${suffix}`, cause)
}
const BROWSER_OUT_OF_MEMORY = 'out of memory'
function withBrowserLevel(
  cause: unknown,
  options: ReportErrorOptions,
): ReportErrorOptions {
  if (cause !== BROWSER_OUT_OF_MEMORY) return options
  return { ...options, level: 'warning' }
}
const EMPTY_REJECTION_FINGERPRINT = ['empty-rejection']
function withEmptyRejectionGrouping(
  cause: unknown,
  options: ReportErrorOptions,
): ReportErrorOptions {
  if (cause !== undefined && cause !== null) return options
  return {
    ...options,
    tags: { ...options.tags, empty_rejection: true },
    fingerprint: options.fingerprint ?? EMPTY_REJECTION_FINGERPRINT,
  }
}
export function reportError(
  cause: unknown,
  reportOptions: ReportErrorOptions,
): void {
  const options = withEmptyRejectionGrouping(
    cause,
    withBrowserLevel(cause, reportOptions),
  )
  try {
    if (
      cause !== null &&
      (typeof cause === 'object' || typeof cause === 'function') &&
      reportedErrors.has(cause)
    )
      return
    if (options.oncePerPage !== undefined) {
      if (admittedOncePerPage.has(options.oncePerPage)) return
      admittedOncePerPage.add(options.oncePerPage)
    }
    if (dispatching) {
      logReport(cause, options, ' (suppressed: raised while reporting)')
      return
    }
    logReport(cause, options)
    flushErrorReports()
    const error = toError(cause)
    const delivered = dispatch(error, options)
    if (isPending(delivered, options)) {
      enqueuePendingReport({ error, options, delivered })
    }
  } catch (reporterFailure) {
    console.error('[reportError] failed to report', reporterFailure, cause)
  }
}
