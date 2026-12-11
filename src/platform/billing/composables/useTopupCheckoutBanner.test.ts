import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { useDocumentVisibility } from '@vueuse/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'

import { billingApi } from '@/platform/billing/api/billingApi'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'

import { useTopupCheckoutBanner } from './useTopupCheckoutBanner'

vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@/platform/billing/api/billingApi'))
vi.mock(import('@/platform/workspace/ports/workspaceIdentity'))
vi.mock(import('@vueuse/core'), async (importOriginal) => ({
  ...(await importOriginal()),
  useDocumentVisibility: vi.fn()
}))

const visibility = ref<DocumentVisibilityState>('visible')

beforeEach(() => {
  visibility.value = 'visible'
  vi.mocked(useDocumentVisibility).mockReturnValue(visibility)
  vi.mocked(useWorkspaceIdentity).mockReturnValue(
    fromPartial({ workspaceTransitionGeneration: 0, activeWorkspaceId: 'w-1' })
  )
})

async function readTwice(first: unknown, second: unknown) {
  vi.mocked(billingApi.listTopupCheckouts)
    .mockRejectedValueOnce(first)
    .mockRejectedValueOnce(second)
  const scope = effectScope()
  scope.run(() => useTopupCheckoutBanner(true))
  await vi.waitFor(() =>
    expect(billingApi.listTopupCheckouts).toHaveBeenCalledOnce()
  )
  visibility.value = 'hidden'
  await Promise.resolve()
  visibility.value = 'visible'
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
})
