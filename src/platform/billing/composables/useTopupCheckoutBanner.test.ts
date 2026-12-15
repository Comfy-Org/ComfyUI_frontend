import { reportError } from '@comfyorg/telemetry/reportError'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import { billingApi } from '@/platform/billing/api/billingApi'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'

import { useTopupCheckoutBanner } from './useTopupCheckoutBanner'

vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@/platform/billing/api/billingApi'))
vi.mock(import('@/platform/workspace/ports/workspaceIdentity'))
beforeEach(() => {
  vi.mocked(useWorkspaceIdentity).mockReturnValue(
    fromPartial({ workspaceTransitionGeneration: 0, activeWorkspaceId: 'w-1' })
  )
})

async function readTwice(first: unknown, second: unknown) {
  vi.mocked(billingApi.listTopupCheckouts)
    .mockRejectedValueOnce(first)
    .mockRejectedValueOnce(second)
  const enabled = ref(true)
  const scope = effectScope()
  scope.run(() => useTopupCheckoutBanner(enabled))
  await vi.waitFor(() =>
    expect(billingApi.listTopupCheckouts).toHaveBeenCalledOnce()
  )
  enabled.value = false
  await nextTick()
  enabled.value = true
  await vi.waitFor(() =>
    expect(billingApi.listTopupCheckouts).toHaveBeenCalledTimes(2)
  )
  await vi.waitFor(() => expect(reportError).toHaveBeenCalled())
  await new Promise((resolve) => setTimeout(resolve))
  scope.stop()
}

describe('useTopupCheckoutBanner failure reporting', () => {
  it('keeps an unanswered list read out of Sentry', async () => {
    const timeout = new DOMException('signal timed out', 'TimeoutError')
    await readTwice(timeout, timeout)

    expect(reportError).toHaveBeenCalledExactlyOnceWith(timeout, {
      errorType: 'topup_checkout_read_failed',
      surface: 'billing',
      sentryMode: 'never'
    })
  })

  it('still reports an answered failure after an unanswered one', async () => {
    const dropped = new WorkspaceApiError('Failed to fetch')
    const gateway = new WorkspaceApiError(
      'REQUEST_FAILED',
      502,
      'REQUEST_FAILED'
    )
    await readTwice(dropped, gateway)

    expect(reportError).toHaveBeenCalledTimes(2)
    expect(reportError).toHaveBeenLastCalledWith(gateway, {
      errorType: 'topup_checkout_read_failed',
      surface: 'billing'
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

  it('reports a malformed list answer once', async () => {
    vi.mocked(billingApi.listTopupCheckouts).mockResolvedValueOnce(
      fromAny({ checkouts: null })
    )
    const scope = effectScope()
    scope.run(() => useTopupCheckoutBanner(ref(true)))
    await vi.waitFor(() => expect(reportError).toHaveBeenCalled())
    scope.stop()

    expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(TypeError), {
      errorType: 'topup_checkout_read_failed',
      surface: 'billing'
    })
  })
})
