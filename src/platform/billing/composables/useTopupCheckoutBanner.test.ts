import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import type { AxiosAdapter } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import { billingApi } from '@/platform/billing/api/billingApi'
import { useTopupCheckoutBanner as useLegacyBanner } from '@/platform/billing/legacy160/platform/billing/composables/useTopupCheckoutBanner'
import { requestAuth } from '@/platform/remote/ingest/ingestApi'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'

import { useTopupCheckoutBanner } from './useTopupCheckoutBanner'

vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@/platform/remote/ingest/ingestApi'), { spy: true })
vi.mock(import('@/platform/remote/ingest/ingestApiUrl'), () => ({
  ingestApiUrl: (path: string) => path,
}))
vi.mock(import('@/platform/workspace/ports/workspaceIdentity'))
beforeEach(() => {
  vi.mocked(useWorkspaceIdentity).mockReturnValue(
    fromPartial({ workspaceTransitionGeneration: 0, activeWorkspaceId: 'w-1' }),
  )
})

describe.for([
  ['current', useTopupCheckoutBanner],
  ['legacy', useLegacyBanner],
] as const)('%s useTopupCheckoutBanner failure reporting', ([, useBanner]) => {
  beforeEach(() => {
    const list = vi.spyOn(billingApi, 'listTopupCheckouts')
    return () => {
      list.mockRestore()
    }
  })
  async function readTwice(first: unknown, second: unknown) {
    vi.mocked(billingApi.listTopupCheckouts)
      .mockRejectedValueOnce(first)
      .mockRejectedValueOnce(second)
    await triggerTwoReads()
  }

  async function triggerTwoReads() {
    const enabled = ref(true)
    const scope = effectScope()
    try {
      scope.run(() => useBanner(enabled))
      await vi.waitFor(() =>
        expect(billingApi.listTopupCheckouts).toHaveBeenCalledOnce(),
      )
      enabled.value = false
      await nextTick()
      enabled.value = true
      await vi.waitFor(() =>
        expect(billingApi.listTopupCheckouts).toHaveBeenCalledTimes(2),
      )
      await Promise.allSettled(
        vi
          .mocked(billingApi.listTopupCheckouts)
          .mock.results.map((result) => result.value),
      )
    } finally {
      scope.stop()
    }
  }

  it('keeps an unanswered list read out of Sentry', async () => {
    const timeout = new DOMException('signal timed out', 'TimeoutError')
    await readTwice(timeout, timeout)

    expect(reportError).toHaveBeenCalledExactlyOnceWith(timeout, {
      errorType: 'topup_checkout_read_failed',
      surface: 'billing',
      sentryMode: 'never',
    })
  })

  it('still reports an answered failure after an unanswered one', async () => {
    const dropped = new WorkspaceApiError('Failed to fetch')
    const gateway = new WorkspaceApiError(
      'REQUEST_FAILED',
      502,
      'REQUEST_FAILED',
    )
    await readTwice(dropped, gateway)

    expect(reportError).toHaveBeenCalledTimes(2)
    expect(reportError).toHaveBeenLastCalledWith(gateway, {
      errorType: 'topup_checkout_read_failed',
      surface: 'billing',
    })
  })

  it('does not resend a failed read as an unhandled global error', async () => {
    const globalReportError = vi.fn()
    vi.stubGlobal('reportError', globalReportError)
    try {
      const dropped = new WorkspaceApiError('Failed to fetch')
      await readTwice(dropped, dropped)

      expect(globalReportError).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('reports repeated malformed list answers only once', async () => {
    const payload: unknown = { checkouts: null }
    const adapter = vi.fn<AxiosAdapter>(async (config) => ({
      config,
      data: JSON.stringify(payload),
      status: 200,
      statusText: 'OK',
      headers: {},
    }))
    vi.mocked(requestAuth).mockResolvedValue({ adapter, headers: {} })

    await triggerTwoReads()

    expect(adapter).toHaveBeenCalledTimes(2)
    expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(TypeError), {
      errorType: 'topup_checkout_read_failed',
      surface: 'billing',
    })
  })
})
