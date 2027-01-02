import { REPORTED_ERROR_PREFIX } from '@comfyorg/shared-frontend-utils/telemetry'
import type { DatadogRum } from '@datadog/browser-rum'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  configureErrorReporter,
  reportError as reportErrorType,
} from './reportError'

vi.unmock(import('@comfyorg/telemetry/reportError'))

const captureException = vi.fn()
const isEnabled = vi.fn()
const addError = vi.fn()
const getInitConfiguration = vi.fn()
const mockIsCloud = { value: false }
const captureDesktopException = vi.fn()
const hostTelemetryEnabled = vi.fn(() => true)
const hostTelemetryOptedOut = vi.fn(() => false)
let desktopTelemetry: unknown

vi.mock(import('@comfyorg/telemetry/rumContext'), () => ({
  getDatadogRum: () =>
    fromPartial<DatadogRum>({
      addError: (...args: unknown[]) => addError(...args),
      getInitConfiguration: () => getInitConfiguration(),
    }),
}))

async function loadReportError() {
  vi.resetModules()
  const reporter = await import('./reportError')
  configureReporter(reporter.configureErrorReporter)
  return reporter
}

function configureReporter(configure: typeof configureErrorReporter) {
  configure({
    captureException,
    isSentryEnabled: isEnabled,
    isCloud: () => mockIsCloud.value,
    isHostTelemetryEnabled: hostTelemetryEnabled,
    isHostTelemetryOptedOut: hostTelemetryOptedOut,
    getDesktopTelemetry: () => desktopTelemetry,
  })
}

const sentryLive = (live: boolean) => isEnabled.mockReturnValue(live)
const datadogLive = (live: boolean) =>
  getInitConfiguration.mockReturnValue(live ? {} : undefined)

function installDesktopBridge(capture: unknown = captureDesktopException) {
  const telemetry = { capture: vi.fn() }
  Object.defineProperty(telemetry, 'captureException', { value: capture })
  desktopTelemetry = telemetry
}

function numbered(prefix: string, count: number) {
  return Array.from({ length: count }, (_, i) => `${prefix} ${i}`)
}

function reportEach(
  report: typeof reportErrorType,
  messages: string[],
  options: Parameters<typeof reportErrorType>[1],
) {
  for (const message of messages) report(new Error(message), options)
}

const eligible = {
  surface: 'platform',
  errorType: 'resource_load_error',
} as const

const excludedFromSentry = {
  surface: 'platform',
  errorType: 'error_loading_extension',
  sentryMode: 'never',
} as const

const datadogMessages = () =>
  addError.mock.calls.map(([error]) => error.message)

describe('reportError', () => {
  beforeEach(() => {
    mockIsCloud.value = false
    desktopTelemetry = undefined
    hostTelemetryEnabled.mockReturnValue(true)
    hostTelemetryOptedOut.mockReturnValue(false)
    sentryLive(true)
    datadogLive(true)
  })

  it.for([
    { policy: 'default', options: {}, messages: ['first', 'second'] },
    {
      policy: 'once per page',
      options: { oncePerPage: 'resource_load_error' },
      messages: ['first'],
    },
  ])(
    'delivers $policy reports across console and sinks',
    async ({ options, messages }) => {
      const { reportError } = await loadReportError()
      installDesktopBridge()

      reportEach(reportError, ['first', 'second'], { ...eligible, ...options })

      expect(datadogMessages()).toEqual(messages)
      expect(
        captureException.mock.calls.map(([error]) => error.message),
      ).toEqual(messages)
      expect(
        captureDesktopException.mock.calls.map(([error]) => error.message),
      ).toEqual(messages)
      expect(
        vi.mocked(console.error).mock.calls.map(([, error]) => error),
      ).toEqual(messages.map((message) => new Error(message)))
    },
  )

  it('deduplicates by the explicit key rather than error type or object identity', async () => {
    const { reportError } = await loadReportError()

    reportError(new Error('persist'), { ...eligible, oncePerPage: 'persist' })
    reportError(new Error('squash'), { ...eligible, oncePerPage: 'squash' })
    reportError(new Error('duplicate persist'), {
      ...eligible,
      errorType: 'different_error_type',
      oncePerPage: 'persist',
    })

    expect(datadogMessages()).toEqual(['persist', 'squash'])
    expect(captureException).toHaveBeenCalledTimes(2)
  })

  it('suppresses reentrant reports with the same once-per-page key', async () => {
    const { reportError } = await loadReportError()
    const options = { ...eligible, oncePerPage: 'resource_load_error' }
    captureException.mockImplementationOnce(() => {
      reportError(new Error('reentrant'), options)
      return ''
    })

    reportError(new Error('first'), options)

    expect(datadogMessages()).toEqual(['first'])
    expect(console.error).toHaveBeenCalledOnce()
  })

  it('consumes a distinct reentrant key with console-only admission', async () => {
    const { reportError, flushErrorReports } = await loadReportError()
    installDesktopBridge()
    const nested = new Error('nested')
    const options = { ...eligible, oncePerPage: 'platform:nested_failure' }
    captureException.mockImplementationOnce(() => {
      reportError(nested, options)
      return ''
    })

    reportError(new Error('outer'), {
      ...eligible,
      oncePerPage: 'platform:outer_failure',
    })
    reportError(new Error('nested again'), options)
    flushErrorReports()

    expect(console.error).toHaveBeenCalledWith(
      `${REPORTED_ERROR_PREFIX}resource_load_error (suppressed: raised while reporting)`,
      nested,
    )
    expect(console.error).toHaveBeenCalledTimes(2)
    expect(datadogMessages()).toEqual(['outer'])
    expect(captureException).toHaveBeenCalledOnce()
    expect(captureDesktopException).toHaveBeenCalledOnce()
  })

  it('keeps a dropped keyed report suppressed after buffer overflow and sink setup', async () => {
    sentryLive(false)
    datadogLive(false)
    const { reportError, flushErrorReports, configureErrorReporter } =
      await loadReportError()
    reportEach(reportError, numbered('storm', 200), eligible)
    vi.mocked(console.error).mockClear()
    const options = { ...eligible, oncePerPage: 'platform:overflow_failure' }

    reportError(new Error('dropped'), options)
    installDesktopBridge()
    sentryLive(true)
    datadogLive(true)
    configureReporter(configureErrorReporter)
    flushErrorReports()
    expect(datadogMessages()).not.toContain('dropped')

    reportError(new Error('duplicate after setup'), options)
    flushErrorReports()

    expect(datadogMessages()).not.toContain('duplicate after setup')
    expect(captureException).not.toHaveBeenCalledWith(
      expect.objectContaining({ message: 'duplicate after setup' }),
      expect.anything(),
    )
    expect(captureDesktopException).not.toHaveBeenCalledWith(
      expect.objectContaining({ message: 'duplicate after setup' }),
      expect.anything(),
    )
    expect(console.error).toHaveBeenCalledOnce()
  })

  it('rejects marked errors before admission without consuming their key', async () => {
    const { markErrorReported, reportError } = await loadReportError()
    installDesktopBridge()
    const marked = new Error('already reported')
    const options = { ...eligible, oncePerPage: 'platform:marked_failure' }
    markErrorReported(marked)

    reportError(marked, options)

    expect(console.error).not.toHaveBeenCalled()
    expect(captureException).not.toHaveBeenCalled()
    expect(addError).not.toHaveBeenCalled()
    expect(captureDesktopException).not.toHaveBeenCalled()

    reportError(new Error('fresh'), options)

    expect(datadogMessages()).toEqual(['fresh'])
    expect(console.error).toHaveBeenCalledOnce()
    expect(captureException).toHaveBeenCalledOnce()
    expect(captureDesktopException).toHaveBeenCalledOnce()
  })

  it('suppresses repeated normalization failures for a revoked proxy', async () => {
    const { reportError } = await loadReportError()
    installDesktopBridge()
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    const options = {
      ...eligible,
      oncePerPage: 'platform:hostile_failure',
      logToConsole: false,
    }

    reportError(proxy, options)
    reportError(proxy, options)
    reportError(new Error('same key'), options)

    expect(console.error).toHaveBeenCalledOnce()
    const [message, failure, cause] = vi.mocked(console.error).mock.calls[0]
    expect(message).toBe('[reportError] failed to report')
    expect(failure).toBeInstanceOf(TypeError)
    expect(cause).toBe(proxy)
    expect(captureException).not.toHaveBeenCalled()
    expect(addError).not.toHaveBeenCalled()
    expect(captureDesktopException).not.toHaveBeenCalled()
  })

  it('delivers a distinct keyed report raised by the Desktop sink normally', async () => {
    const { reportError, flushErrorReports } = await loadReportError()
    installDesktopBridge()
    const nested = new Error('nested from Desktop')
    const options = { ...eligible, oncePerPage: 'platform:desktop_nested' }
    captureDesktopException.mockImplementationOnce(() => {
      reportError(nested, options)
    })

    reportError(new Error('outer'), {
      ...eligible,
      oncePerPage: 'platform:desktop_outer',
    })
    reportError(new Error('nested again'), options)
    flushErrorReports()

    expect(datadogMessages()).toEqual(['outer', 'nested from Desktop'])
    expect(captureException).toHaveBeenCalledTimes(2)
    expect(captureDesktopException).toHaveBeenCalledTimes(2)
    expect(console.error).toHaveBeenCalledTimes(2)
    expect(console.error).toHaveBeenCalledWith(
      `${REPORTED_ERROR_PREFIX}resource_load_error`,
      nested,
    )
  })

  it('retains a single pending report across duplicates, sink configuration and flushes', async () => {
    sentryLive(false)
    datadogLive(false)
    const { reportError, flushErrorReports, configureErrorReporter } =
      await loadReportError()
    const options = { ...eligible, oncePerPage: 'early_resource_load_error' }

    reportEach(reportError, ['first', 'duplicate before setup'], options)
    expect(captureException).not.toHaveBeenCalled()
    expect(addError).not.toHaveBeenCalled()
    expect(captureDesktopException).not.toHaveBeenCalled()

    installDesktopBridge()
    sentryLive(true)
    datadogLive(true)
    configureReporter(configureErrorReporter)
    flushErrorReports()
    reportError(new Error('duplicate after setup'), options)
    flushErrorReports()

    expect(datadogMessages()).toEqual(['first'])
    expect(captureException).toHaveBeenCalledOnce()
    expect(captureDesktopException).toHaveBeenCalledOnce()
    expect(console.error).toHaveBeenCalledOnce()
  })

  it('retains early reports until the app configures its sinks', async () => {
    vi.resetModules()
    datadogLive(false)
    const { reportError, flushErrorReports, configureErrorReporter } =
      await import('@comfyorg/telemetry/reportError')
    const error = new Error('before telemetry setup')

    reportError(error, {
      surface: 'platform',
      errorType: 'failure_initializing_workspace_auth_gate',
    })

    expect(captureException).not.toHaveBeenCalled()

    configureReporter(configureErrorReporter)
    flushErrorReports()
    flushErrorReports()

    expect(captureException).toHaveBeenCalledExactlyOnceWith(
      error,
      expect.objectContaining({
        tags: {
          error_type: 'failure_initializing_workspace_auth_gate',
          surface: 'platform',
        },
      }),
    )
  })

  it('reaches both Sentry and Datadog from a single call', async () => {
    const { reportError } = await loadReportError()
    const error = new Error('boom')

    reportError(error, {
      surface: 'platform',
      errorType: 'workspace_auth_gate_initialization_failure',
    })

    expect(captureException).toHaveBeenCalledWith(
      error,
      expect.objectContaining({
        tags: expect.objectContaining({
          error_type: 'workspace_auth_gate_initialization_failure',
          surface: 'platform',
        }),
      }),
    )
    expect(addError).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'workspace_auth_gate_initialization_failure',
        message: error.message,
      }),
      expect.objectContaining({
        error_type: 'workspace_auth_gate_initialization_failure',
        surface: 'platform',
      }),
    )
  })

  it('keeps a Datadog diagnostic while excluding it from Sentry', async () => {
    installDesktopBridge()
    const { reportError } = await loadReportError()

    reportError(new Error('expected extension failure'), {
      surface: 'platform',
      errorType: 'error_loading_extension',
      sentryMode: 'never',
    })

    expect(captureException).not.toHaveBeenCalled()
    expect(addError).toHaveBeenCalledOnce()
    expect(captureDesktopException).toHaveBeenCalledOnce()
  })

  it('buffers a Sentry-excluded diagnostic until Datadog becomes available', async () => {
    datadogLive(false)
    const { reportError, flushErrorReports } = await loadReportError()

    reportError(new Error('expected extension failure'), {
      surface: 'platform',
      errorType: 'error_loading_extension',
      sentryMode: 'never',
    })

    expect(captureException).not.toHaveBeenCalled()
    expect(addError).not.toHaveBeenCalled()

    datadogLive(true)
    flushErrorReports()

    expect(captureException).not.toHaveBeenCalled()
    expect(addError).toHaveBeenCalledOnce()
  })

  it('sends one Sentry event per error type while keeping every Datadog event', async () => {
    const { reportError } = await loadReportError()
    const options = {
      surface: 'graph' as const,
      errorType: 'graph_serialization_state_mismatch',
      sentryMode: 'once_per_page' as const,
    }

    reportError(new Error('first mismatch'), options)
    reportError(new Error('second mismatch'), options)

    expect(captureException).toHaveBeenCalledOnce()
    expect(addError).toHaveBeenCalledTimes(2)

    reportError(new Error('different bounded diagnostic'), {
      surface: 'graph',
      errorType: 'graph_connection_state_mismatch',
      sentryMode: 'once_per_page',
    })

    expect(captureException).toHaveBeenCalledTimes(2)
    expect(addError).toHaveBeenCalledTimes(3)

    reportError(new Error('unrelated first-party failure'), {
      surface: 'platform',
      errorType: 'resource_load_error',
    })

    expect(captureException).toHaveBeenCalledTimes(3)
    expect(addError).toHaveBeenCalledTimes(4)
  })

  it('does not report an error again after its complete diagnostic was emitted', async () => {
    const { markErrorReported, reportError } = await loadReportError()
    const error = new Error('backend-controlled message')
    markErrorReported(error)

    reportError(error, {
      surface: 'agent',
      errorType: 'duplicate_agent_failure',
    })

    expect(captureException).not.toHaveBeenCalled()
    expect(addError).not.toHaveBeenCalled()
  })

  it('overrides Sentry grouping only when a fingerprint is given', async () => {
    const { reportError } = await loadReportError()

    reportError(new Error('boom'), {
      surface: 'agent',
      errorType: 'agent_thread_list_load_failed',
      fingerprint: ['agent-request-failure', '/agent/threads'],
    })
    reportError(new Error('boom'), {
      surface: 'agent',
      errorType: 'agent_thread_list_load_failed',
    })

    expect(captureException.mock.calls[0][1]).toMatchObject({
      fingerprint: ['agent-request-failure', '/agent/threads'],
    })
    expect(captureException.mock.calls[1][1]).not.toHaveProperty('fingerprint')
  })

  it('groups and tags reasonless rejections across callers', async () => {
    const { reportError } = await loadReportError()

    reportError(undefined, {
      surface: 'platform',
      errorType: 'error_loading_markdown_editor',
    })
    reportError(null, {
      surface: 'agent',
      errorType: 'agent_panel_load_failed',
      tags: { panel: 'docked' },
    })

    expect(captureException.mock.calls[0][1]).toMatchObject({
      fingerprint: ['empty-rejection'],
      tags: {
        empty_rejection: true,
        error_type: 'error_loading_markdown_editor',
      },
    })
    expect(captureException.mock.calls[1][1]).toMatchObject({
      fingerprint: ['empty-rejection'],
      tags: {
        empty_rejection: true,
        panel: 'docked',
        error_type: 'agent_panel_load_failed',
      },
    })
    expect(addError.mock.calls[0][1]).toMatchObject({ empty_rejection: true })
  })

  it('keeps a caller fingerprint and leaves real errors untagged', async () => {
    const { reportError } = await loadReportError()

    reportError(undefined, {
      surface: 'agent',
      errorType: 'agent_history_load_failed',
      fingerprint: ['agent-request-failure'],
    })
    reportError(new Error('boom'), {
      surface: 'platform',
      errorType: 'error_loading_markdown_editor',
    })

    expect(captureException.mock.calls[0][1]).toMatchObject({
      fingerprint: ['agent-request-failure'],
      tags: { empty_rejection: true },
    })
    expect(captureException.mock.calls[1][1]).not.toHaveProperty('fingerprint')
    expect(captureException.mock.calls[1][1].tags).not.toHaveProperty(
      'empty_rejection',
    )
  })

  it('does not send a fingerprint to Datadog, which groups on errorType', async () => {
    const { reportError } = await loadReportError()

    reportError(new Error('boom'), {
      surface: 'agent',
      errorType: 'agent_history_load_failed',
      fingerprint: ['agent-request-failure'],
    })

    expect(addError.mock.calls[0][1]).not.toHaveProperty('fingerprint')
  })

  it('names a Datadog copy without changing the original error', async () => {
    const { reportError } = await loadReportError()
    const cause = new Error(
      'Connection closed https://example.com/model.glb?token=private',
    )
    const error = Object.freeze(
      Object.assign(
        new TypeError('Failed to fetch /assets/app-123.js', { cause }),
        {
          dd_fingerprint: 'asset_load',
          dd_context: { asset: '/assets/app-123.js' },
        },
      ),
    )

    reportError(error, {
      surface: 'platform',
      errorType: 'resource_load_error',
    })

    const [datadogError] = addError.mock.calls[0]
    expect(datadogError).toBeInstanceOf(Error)
    expect(datadogError).not.toBe(error)
    expect(datadogError).toMatchObject({
      name: 'resource_load_error',
      message: error.message,
      stack: error.stack,
      dd_fingerprint: error.dd_fingerprint,
      dd_context: error.dd_context,
    })
    expect(datadogError.cause).toMatchObject({
      message: 'Connection closed https://example.com/model.glb',
    })
    expect(datadogError.cause).not.toBe(cause)
    expect(captureException.mock.calls[0][0]).toBe(error)
    expect(error.name).toBe('TypeError')
  })

  it('still reports to Datadog when Sentry is inert', async () => {
    sentryLive(false)
    const { reportError } = await loadReportError()

    reportError(new Error('boom'), {
      surface: 'platform',
      errorType: 'bootstrap_auth_wait_timeout',
    })

    expect(captureException).not.toHaveBeenCalled()
    expect(addError).toHaveBeenCalledOnce()
  })

  // The bridge gets the same message and stack Sentry does; what it never gets
  // is the free-form `context`, or a tag that is not a defined primitive.
  it('keeps context and non-primitive tags out of the Desktop payload', async () => {
    sentryLive(false)
    datadogLive(false)
    installDesktopBridge()
    const { reportError } = await loadReportError()
    const error = new Error('failed for /Users/private/workflow.json')
    const tags = {
      feature_area: 'workspace_auth',
      http_status: undefined,
    }
    Object.assign(tags, { unsafe: { nested: true } })

    reportError(error, {
      surface: 'platform',
      errorType: 'workspace_auth_gate_initialization_failure',
      tags,
      context: { workflow: '/Users/private/workflow.json' },
      level: 'error',
    })

    expect(captureDesktopException).toHaveBeenCalledWith(
      { message: error.message, stack: error.stack },
      {
        error_type: 'workspace_auth_gate_initialization_failure',
        feature_area: 'workspace_auth',
        level: 'error',
        surface: 'platform',
      },
    )
  })

  it('stamps the configured frontend version on the Desktop payload', async () => {
    sentryLive(false)
    datadogLive(false)
    installDesktopBridge()
    vi.resetModules()
    const { reportError, configureErrorReporter } =
      await import('./reportError')
    configureErrorReporter({
      captureException,
      isSentryEnabled: isEnabled,
      isCloud: () => mockIsCloud.value,
      isHostTelemetryEnabled: hostTelemetryEnabled,
      getDesktopTelemetry: () => desktopTelemetry,
      frontendVersion: '1.61.13',
    })

    reportError(new Error('owner unresolved'), {
      surface: 'agent',
      errorType: 'agent_crdt_widget_owner_unresolved',
    })

    expect(captureDesktopException).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'owner unresolved' }),
      {
        error_type: 'agent_crdt_widget_owner_unresolved',
        surface: 'agent',
        frontend_version: '1.61.13',
      },
    )
  })

  it('flushes a report buffered before the Desktop bridge appeared', async () => {
    sentryLive(false)
    datadogLive(false)
    const { reportError, flushErrorReports } = await loadReportError()

    reportError(new Error('early'), {
      surface: 'platform',
      errorType: 'resource_load_error',
    })
    expect(captureDesktopException).not.toHaveBeenCalled()

    installDesktopBridge()
    flushErrorReports()
    flushErrorReports()

    expect(captureDesktopException).toHaveBeenCalledOnce()
  })

  it('retires a report off cloud once the Desktop bridge accepted it', async () => {
    sentryLive(false)
    datadogLive(false)
    installDesktopBridge()
    const { reportError, flushErrorReports } = await loadReportError()

    reportError(new Error('early'), {
      surface: 'platform',
      errorType: 'resource_load_error',
    })
    expect(captureDesktopException).toHaveBeenCalledOnce()

    datadogLive(true)
    flushErrorReports()

    expect(addError).not.toHaveBeenCalled()
  })

  it('buffers for another sink when an older Desktop bridge omits captureException', async () => {
    sentryLive(false)
    datadogLive(false)
    desktopTelemetry = { capture: vi.fn() }
    const { reportError, flushErrorReports } = await loadReportError()

    reportError(new Error('early'), {
      surface: 'platform',
      errorType: 'resource_load_error',
    })
    datadogLive(true)
    flushErrorReports()

    expect(addError).toHaveBeenCalledOnce()
  })

  it('delivers a report held while host consent is unknown once telemetry turns on', async () => {
    sentryLive(false)
    datadogLive(false)
    hostTelemetryEnabled.mockReturnValue(false)
    installDesktopBridge()
    const { reportError, flushErrorReports } = await loadReportError()

    reportError(new Error('disabled'), {
      surface: 'platform',
      errorType: 'resource_load_error',
    })
    expect(captureDesktopException).not.toHaveBeenCalled()

    hostTelemetryEnabled.mockReturnValue(true)
    flushErrorReports()
    expect(captureDesktopException).toHaveBeenCalledOnce()
  })

  it('never sends the host a report raised while the user opted out of telemetry', async () => {
    sentryLive(false)
    datadogLive(false)
    hostTelemetryEnabled.mockReturnValue(false)
    hostTelemetryOptedOut.mockReturnValue(true)
    installDesktopBridge()
    const { reportError, flushErrorReports } = await loadReportError()

    reportError(new Error('opted out'), eligible)

    hostTelemetryEnabled.mockReturnValue(true)
    hostTelemetryOptedOut.mockReturnValue(false)
    flushErrorReports()
    reportError(new Error('after opt-in'), eligible)

    expect(captureDesktopException).toHaveBeenCalledOnce()
    expect(captureDesktopException).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'after opt-in' }),
      expect.anything(),
    )
  })

  it('never sends the host a held report flushed while the user opted out', async () => {
    sentryLive(false)
    datadogLive(false)
    hostTelemetryEnabled.mockReturnValue(false)
    installDesktopBridge()
    const { reportError, flushErrorReports } = await loadReportError()

    reportError(new Error('held while unknown'), eligible)
    hostTelemetryOptedOut.mockReturnValue(true)
    flushErrorReports()

    hostTelemetryEnabled.mockReturnValue(true)
    hostTelemetryOptedOut.mockReturnValue(false)
    flushErrorReports()

    expect(captureDesktopException).not.toHaveBeenCalled()
  })

  it('keeps an opted-out report for the other sinks', async () => {
    sentryLive(false)
    datadogLive(false)
    hostTelemetryEnabled.mockReturnValue(false)
    hostTelemetryOptedOut.mockReturnValue(true)
    installDesktopBridge()
    const { reportError, flushErrorReports } = await loadReportError()

    reportError(new Error('opted out'), eligible)
    datadogLive(true)
    flushErrorReports()

    expect(datadogMessages()).toEqual(['opted out'])
    expect(captureDesktopException).not.toHaveBeenCalled()
  })

  it('ignores a non-callable Desktop captureException', async () => {
    sentryLive(false)
    datadogLive(false)
    installDesktopBridge('not a function')
    const { reportError, flushErrorReports } = await loadReportError()

    expect(() =>
      reportError(new Error('early'), {
        surface: 'platform',
        errorType: 'resource_load_error',
      }),
    ).not.toThrow()

    datadogLive(true)
    flushErrorReports()
    expect(addError).toHaveBeenCalledOnce()
  })

  it('keeps a buffered report deliverable when the Desktop bridge is not an object', async () => {
    sentryLive(false)
    datadogLive(false)
    const { reportError, flushErrorReports } = await loadReportError()

    reportError(new Error('early'), {
      surface: 'platform',
      errorType: 'resource_load_error',
    })

    desktopTelemetry = 'invalid'
    expect(() => flushErrorReports()).not.toThrow()

    datadogLive(true)
    flushErrorReports()
    expect(addError).toHaveBeenCalledOnce()
  })

  it('does not throw out of flushErrorReports when the sink probe throws', async () => {
    sentryLive(false)
    datadogLive(false)
    const { reportError, flushErrorReports } = await loadReportError()

    reportError(new Error('early'), {
      surface: 'platform',
      errorType: 'resource_load_error',
    })
    hostTelemetryEnabled.mockImplementation(() => {
      throw new Error('storage is blocked')
    })

    expect(() => flushErrorReports()).not.toThrow()

    hostTelemetryEnabled.mockReturnValue(true)
    datadogLive(true)
    flushErrorReports()
    expect(addError).toHaveBeenCalledOnce()
  })

  it('buffers reports raised before any sink is live, then flushes them', async () => {
    sentryLive(false)
    datadogLive(false)
    const { reportError, flushErrorReports } = await loadReportError()

    reportError(new Error('early'), {
      surface: 'platform',
      errorType: 'resource_load_error',
    })
    expect(addError).not.toHaveBeenCalled()

    datadogLive(true)
    flushErrorReports()

    expect(addError).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'resource_load_error',
        message: 'early',
      }),
      expect.objectContaining({ error_type: 'resource_load_error' }),
    )
  })

  it('does not replay a buffered report twice', async () => {
    sentryLive(false)
    datadogLive(false)
    const { reportError, flushErrorReports } = await loadReportError()

    reportError(new Error('early'), {
      surface: 'platform',
      errorType: 'resource_load_error',
    })

    datadogLive(true)
    flushErrorReports()
    flushErrorReports()

    expect(addError).toHaveBeenCalledOnce()
  })

  it('retains the Datadog delivery when Sentry starts first on cloud', async () => {
    mockIsCloud.value = true
    datadogLive(false)
    const { reportError, flushErrorReports } = await loadReportError()
    const error = new Error('early assertion')

    reportError(error, {
      surface: 'platform',
      errorType: 'invariant_assert',
    })
    flushErrorReports()

    expect(captureException).toHaveBeenCalledOnce()
    expect(addError).not.toHaveBeenCalled()

    datadogLive(true)
    flushErrorReports()
    flushErrorReports()

    expect(captureException).toHaveBeenCalledOnce()
    expect(addError).toHaveBeenCalledOnce()
  })

  it('bounds the buffer so a boot-time error storm cannot grow without limit', async () => {
    sentryLive(false)
    datadogLive(false)
    const { reportError, flushErrorReports } = await loadReportError()

    reportEach(reportError, numbered('storm', 200), eligible)

    datadogLive(true)
    flushErrorReports()

    expect(datadogMessages()).toEqual(numbered('storm', 25))
  })

  it('retries a Sentry failure when excluded diagnostics fill the buffer', async () => {
    datadogLive(false)
    const { reportError, flushErrorReports } = await loadReportError()
    reportEach(reportError, numbered('excluded', 25), excludedFromSentry)
    captureException.mockImplementationOnce(() => {
      throw new Error('Sentry unavailable')
    })
    const failure = new Error('first-party failure')

    reportError(failure, {
      surface: 'platform',
      errorType: 'resource_load_error',
    })
    flushErrorReports()

    expect(captureException).toHaveBeenCalledTimes(2)
    expect(captureException).toHaveBeenLastCalledWith(
      failure,
      expect.anything(),
    )
    datadogLive(true)
    flushErrorReports()
    expect(addError).toHaveBeenCalledTimes(24)
  })

  it('evicts an excluded diagnostic, not an older report that needs Sentry', async () => {
    sentryLive(false)
    datadogLive(false)
    const { reportError, flushErrorReports } = await loadReportError()
    const older = new Error('older failure')
    const newer = new Error('newer failure')

    reportError(older, eligible)
    reportEach(reportError, numbered('excluded', 24), excludedFromSentry)
    reportError(newer, eligible)
    sentryLive(true)
    flushErrorReports()

    expect(captureException.mock.calls.map(([error]) => error)).toEqual([
      older,
      newer,
    ])
  })

  it('keeps excluded diagnostics when the incoming report already reached Sentry', async () => {
    mockIsCloud.value = true
    datadogLive(false)
    const { reportError, flushErrorReports } = await loadReportError()

    reportEach(reportError, numbered('excluded', 25), excludedFromSentry)
    reportError(new Error('sent to Sentry'), eligible)
    datadogLive(true)
    flushErrorReports()

    expect(captureException).toHaveBeenCalledOnce()
    expect(datadogMessages()).toEqual(numbered('excluded', 25))
  })

  it('normalizes a non-Error cause', async () => {
    const { reportError } = await loadReportError()

    reportError('just a string', {
      surface: 'platform',
      errorType: 'bootstrap_auth_wait_timeout',
    })

    expect(addError).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'bootstrap_auth_wait_timeout',
        message: 'just a string',
      }),
      expect.anything(),
    )
  })

  it('reports a browser out-of-memory throw as a warning', async () => {
    const { reportError } = await loadReportError()

    reportError('out of memory', eligible)

    expect(captureException).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: 'out of memory' }),
      expect.objectContaining({ level: 'warning' }),
    )
    expect(addError).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ level: 'warning' }),
    )
    expect(console.warn).toHaveBeenCalledOnce()
    expect(console.error).not.toHaveBeenCalled()
  })

  it('keeps the caller level for an Error that mentions memory', async () => {
    const { reportError } = await loadReportError()

    reportError(new Error('out of memory'), eligible)

    expect(captureException).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      expect.objectContaining({ level: undefined }),
    )
  })

  it('drops undefined tag values rather than forwarding them', async () => {
    const { reportError } = await loadReportError()

    reportError(new Error('boom'), {
      surface: 'platform',
      errorType: 'http_error',
      tags: { api_endpoint: '/settings/{key}', http_status: undefined },
    })

    const [, context] = addError.mock.calls[0]
    expect(context).not.toHaveProperty('http_status')
    expect(context).toMatchObject({ api_endpoint: '/settings/{key}' })
  })

  it('drops undefined context values from both sinks', async () => {
    const { reportError } = await loadReportError()

    reportError(new Error('boom'), {
      surface: 'platform',
      errorType: 'http_error',
      context: {
        requestId: 'abc123',
        retryAfter: undefined,
        attempts: 0,
        lastMessage: '',
        healthy: false,
        cause: null,
      },
    })

    const [, datadogContext] = addError.mock.calls[0]
    expect(datadogContext).not.toHaveProperty('retryAfter')
    expect(datadogContext).toMatchObject({
      requestId: 'abc123',
      attempts: 0,
      lastMessage: '',
      healthy: false,
      cause: null,
    })

    const [, sentryOptions] = captureException.mock.calls[0]
    expect(sentryOptions.extra).not.toHaveProperty('retryAfter')
    expect(sentryOptions.extra).toMatchObject({
      requestId: 'abc123',
      attempts: 0,
      lastMessage: '',
      healthy: false,
      cause: null,
    })
  })

  it('keeps caller tags out of reserved fields', async () => {
    sentryLive(false)
    datadogLive(false)
    installDesktopBridge()
    const { reportError } = await loadReportError()

    reportError(new Error('boom'), {
      surface: 'platform',
      errorType: 'http_error',
      tags: {
        level: 'warning',
        error_type: 'spoofed',
        surface: 'spoofed',
      },
    })

    const [, properties] = captureDesktopException.mock.calls[0]
    expect(properties).toEqual({
      error_type: 'http_error',
      surface: 'platform',
    })
  })

  it('does not throw out of flushErrorReports when a sink throws', async () => {
    sentryLive(false)
    datadogLive(false)
    const { reportError, flushErrorReports } = await loadReportError()

    reportError(new Error('early'), {
      surface: 'platform',
      errorType: 'resource_load_error',
    })

    datadogLive(true)
    addError.mockImplementation(() => {
      throw new Error('datadog exploded')
    })

    expect(() => flushErrorReports()).not.toThrow()
  })

  it('does not resend to Sentry when a buffered Datadog delivery fails', async () => {
    mockIsCloud.value = true
    sentryLive(false)
    datadogLive(false)
    const { reportError, flushErrorReports } = await loadReportError()

    reportError(new Error('cold boot'), {
      surface: 'platform',
      errorType: 'invariant_assert',
    })

    sentryLive(true)
    datadogLive(true)
    addError.mockImplementationOnce(() => {
      throw new Error('datadog exploded')
    })
    flushErrorReports()
    flushErrorReports()

    expect(captureException).toHaveBeenCalledOnce()
    expect(addError).toHaveBeenCalledTimes(2)
  })

  it.for([
    {
      mode: 'default',
      options: {
        surface: 'platform',
        errorType: 'invariant_assert',
      },
    },
    {
      mode: 'once per page',
      options: {
        surface: 'graph',
        errorType: 'graph_serialization_state_mismatch',
        sentryMode: 'once_per_page',
      },
    },
  ] as const)(
    'retries only Sentry when its cloud $mode delivery fails',
    async ({ options }) => {
      mockIsCloud.value = true
      captureException.mockImplementationOnce(() => {
        throw new Error('sentry exploded')
      })
      const { reportError, flushErrorReports } = await loadReportError()

      reportError(new Error('boom'), options)
      flushErrorReports()

      expect(captureException).toHaveBeenCalledTimes(2)
      expect(addError).toHaveBeenCalledOnce()
    },
  )

  it('writes the failure to the console so callers need no second sink', async () => {
    const { reportError } = await loadReportError()
    const error = new Error('listener failed')

    reportError(error, {
      surface: 'platform',
      errorType: 'canvas_layout_listener_failed',
    })

    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      `${REPORTED_ERROR_PREFIX}canvas_layout_listener_failed`,
      error,
    )
  })

  it('logs a warning-level report through console.warn', async () => {
    const { reportError } = await loadReportError()

    reportError(new Error('cookie denied'), {
      surface: 'platform',
      errorType: 'session_cookie_creation_failure',
      level: 'warning',
    })

    expect(console.warn).toHaveBeenCalledWith(
      `${REPORTED_ERROR_PREFIX}session_cookie_creation_failure`,
      expect.any(Error),
    )
    expect(console.error).not.toHaveBeenCalled()
  })

  it('skips the console line for a caller that already logged', async () => {
    const { reportError } = await loadReportError()

    reportError(new Error('[Assertion failed]: graph must exist'), {
      surface: 'platform',
      errorType: 'invariant_assert',
      logToConsole: false,
    })

    expect(console.error).not.toHaveBeenCalled()
    expect(addError).toHaveBeenCalledOnce()
  })

  it('logs a buffered report once, when it is raised', async () => {
    sentryLive(false)
    datadogLive(false)
    const { reportError, flushErrorReports } = await loadReportError()

    reportError(new Error('early'), {
      surface: 'platform',
      errorType: 'resource_load_error',
    })
    datadogLive(true)
    flushErrorReports()

    expect(console.error).toHaveBeenCalledOnce()
  })

  it('still reports to Datadog when Sentry throws', async () => {
    captureException.mockImplementation(() => {
      throw new Error('sentry exploded')
    })
    const { reportError } = await loadReportError()

    expect(() =>
      reportError(new Error('boom'), {
        surface: 'platform',
        errorType: 'bootstrap_auth_wait_timeout',
      }),
    ).not.toThrow()
    expect(addError).toHaveBeenCalledOnce()
  })

  it('delivers a report that re-enters through a sink once, then accepts the next report', async () => {
    const { reportError } = await loadReportError()
    const nested = new Error('Graph serialization state mismatch')
    captureException.mockImplementationOnce(() => {
      reportError(nested, {
        surface: 'platform',
        errorType: 'graph_serialization_state_mismatch',
      })
    })

    reportError(new Error('bad subgraph'), {
      surface: 'platform',
      errorType: 'subgraph_load_failure',
    })

    expect(captureException).toHaveBeenCalledOnce()
    expect(addError).toHaveBeenCalledOnce()
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('graph_serialization_state_mismatch'),
      nested,
    )

    reportError(new Error('later'), {
      surface: 'platform',
      errorType: 'http_error',
    })

    expect(captureException).toHaveBeenCalledTimes(2)
    expect(addError).toHaveBeenCalledTimes(2)
  })

  it('skips the console line for a suppressed re-entrant report that opted out', async () => {
    const { reportError } = await loadReportError()
    captureException.mockImplementationOnce(() => {
      reportError(new Error('nested'), {
        surface: 'platform',
        errorType: 'invariant_assert',
        logToConsole: false,
      })
    })

    reportError(new Error('outer'), {
      surface: 'platform',
      errorType: 'subgraph_load_failure',
      logToConsole: false,
    })

    expect(console.error).not.toHaveBeenCalled()
    expect(console.warn).not.toHaveBeenCalled()
  })

  it('logs a suppressed warning-level re-entrant report through console.warn', async () => {
    const { reportError } = await loadReportError()
    const nested = new Error('nested')
    captureException.mockImplementationOnce(() => {
      reportError(nested, {
        surface: 'platform',
        errorType: 'session_cookie_creation_failure',
        level: 'warning',
      })
    })

    reportError(new Error('outer'), {
      surface: 'platform',
      errorType: 'subgraph_load_failure',
      logToConsole: false,
    })

    expect(console.warn).toHaveBeenCalledExactlyOnceWith(
      `${REPORTED_ERROR_PREFIX}session_cookie_creation_failure (suppressed: raised while reporting)`,
      nested,
    )
    expect(console.error).not.toHaveBeenCalled()
  })
})
