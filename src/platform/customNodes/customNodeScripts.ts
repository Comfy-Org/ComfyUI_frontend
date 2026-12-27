import {
  getErrorMessage,
  toError,
} from '@comfyorg/shared-frontend-utils/errorUtil'
import { redactTelemetryUrls } from '@comfyorg/telemetry/redactTelemetryUrls'
import { reportError } from '@comfyorg/telemetry/reportError'

import { bootstrapTracer } from '@/platform/bootstrap/bootstrapTracer'
import type { CpuServerReading } from '@/platform/customNodes/lateLoading/cpuServerStep'
import {
  importNoticingFetchFailure,
  loadCustomNodesWithDeadline,
} from '@/platform/customNodes/lateLoading/lateLoading'
import {
  claimExtensionImportError,
  CUSTOM_NODE_FAILURES_TRUNCATED_FIELD,
  CUSTOM_NODE_LOAD_ERROR_TYPE,
} from '@/platform/telemetry/customNodeLoadTelemetry'
import type { CustomNodeFailureDiagnostic } from '@/platform/telemetry/customNodeLoadTelemetry'
import { api } from '@/scripts/api'

const INLINED_CLOUD_EXTENSIONS = new Set([
  '/extensions/cloud/rum.js',
  '/extensions/cloud/sentry.js',
])

export function getExtensionPath(script: string): string | undefined {
  try {
    const pathname = new URL(script, window.location.href).pathname
    return pathname.match(/^\/extensions\/[^/]+\//)?.[0]
  } catch {
    return undefined
  }
}

export function shouldLoadCustomNodeScript(
  script: string,
  {
    isCloudBuild,
    disabledExtensionPaths = [],
    disableAllCustomExtensions = false,
  }: {
    isCloudBuild: boolean
    disabledExtensionPaths?: readonly string[]
    disableAllCustomExtensions?: boolean
  },
): boolean {
  if (script.includes('extensions/core')) return false
  if (isCloudBuild && INLINED_CLOUD_EXTENSIONS.has(script)) return false
  if (disableAllCustomExtensions) return false

  const extensionPath = getExtensionPath(script)
  return (
    extensionPath === undefined ||
    !disabledExtensionPaths.includes(extensionPath)
  )
}

const MAX_CUSTOM_NODE_PATH_LENGTH = 512
const MAX_CUSTOM_NODE_NAME_LENGTH = 256
const MAX_CUSTOM_NODE_DIAGNOSTIC_LENGTH = 2048
const MAX_REPORTED_FAILURES = 10
const OMITTED_FAILURES_WARNING =
  'Additional custom node extension failures are omitted after the first 10.'
const UNKNOWN_LOAD_FAILURE_MESSAGE = 'Unknown extension load failure'

export interface CustomNodeLoadFailure {
  ext: string
  error: unknown
}

function redactBoundedText(text: string, maxLength: number): string {
  return redactTelemetryUrls(text.slice(0, maxLength)).slice(0, maxLength)
}

function toFailureDiagnostic({
  ext,
  error,
}: CustomNodeLoadFailure): CustomNodeFailureDiagnostic {
  const path = redactBoundedText(ext, MAX_CUSTOM_NODE_PATH_LENGTH)
  try {
    const isError = error instanceof Error
    const name =
      isError && typeof error.name === 'string' ? error.name : 'Error'
    const message = getErrorMessage(error) ?? toError(error).message
    const stack =
      isError && typeof error.stack === 'string' ? error.stack : undefined
    return {
      ext: path,
      name: redactBoundedText(name, MAX_CUSTOM_NODE_NAME_LENGTH),
      message: redactBoundedText(message, MAX_CUSTOM_NODE_DIAGNOSTIC_LENGTH),
      ...(stack !== undefined && {
        stack: redactBoundedText(stack, MAX_CUSTOM_NODE_DIAGNOSTIC_LENGTH),
      }),
    }
  } catch {
    return {
      ext: path,
      name: 'Error',
      message: UNKNOWN_LOAD_FAILURE_MESSAGE,
    }
  }
}

async function importModule(url: string): Promise<unknown> {
  try {
    return await import(/* @vite-ignore */ url)
  } catch (error) {
    claimExtensionImportError(error)
    throw error
  }
}

async function importCustomNodeScript(
  ext: string,
  { late = false, retry = false } = {},
): Promise<CustomNodeLoadFailure | undefined> {
  try {
    const base = api.fileURL(ext)
    const url = retry ? `${base}${base.includes('?') ? '&' : '?'}retry=1` : base
    await (late
      ? importNoticingFetchFailure(url, importModule)
      : importModule(url))
  } catch (error) {
    return { ext, error }
  }
}

function failureWarning(diagnostic: CustomNodeFailureDiagnostic): string {
  const stack = diagnostic.stack ? `\n${diagnostic.stack}` : ''
  return `Failed extension: ${diagnostic.ext}: ${diagnostic.name}: ${diagnostic.message}${stack}`
}

function aggregateError({
  name,
  message,
  stack,
}: CustomNodeFailureDiagnostic): Error {
  const error = new Error(message)
  error.name = name
  if (stack !== undefined) error.stack = stack
  return error
}

function createCustomNodeLoadFailureReporter() {
  let totalCount = 0
  let finished = false
  const failures: CustomNodeFailureDiagnostic[] = []

  function reportFailure(failure: CustomNodeLoadFailure): void {
    if (finished) return
    totalCount += 1
    if (totalCount <= MAX_REPORTED_FAILURES) {
      const diagnostic = toFailureDiagnostic(failure)
      failures.push(diagnostic)
      console.warn(failureWarning(diagnostic))
    } else if (totalCount === MAX_REPORTED_FAILURES + 1) {
      console.warn(OMITTED_FAILURES_WARNING)
    }
  }

  function reportFailures(batch: CustomNodeLoadFailure[]): void {
    for (const failure of batch) reportFailure(failure)
  }

  function finish(): void {
    if (finished) return
    finished = true
    if (failures.length === 0) return

    const errors = failures.map(aggregateError)
    const aggregate = new AggregateError(errors, 'Error loading extensions')
    const failureLines = failures.map(
      ({ ext, name, message }) =>
        `\nFailed extension: ${ext}: ${name}: ${message.split('\n')[0]}`,
    )
    aggregate.stack = `${aggregate.stack ?? aggregate.message}\nFailed extensions: ${failures.map(({ ext }) => ext).join(', ')}${failureLines.join('')}`

    reportError(aggregate, {
      errorType: CUSTOM_NODE_LOAD_ERROR_TYPE,
      surface: 'platform',
      level: 'warning',
      sentryMode: 'never',
      logToConsole: false,
      tags: { failed_extension_count: totalCount },
      context: {
        failures,
        ...(totalCount > MAX_REPORTED_FAILURES && {
          [CUSTOM_NODE_FAILURES_TRUNCATED_FIELD]: true,
        }),
      },
    })
  }

  return { reportFailure, reportFailures, finish }
}

export function reportCustomNodeLoadFailures(
  failures: CustomNodeLoadFailure[],
): void {
  const reporter = createCustomNodeLoadFailureReporter()
  reporter.reportFailures(failures)
  reporter.finish()
}

/**
 * Imports the custom node scripts among `servedScripts` in parallel and reports the failures.
 * With a CPU server reading, scripts that miss the deadline turn on late until `signal` aborts.
 */
export async function loadCustomNodeScripts(
  servedScripts: string[],
  signal: AbortSignal,
  firstCpuServerReading: Promise<CpuServerReading> | undefined,
  {
    disabledExtensionPaths = [],
    disableAllCustomExtensions = false,
  }: {
    disabledExtensionPaths?: readonly string[]
    disableAllCustomExtensions?: boolean
  } = {},
) {
  const scripts = servedScripts.filter((script) =>
    shouldLoadCustomNodeScript(script, {
      isCloudBuild: __DISTRIBUTION__ === 'cloud',
      disabledExtensionPaths,
      disableAllCustomExtensions,
    }),
  )
  const reporter = createCustomNodeLoadFailureReporter()
  if (firstCpuServerReading) {
    await bootstrapTracer.settle('bootstrap/extensions-load-custom', () =>
      loadCustomNodesWithDeadline(
        scripts,
        {
          importScript: (ext, { retry } = {}) =>
            importCustomNodeScript(ext, { late: true, retry }),
          reportFailure: reporter.reportFailure,
          reportFailures: reporter.reportFailures,
          finish: reporter.finish,
        },
        signal,
        firstCpuServerReading,
      ),
    )
    return
  }
  try {
    await bootstrapTracer.settle('bootstrap/extensions-load-custom', () =>
      Promise.all(
        scripts.map(async (ext) => {
          const failure = await importCustomNodeScript(ext)
          if (failure) reporter.reportFailure(failure)
          return failure
        }),
      ),
    )
  } finally {
    reporter.finish()
  }
}
