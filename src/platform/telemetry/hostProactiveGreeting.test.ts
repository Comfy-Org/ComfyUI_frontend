import type { ErrorReporterDependencies } from '@comfyorg/telemetry/reportError'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { reportedError } from '@/testing/reportedError'

vi.unmock(import('@comfyorg/telemetry/reportError'))
const { configureErrorReporter } =
  await import('@comfyorg/telemetry/reportError')
const captureException = vi.fn<ErrorReporterDependencies['captureException']>()
const distribution = vi.hoisted(() => ({ isCloud: true }))
vi.mock(import('@/platform/distribution/types'), () => distribution)
beforeEach(() => {
  distribution.isCloud = true
  configureErrorReporter({
    captureException,
    isSentryEnabled: () => true,
    isCloud: () => false,
    isHostTelemetryEnabled: () => false,
    getDesktopTelemetry: () => undefined,
  })
})

import {
  getHostProactiveGreetingAdmission,
  requiresHostProactiveGreetingAdmission,
  subscribeToHostProactiveGreetingAdmission,
  supportsHostProactiveGreeting,
} from './hostProactiveGreeting'

afterEach(() => {
  delete window.__comfyDesktop2
})

function installHost(
  getProactiveGreetingAdmission: (userId: string) => Promise<unknown>,
  onProactiveGreetingAdmissionChanged = () => () => undefined,
) {
  window.__comfyDesktop2 = {
    Telemetry: Object.assign(
      { capture: vi.fn() },
      {
        proactiveGreetingExperimentVersion: 2,
        getProactiveGreetingAdmission,
        enrollProactiveGreeting: async () => true,
        onProactiveGreetingAdmissionChanged,
      },
    ),
  }
}

it.for([
  { cloud: true, bridge: undefined, required: false },
  { cloud: false, bridge: undefined, required: true },
  { cloud: true, bridge: { Telemetry: { capture: vi.fn() } }, required: true },
  { cloud: false, bridge: { Telemetry: { capture: vi.fn() } }, required: true },
])(
  'requires host admission for cloud=$cloud bridge=$bridge',
  ({ cloud, bridge, required }) => {
    distribution.isCloud = cloud
    window.__comfyDesktop2 = bridge
    expect(requiresHostProactiveGreetingAdmission()).toBe(required)
  },
)

it('leaves ordinary browsers and old hosts outside the experiment', async () => {
  expect(supportsHostProactiveGreeting()).toBe(false)
  expect(await getHostProactiveGreetingAdmission('user-a')).toBe('denied')
  window.__comfyDesktop2 = {
    isRemote: () => false,
    Telemetry: Object.assign(
      { capture: vi.fn() },
      {
        proactiveGreetingExperimentVersion: 1,
        canEnrollProactiveGreeting: async () => true,
      },
    ),
  }
  expect(supportsHostProactiveGreeting()).toBe(false)
  expect(await getHostProactiveGreetingAdmission('user-a')).toBe('denied')
})

it.for([
  { response: 'allowed', expected: 'allowed' },
  { response: 'verify-firebase', expected: 'verify-firebase' },
  { response: 'denied', expected: 'denied' },
  { response: true, expected: 'denied' },
  { response: undefined, expected: 'denied' },
])(
  'uses only supported Desktop admission outcomes: $response',
  async ({ response, expected }) => {
    const getProactiveGreetingAdmission = vi.fn().mockResolvedValue(response)
    installHost(getProactiveGreetingAdmission)
    expect(supportsHostProactiveGreeting()).toBe(true)
    expect(await getHostProactiveGreetingAdmission('user-a')).toBe(expected)
    expect(getProactiveGreetingAdmission).toHaveBeenCalledExactlyOnceWith(
      'user-a',
      undefined,
    )
    expect(captureException).not.toHaveBeenCalled()
  },
)

it('does not warn when an aborted admission request later rejects', async () => {
  let rejectAdmission!: (error: Error) => void
  installHost(
    vi.fn(
      () =>
        new Promise((_resolve, reject) => {
          rejectAdmission = reject
        }),
    ),
  )
  const controller = new AbortController()
  const admission = getHostProactiveGreetingAdmission(
    'user-a',
    undefined,
    controller.signal,
  )

  controller.abort()
  rejectAdmission(new Error('closed panel'))

  await expect(admission).resolves.toBe('denied')
  expect(captureException).not.toHaveBeenCalled()
})

it('fails closed and reports a sanitized warning once when host admission throws', async () => {
  installHost(
    vi.fn().mockRejectedValue(new Error('disconnected for user-a, token-a')),
  )

  expect(await getHostProactiveGreetingAdmission('user-a', 'token-a')).toBe(
    'denied',
  )
  expect(await getHostProactiveGreetingAdmission('user-b', 'token-b')).toBe(
    'denied',
  )
  expect(captureException).toHaveBeenCalledExactlyOnceWith(
    ...reportedError(
      new Error('Desktop proactive greeting bridge call failed'),
      {
        level: 'warning',
        errorType: 'failure_in_desktop_proactive_greeting_bridge',
        surface: 'agent',
        tags: { operation: 'admission' },
      },
      { exact: true },
    ),
  )
})

it('warns once when subscription setup or disposal throws', () => {
  installHost(
    async () => 'allowed',
    () => () => {
      throw new Error('disconnected during cleanup')
    },
  )
  const unsubscribe = subscribeToHostProactiveGreetingAdmission(vi.fn())
  expect(unsubscribe).toEqual(expect.any(Function))
  unsubscribe!()
  unsubscribe!()

  installHost(
    async () => 'allowed',
    () => {
      throw new Error('unavailable for workspace-a')
    },
  )

  expect(subscribeToHostProactiveGreetingAdmission(vi.fn())).toBeUndefined()
  expect(subscribeToHostProactiveGreetingAdmission(vi.fn())).toBeUndefined()
  expect(captureException).toHaveBeenCalledExactlyOnceWith(
    ...reportedError(
      new Error('Desktop proactive greeting bridge call failed'),
      {
        level: 'warning',
        errorType: 'failure_in_desktop_proactive_greeting_bridge',
        surface: 'agent',
        tags: { operation: 'subscribe' },
      },
      { exact: true },
    ),
  )
})

it('uses live Desktop admission regardless of frontend telemetry config', async () => {
  const getProactiveGreetingAdmission = vi.fn().mockResolvedValue('allowed')
  installHost(getProactiveGreetingAdmission)
  expect(await getHostProactiveGreetingAdmission('user-a')).toBe('allowed')
  expect(getProactiveGreetingAdmission).toHaveBeenCalledExactlyOnceWith(
    'user-a',
    undefined,
  )
})
