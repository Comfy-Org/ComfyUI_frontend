import {
  getErrorMessage,
  toError,
} from '@comfyorg/shared-frontend-utils/errorUtil'
import { redactTelemetryUrls } from '@comfyorg/telemetry/redactTelemetryUrls'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromAny } from '@total-typescript/shoehorn'

import { bootstrapTracer } from '@/platform/bootstrap/bootstrapTracer'
import type { CpuServerReading } from '@/platform/customNodes/lateLoading/cpuServerStep'
import {
  importNoticingFetchFailure,
  loadCustomNodesWithDeadline,
} from '@/platform/customNodes/lateLoading/lateLoading'
import {
  canonicalExtensionPackPath,
  normalizeDisabledExtensionPaths,
} from '@/platform/settings/utils/extensionPath'
import {
  claimExtensionImportError,
  CUSTOM_NODE_FAILURES_TRUNCATED_FIELD,
  CUSTOM_NODE_LOAD_ERROR_TYPE,
} from '@/platform/telemetry/customNodeLoadTelemetry'
import type { CustomNodeFailureDiagnostic } from '@/platform/telemetry/customNodeLoadTelemetry'
import { api } from '@/scripts/api'

const INLINED_CLOUD_EXTENSIONS = new Set(['rum.js', 'sentry.js'])

declare const normalizedDisabledPathSet: unique symbol
export type NormalizedDisabledExtensionPathSet = Set<string> & {
  readonly [normalizedDisabledPathSet]: true
}

export function toNormalizedDisabledExtensionPathSet(
  paths: readonly string[],
): NormalizedDisabledExtensionPathSet {
  return fromAny<NormalizedDisabledExtensionPathSet, Set<string>>(
    new Set(normalizeDisabledExtensionPaths(paths)),
  )
}

export function getExtensionPath(script: string): string | undefined {
  try {
    const pathname = new URL(script, window.location.href).pathname
    return canonicalExtensionPackPath(pathname)
  } catch {
    return undefined
  }
}

/** Returns the exact pack root advertised by the server, including any revision scope. */
export function getExtensionSourcePath(script: string): string | undefined {
  try {
    const pathname = new URL(script, window.location.href).pathname
    const packSegment = pathname.match(/^\/extensions\/([^/]+)\//)?.[1]
    return packSegment ? `/extensions/${packSegment}/` : undefined
  } catch {
    return undefined
  }
}

function isInlinedCloudExtension(script: string): boolean {
  try {
    const pathname = new URL(script, window.location.href).pathname
    if (getExtensionPath(pathname) !== '/extensions/cloud/') return false
    const relative = pathname.replace(/^\/extensions\/[^/]+\//, '')
    return INLINED_CLOUD_EXTENSIONS.has(relative)
  } catch {
    return false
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
    disabledExtensionPaths?:
      | readonly string[]
      | NormalizedDisabledExtensionPathSet
    disableAllCustomExtensions?: boolean
  },
): boolean {
  if (script.includes('extensions/core')) return false
  if (isCloudBuild && isInlinedCloudExtension(script)) return false
  if (disableAllCustomExtensions) return false
  if (
    disabledExtensionPaths instanceof Set
      ? disabledExtensionPaths.size === 0
      : disabledExtensionPaths.length === 0
  )
    return true

  const extensionPath =
    getExtensionPath(script) ?? getExtensionSourcePath(script)
  const disabledPaths =
    disabledExtensionPaths instanceof Set
      ? disabledExtensionPaths
      : toNormalizedDisabledExtensionPathSet(disabledExtensionPaths)
  return extensionPath === undefined || !disabledPaths.has(extensionPath)
}

const MAX_CUSTOM_NODE_PATH_LENGTH = 512
const MAX_CUSTOM_NODE_DIAGNOSTIC_LENGTH = 2048
const MAX_REPORTED_FAILURES = 10

export interface CustomNodeLoadFailure {
  ext: string
  error: unknown
}

function toFailureDiagnostic({
  ext,
  error,
}: CustomNodeLoadFailure): CustomNodeFailureDiagnostic {
  const path = ext.slice(0, MAX_CUSTOM_NODE_PATH_LENGTH)
  try {
    return {
      ext: path,
      message: (getErrorMessage(error) ?? toError(error).message).slice(
        0,
        MAX_CUSTOM_NODE_DIAGNOSTIC_LENGTH,
      ),
      stack:
        error instanceof Error
          ? error.stack?.slice(0, MAX_CUSTOM_NODE_DIAGNOSTIC_LENGTH)
          : undefined,
    }
  } catch {
    return { ext: path, message: 'Unknown extension load failure' }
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
  const base = api.fileURL(ext)
  const url = retry ? `${base}${base.includes('?') ? '&' : '?'}retry=1` : base
  try {
    await (late
      ? importNoticingFetchFailure(url, importModule)
      : importModule(url))
  } catch (error) {
    return { ext, error }
  }
}

export function reportCustomNodeLoadFailures(
  failures: CustomNodeLoadFailure[],
): void {
  if (failures.length === 0) return

  const reportedFailures = failures
    .slice(0, MAX_REPORTED_FAILURES)
    .map(toFailureDiagnostic)
  const errors = reportedFailures.map(({ message, stack }) =>
    Object.assign(new Error(message), stack ? { stack } : {}),
  )
  const aggregate = new AggregateError(errors, 'Error loading extensions')
  const failureLines = reportedFailures.map(
    ({ ext, message }) =>
      `\nFailed extension: ${ext}: ${redactTelemetryUrls(message.split('\n')[0])}`,
  )
  aggregate.stack = `${aggregate.stack ?? aggregate.message}\nFailed extensions: ${reportedFailures.map(({ ext }) => ext).join(', ')}${failureLines.join('')}`

  reportError(aggregate, {
    errorType: CUSTOM_NODE_LOAD_ERROR_TYPE,
    surface: 'platform',
    level: 'warning',
    sentryMode: 'never',
    tags: { failed_extension_count: failures.length },
    context: {
      failures: reportedFailures,
      ...(failures.length > MAX_REPORTED_FAILURES && {
        [CUSTOM_NODE_FAILURES_TRUNCATED_FIELD]: true,
      }),
    },
  })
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
  const disabledPaths = toNormalizedDisabledExtensionPathSet(
    disabledExtensionPaths,
  )
  const scripts = servedScripts.filter((script) =>
    shouldLoadCustomNodeScript(script, {
      isCloudBuild: __DISTRIBUTION__ === 'cloud',
      disabledExtensionPaths: disabledPaths,
      disableAllCustomExtensions,
    }),
  )
  bootstrapTracer.recordCustomLoad(
    firstCpuServerReading ? 'deadline' : 'parallel',
    scripts.length,
    signal,
  )
  if (firstCpuServerReading) {
    await bootstrapTracer.settle('bootstrap/extensions-load-custom', () =>
      loadCustomNodesWithDeadline(
        scripts,
        {
          importScript: (ext, { retry } = {}) =>
            importCustomNodeScript(ext, { late: true, retry }),
          reportFailures: reportCustomNodeLoadFailures,
        },
        signal,
        firstCpuServerReading,
      ),
    )
    return
  }
  const outcomes = await bootstrapTracer.settle(
    'bootstrap/extensions-load-custom',
    () => Promise.all(scripts.map((ext) => importCustomNodeScript(ext))),
  )
  reportCustomNodeLoadFailures(outcomes.filter((outcome) => !!outcome))
}
