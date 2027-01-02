import type { SubscriptionPaymentRecovery } from '@comfyorg/account-core/billing'
import { OPERATION_POLL_TIMING } from '@comfyorg/account-core/billing'
import { reportError } from '@comfyorg/telemetry/reportError'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Mock } from 'vitest'
import { computed, effectScope, nextTick, shallowRef } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { billingApi } from '@/platform/billing/api/billingApi'
import type { BillingTab } from '@/platform/billing/billingTab'
import { reserveBillingTab } from '@/platform/billing/billingTab'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useSubscriptionPaymentRecovery } from '@/platform/billing/composables/useSubscriptionPaymentRecovery'
import { registerRefreshOnReturn } from '@/platform/billing/refreshOnReturn'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@/platform/billing/api/billingApi'))
vi.mock(import('@/platform/billing/composables/useBillingContext'))
vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))
vi.mock(import('@/platform/billing/billingTab'), () => ({
  reserveBillingTab: vi.fn(),
}))
vi.mock(import('@/platform/billing/refreshOnReturn'), () => ({
  registerRefreshOnReturn: vi.fn(() => () => {}),
}))

const SIGNUP_OP = 'op-signup'
const INVOICE_URL = 'https://invoice.stripe.example/i/signup'
const PENDING_SIGNUP_OPERATION: Awaited<
  ReturnType<typeof billingApi.getBillingOpStatus>
> = {
  id: SIGNUP_OP,
  started_at: '2026-11-05T17:15:54Z',
  status: 'pending',
  action_url: INVOICE_URL,
}

const SECRET_ONLY_SIGNUP_OPERATION: Awaited<
  ReturnType<typeof billingApi.getBillingOpStatus>
> = {
  id: SIGNUP_OP,
  started_at: '2026-11-05T17:15:54Z',
  status: 'pending',
  payment_intent_client_secret: 'pi_signup_secret',
  plan: { slug: 'creator-monthly', duration: 'MONTHLY', tier: 'CREATOR' },
}

function serveBillingWebDestination() {
  useRemoteConfigStore().acceptConfig(
    {
      hosted_billing_destination: 'billing_web',
      billing_web_url: 'https://billing.comfy.org',
    },
    false,
  )
}

function trackedTab(): BillingTab & { opened: string[]; closed: boolean } {
  const tab = {
    opened: [] as string[],
    closed: false,
    navigate: (url: string) => {
      tab.opened.push(url)
    },
    close: () => {
      tab.closed = true
    },
  }
  return tab
}

function serveRecovery(served: boolean) {
  const context = useBillingContext()
  context.fetchStatusFresh = vi.fn(async () => true)
  context.subscriptionPaymentRecovery = computed(() =>
    served ? { billing_op_id: SIGNUP_OP, reason: 'payment_required' } : null,
  )
  vi.mocked(useBillingContext).mockReturnValue(context)
  return context
}

function serveLiveRecovery() {
  const recovery = shallowRef<SubscriptionPaymentRecovery | null>({
    billing_op_id: SIGNUP_OP,
    reason: 'payment_required',
  })
  const context = useBillingContext()
  context.subscriptionPaymentRecovery = computed(() => recovery.value)
  vi.mocked(useBillingContext).mockReturnValue(context)
  return recovery
}

function trackArmedReturnRefreshes() {
  const stops: Mock<() => void>[] = []
  vi.mocked(registerRefreshOnReturn).mockImplementation(() => {
    const stop = vi.fn<() => void>()
    stops.push(stop)
    return stop
  })
  return () => stops.filter((stop) => stop.mock.calls.length === 0).length
}

function openPricingDialog() {
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const dialog = scope.run(() => useSubscriptionPaymentRecovery())
  if (!dialog) throw new Error('pricing dialog scope did not run')
  return { finishPayment: dialog.finishPayment, close: () => scope.stop() }
}

async function payFromClosedDialogs(attempts: number) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const dialog = openPricingDialog()
    await dialog.finishPayment()
    dialog.close()
  }
}

function deferNextOperationLookup() {
  let settle = () => {}
  vi.mocked(billingApi.getBillingOpStatus).mockReturnValueOnce(
    new Promise((resolve) => {
      settle = () => resolve(PENDING_SIGNUP_OPERATION)
    }),
  )
  return () => settle()
}

function toastKinds() {
  return useToast().toasts.map((toast) => toast.kind)
}

describe('useSubscriptionPaymentRecovery', () => {
  beforeEach(() => {
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue(
      PENDING_SIGNUP_OPERATION,
    )
  })

  it('opens the served invoice payment page for the bound signup operation', async () => {
    serveRecovery(true)
    const tab = trackedTab()
    vi.mocked(reserveBillingTab).mockReturnValue(tab)

    await useSubscriptionPaymentRecovery().finishPayment()

    expect(billingApi.getBillingOpStatus).toHaveBeenCalledWith(SIGNUP_OP)
    expect(tab.opened).toEqual([INVOICE_URL])
    expect(tab.closed).toBe(false)
    expect(toastKinds()).toEqual([])
  })

  it('keeps a non-HTTPS payment page from opening', async () => {
    serveRecovery(true)
    const tab = trackedTab()
    vi.mocked(reserveBillingTab).mockReturnValue(tab)
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
      ...PENDING_SIGNUP_OPERATION,
      action_url: 'http://invoice.stripe.example/i/signup',
    })

    const recovery = useSubscriptionPaymentRecovery()
    await nextTick()
    await recovery.finishPayment()

    expect(recovery.recoveryPaymentPage.value.kind).toBe('unavailable')
    expect(tab.opened).toEqual([])
    expect(tab.closed).toBe(true)
  })

  it('re-reads plans, status and capabilities when the customer returns from paying', async () => {
    const context = serveRecovery(true)
    vi.mocked(reserveBillingTab).mockReturnValue(trackedTab())

    await useSubscriptionPaymentRecovery().finishPayment()
    const [refresh] = vi.mocked(registerRefreshOnReturn).mock.calls[0]
    await refresh(new Event('focus'))

    expect(context.fetchPlans).toHaveBeenCalledOnce()
    expect(context.fetchStatus).toHaveBeenCalledOnce()
    expect(useBillingCapabilities().refresh).toHaveBeenCalledOnce()
  })

  it('disarms the return refresh once the server stops serving the recovery', async () => {
    const recovery = shallowRef<SubscriptionPaymentRecovery | null>({
      billing_op_id: SIGNUP_OP,
      reason: 'payment_required',
    })
    const context = useBillingContext()
    context.subscriptionPaymentRecovery = computed(() => recovery.value)
    vi.mocked(useBillingContext).mockReturnValue(context)
    vi.mocked(reserveBillingTab).mockReturnValue(trackedTab())
    const stopRefresh = vi.fn()
    vi.mocked(registerRefreshOnReturn).mockReturnValue(stopRefresh)

    await useSubscriptionPaymentRecovery().finishPayment()
    recovery.value = null
    await nextTick()

    expect(stopRefresh).toHaveBeenCalledOnce()
  })

  it('keeps the refresh armed from the plans copy when a surface reading the status copy is served no recovery', async () => {
    serveRecovery(true)
    vi.mocked(reserveBillingTab).mockReturnValue(trackedTab())
    const stopRefresh = vi.fn()
    vi.mocked(registerRefreshOnReturn).mockReturnValue(stopRefresh)

    await useSubscriptionPaymentRecovery().finishPayment()
    useSubscriptionPaymentRecovery('status')
    await nextTick()

    expect(stopRefresh).not.toHaveBeenCalled()
  })

  it('keeps the return refresh armed after the pricing dialog closes while the payment stays pending', async () => {
    const context = serveRecovery(true)
    vi.mocked(reserveBillingTab).mockReturnValue(trackedTab())
    const stopRefresh = vi.fn()
    vi.mocked(registerRefreshOnReturn).mockReturnValue(stopRefresh)
    const scope = effectScope()

    await scope.run(() => useSubscriptionPaymentRecovery())?.finishPayment()
    scope.stop()
    const [refresh] = vi.mocked(registerRefreshOnReturn).mock.calls[0]
    await refresh(new Event('focus'))

    expect(stopRefresh).not.toHaveBeenCalled()
    expect(context.fetchPlans).toHaveBeenCalledOnce()
    expect(context.fetchStatus).toHaveBeenCalledOnce()
    expect(useBillingCapabilities().refresh).toHaveBeenCalledOnce()
  })

  it('closes the tab and re-reads billing when the operation no longer has a payment page', async () => {
    const context = serveRecovery(true)
    const tab = trackedTab()
    vi.mocked(reserveBillingTab).mockReturnValue(tab)
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
      id: SIGNUP_OP,
      started_at: '2026-11-05T17:15:54Z',
      status: 'succeeded',
    })

    await useSubscriptionPaymentRecovery().finishPayment()

    expect(tab.closed).toBe(true)
    expect(tab.opened).toEqual([])
    expect(toastKinds()).toEqual(['error'])
    expect(context.fetchPlans).toHaveBeenCalledOnce()
  })

  it('closes the tab and reports a failed operation read', async () => {
    serveRecovery(true)
    const tab = trackedTab()
    vi.mocked(reserveBillingTab).mockReturnValue(tab)
    const failure = new Error('network down')
    vi.mocked(billingApi.getBillingOpStatus).mockRejectedValue(failure)

    await useSubscriptionPaymentRecovery().finishPayment()

    expect(tab.closed).toBe(true)
    expect(reportError).toHaveBeenCalledWith(
      failure,
      expect.objectContaining({
        errorType: 'error_reading_signup_payment_recovery_action',
      }),
    )
    expect(toastKinds()).toEqual(['error'])
  })

  it('warns about a blocked popup and opens nothing', async () => {
    serveRecovery(true)
    vi.mocked(reserveBillingTab).mockReturnValue(null)

    await useSubscriptionPaymentRecovery().finishPayment()

    expect(registerRefreshOnReturn).not.toHaveBeenCalled()
    expect(toastKinds()).toEqual(['warning'])
  })

  it('names the plan the bound signup operation targets', async () => {
    serveRecovery(true)
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
      id: SIGNUP_OP,
      started_at: '2026-11-05T17:15:54Z',
      status: 'pending',
      plan: { slug: 'creator-monthly', duration: 'MONTHLY', tier: 'CREATOR' },
    })

    const { recoveryPlanTier } = useSubscriptionPaymentRecovery()

    await vi.waitFor(() => expect(recoveryPlanTier.value).toBe('CREATOR'))
    expect(billingApi.getBillingOpStatus).toHaveBeenCalledWith(SIGNUP_OP)
  })

  it('reads the payment page as loading until the bound signup operation serves a hosted page', async () => {
    serveRecovery(true)

    const { recoveryPaymentPage } = useSubscriptionPaymentRecovery()

    expect(recoveryPaymentPage.value).toEqual({ kind: 'loading' })
    await vi.waitFor(() =>
      expect(recoveryPaymentPage.value).toEqual({ kind: 'hostedPage' }),
    )
  })

  it('links billing-web checkout for the served plan when the operation serves only a client secret', async () => {
    serveRecovery(true)
    serveBillingWebDestination()
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-signup' })
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue(
      SECRET_ONLY_SIGNUP_OPERATION,
    )

    const { recoveryPaymentPage } = useSubscriptionPaymentRecovery()

    await vi.waitFor(() =>
      expect(recoveryPaymentPage.value).toEqual({
        kind: 'clientSecretOnly',
        checkoutUrl:
          'https://billing.comfy.org/v1/checkout?product=comfyui&return_to=comfyui_workspace&plan=creator-monthly&workspace=ws-signup&operation=op-signup',
      }),
    )
  })

  it('discards a mismatched operation even when it says it can be canceled', async () => {
    serveRecovery(true)
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
      ...PENDING_SIGNUP_OPERATION,
      id: 'different-operation',
      cancelable: true,
    })
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const recovery = scope.run(() => useSubscriptionPaymentRecovery())!
    await nextTick()
    expect(recovery.recoveryPaymentPage.value.kind).toBe('unavailable')
    expect(recovery.canCancel.value).toBe(false)
    expect(recovery.supportUrl.value).toContain(SIGNUP_OP)
  })

  it('polls the same cancellation through a missing read and keeps payment locked', async () => {
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: 'ws-cancel-poll',
    })
    serveRecovery(true)
    const operation = { ...PENDING_SIGNUP_OPERATION, cancelable: true }
    vi.mocked(billingApi.getBillingOpStatus)
      .mockResolvedValueOnce(operation)
      .mockRejectedValueOnce(new Error('temporarily unavailable'))
      .mockResolvedValueOnce({ ...operation, cancelable: false })
      .mockResolvedValueOnce({ ...operation, status: 'failed' })
    vi.mocked(billingApi.cancelBillingOp).mockResolvedValue(undefined)
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const recovery = scope.run(() => useSubscriptionPaymentRecovery())!
    await nextTick()
    expect(recovery.canCancel.value).toBe(true)

    vi.useFakeTimers()
    try {
      const result = recovery.cancelPayment()
      await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.initialMs * 2)
      expect(recovery.isCanceling.value).toBe(true)
      expect(recovery.recoveryPaymentPage.value.kind).toBe('unavailable')
      expect(billingApi.cancelBillingOp).toHaveBeenCalledExactlyOnceWith(
        SIGNUP_OP,
        expect.any(AbortSignal),
      )

      await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.initialMs)
      await result
      expect(recovery.isCanceling.value).toBe(false)
      expect(recovery.canCancel.value).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops polling after unanswered reads and keeps payment locked across billing surfaces', async () => {
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: 'ws-cancel-unavailable',
    })
    const billing = serveRecovery(true)
    billing.statusPaymentRecovery = billing.subscriptionPaymentRecovery
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
      ...PENDING_SIGNUP_OPERATION,
      cancelable: true,
    })
    vi.mocked(billingApi.cancelBillingOp).mockResolvedValue(undefined)
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const recovery = scope.run(() => useSubscriptionPaymentRecovery())!
    const billingSurface = scope.run(() =>
      useSubscriptionPaymentRecovery('status'),
    )!
    await nextTick()
    expect(billingSurface.recoveryPaymentPage.value.kind).toBe('hostedPage')
    vi.mocked(billingApi.getBillingOpStatus).mockRejectedValue(
      new Error('temporarily unavailable'),
    )

    vi.useFakeTimers()
    try {
      const cancel = recovery.cancelPayment()
      expect(recovery.isCanceling.value).toBe(true)
      await vi.advanceTimersByTimeAsync(30_000)
      await cancel

      expect(recovery.isCanceling.value).toBe(false)
      expect(billingSurface.recoveryPaymentPage.value.kind).toBe('unavailable')
      expect(billingSurface.canRecheckCancellation.value).toBe(true)
      const reads = vi.mocked(billingApi.getBillingOpStatus).mock.calls.length
      await vi.advanceTimersByTimeAsync(30_000)
      expect(billingApi.getBillingOpStatus).toHaveBeenCalledTimes(reads)

      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        ...PENDING_SIGNUP_OPERATION,
        status: 'failed',
      })
      await billingSurface.recheckCancellation()
      expect(billingSurface.canRecheckCancellation.value).toBe(false)
      expect(billingApi.cancelBillingOp).toHaveBeenCalledExactlyOnceWith(
        SIGNUP_OP,
        expect.any(AbortSignal),
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it.for(['request', 'read'] as const)(
    'lets the user recheck when a cancellation %s hangs past the deadline',
    async (hangs) => {
      Object.assign(useTeamWorkspaceStore(), {
        activeWorkspaceId: 'ws-cancel-hung-' + hangs,
      })
      serveRecovery(true)
      vi.mocked(billingApi.getBillingOpStatus)
        .mockResolvedValueOnce({
          ...PENDING_SIGNUP_OPERATION,
          cancelable: true,
        })
        .mockReturnValue(new Promise(() => {}))
      vi.mocked(billingApi.cancelBillingOp).mockReturnValue(
        hangs === 'request'
          ? new Promise(() => {})
          : Promise.resolve(undefined),
      )
      const scope = effectScope()
      onTestFinished(() => scope.stop())
      const recovery = scope.run(() => useSubscriptionPaymentRecovery())!
      await nextTick()

      vi.useFakeTimers()
      try {
        const cancel = recovery.cancelPayment()
        await vi.advanceTimersByTimeAsync(30_000)
        await cancel

        const signal = vi.mocked(billingApi.cancelBillingOp).mock.calls[0]?.[1]
        expect(signal?.aborted).toBe(true)
        expect(recovery.isCanceling.value).toBe(false)
        expect(recovery.canRecheckCancellation.value).toBe(true)
        expect(recovery.recoveryPaymentPage.value.kind).toBe('unavailable')
      } finally {
        vi.useRealTimers()
      }
    },
  )

  it('allows another cancel after the poll limit if the exact payment is still cancelable', async () => {
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: 'ws-cancel-still-cancelable',
    })
    serveRecovery(true)
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
      ...PENDING_SIGNUP_OPERATION,
      cancelable: true,
    })
    vi.mocked(billingApi.cancelBillingOp).mockResolvedValue(undefined)
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const recovery = scope.run(() => useSubscriptionPaymentRecovery())!
    await nextTick()

    vi.useFakeTimers()
    try {
      const cancel = recovery.cancelPayment()
      await vi.advanceTimersByTimeAsync(30_000)
      await cancel

      expect(recovery.canCancel.value).toBe(true)
      expect(recovery.canRecheckCancellation.value).toBe(false)
      expect(recovery.recoveryPaymentPage.value.kind).toBe('unavailable')
      expect(billingApi.cancelBillingOp).toHaveBeenCalledExactlyOnceWith(
        SIGNUP_OP,
        expect.any(AbortSignal),
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it.for([409, 422])(
    'rechecks a refused cancel once and releases the shared lock (%s)',
    async (status) => {
      Object.assign(useTeamWorkspaceStore(), {
        activeWorkspaceId: `ws-cancel-refused-${status}`,
      })
      serveRecovery(true)
      const pending = { ...PENDING_SIGNUP_OPERATION, cancelable: true }
      vi.mocked(billingApi.getBillingOpStatus)
        .mockResolvedValueOnce(pending)
        .mockResolvedValue({ ...pending, cancelable: false })
      vi.mocked(billingApi.cancelBillingOp).mockRejectedValueOnce(
        new WorkspaceApiError(
          'Payment is processing',
          status,
          'PAYMENT_IN_FLIGHT',
        ),
      )
      const scope = effectScope()
      onTestFinished(() => scope.stop())
      const recovery = scope.run(() => useSubscriptionPaymentRecovery())!
      await nextTick()

      vi.useFakeTimers()
      try {
        const cancel = recovery.cancelPayment()
        await vi.advanceTimersByTimeAsync(1500)
        await cancel

        expect(recovery.isCanceling.value).toBe(false)
        expect(recovery.canCancel.value).toBe(false)
        expect(toastKinds()).toEqual(['warning'])
        expect(reportError).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(45000)
        expect(billingApi.getBillingOpStatus).toHaveBeenCalledTimes(2)
      } finally {
        vi.useRealTimers()
      }
    },
  )

  it.for(['workspace changes', 'dialog closes'] as const)(
    'stops polling and preserves the payment lock when the %s',
    async (reason) => {
      const workspace = useTeamWorkspaceStore()
      const workspaceId = `ws-cancel-${reason}`
      Object.assign(workspace, { activeWorkspaceId: workspaceId })
      serveRecovery(true)
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
        ...PENDING_SIGNUP_OPERATION,
        cancelable: true,
      })
      vi.mocked(billingApi.cancelBillingOp).mockResolvedValue(undefined)
      const scope = effectScope()
      onTestFinished(() => scope.stop())
      const recovery = scope.run(() => useSubscriptionPaymentRecovery())!
      await nextTick()

      vi.useFakeTimers()
      try {
        const cancel = recovery.cancelPayment()
        await vi.advanceTimersByTimeAsync(1500)
        expect(recovery.isCanceling.value).toBe(true)
        if (reason === 'dialog closes') scope.stop()
        else Object.assign(workspace, { activeWorkspaceId: 'ws-other' })
        await nextTick()
        const reads = vi.mocked(billingApi.getBillingOpStatus).mock.calls.length
        await vi.advanceTimersByTimeAsync(45000)
        await cancel
        expect(billingApi.getBillingOpStatus).toHaveBeenCalledTimes(reads)

        Object.assign(workspace, { activeWorkspaceId: workspaceId })
        const reopened = effectScope()
        onTestFinished(() => reopened.stop())
        const fresh = reopened.run(() => useSubscriptionPaymentRecovery())!
        await nextTick()
        await vi.advanceTimersByTimeAsync(0)
        expect(fresh.isCanceling.value).toBe(false)
        expect(fresh.canRecheckCancellation.value).toBe(true)
        expect(fresh.recoveryPaymentPage.value.kind).toBe('unavailable')
        expect(fresh.canCancel.value).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    },
  )

  it('keeps checkout locked when the dialog closes before the cancellation POST answers', async () => {
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: 'ws-cancel-posting',
    })
    serveRecovery(true)
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
      ...PENDING_SIGNUP_OPERATION,
      cancelable: true,
    })
    let completePost = () => {}
    vi.mocked(billingApi.cancelBillingOp).mockReturnValueOnce(
      new Promise((resolve) => {
        completePost = () => resolve(undefined)
      }),
    )
    const original = effectScope()
    onTestFinished(() => original.stop())
    const recovery = original.run(() => useSubscriptionPaymentRecovery())!
    await nextTick()
    const cancel = recovery.cancelPayment()
    original.stop()

    const reopened = effectScope()
    onTestFinished(() => reopened.stop())
    const fresh = reopened.run(() => useSubscriptionPaymentRecovery())!
    expect(fresh.recoveryPaymentPage.value.kind).toBe('unavailable')
    expect(fresh.isCanceling.value).toBe(true)
    completePost()
    await cancel

    expect(fresh.canRecheckCancellation.value).toBe(true)
    expect(fresh.recoveryPaymentPage.value.kind).toBe('unavailable')
  })

  it('discards a Finish payment read that started before cancellation', async () => {
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: 'ws-finish-races-cancel',
    })
    serveRecovery(true)
    const tab = trackedTab()
    vi.mocked(reserveBillingTab).mockReturnValue(tab)
    const pending = { ...PENDING_SIGNUP_OPERATION, cancelable: true }
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue(pending)
    vi.mocked(billingApi.cancelBillingOp).mockResolvedValue(undefined)
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const recovery = scope.run(() => useSubscriptionPaymentRecovery())!
    await nextTick()

    const finishLookup = deferNextOperationLookup()
    const finish = recovery.finishPayment()
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
      ...pending,
      status: 'failed',
    })

    vi.useFakeTimers()
    try {
      const cancel = recovery.cancelPayment()
      await vi.advanceTimersByTimeAsync(1500)
      await cancel
      finishLookup()
      await finish

      expect(tab.closed).toBe(true)
      expect(tab.opened).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('requires a successful workspace refresh before offering replacement checkout after cancellation', async () => {
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: 'ws-recheck-before-replace',
    })
    const billing = serveRecovery(true)
    serveBillingWebDestination()
    const pending = { ...SECRET_ONLY_SIGNUP_OPERATION, cancelable: true }
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue(pending)
    vi.mocked(billingApi.cancelBillingOp).mockResolvedValue(undefined)
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const recovery = scope.run(() => useSubscriptionPaymentRecovery())!
    await nextTick()

    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
      ...pending,
      status: 'failed',
      retryable: true,
      recovery_action: 'replace_payment_method',
    })
    vi.mocked(billing.fetchStatusFresh!).mockResolvedValueOnce(false)

    vi.useFakeTimers()
    try {
      const cancel = recovery.cancelPayment()
      await vi.advanceTimersByTimeAsync(1500)
      await cancel

      expect(recovery.retryUrl.value).toBeUndefined()
      expect(recovery.canRecheckCancellation.value).toBe(true)
      await recovery.recheckCancellation()
      expect(recovery.retryUrl.value).toContain(`operation=${SIGNUP_OP}`)
      expect(billingApi.cancelBillingOp).toHaveBeenCalledExactlyOnceWith(
        SIGNUP_OP,
        expect.any(AbortSignal),
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps reconciling when a gateway error carries a refusal code', async () => {
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: 'ws-cancel-gateway',
    })
    serveRecovery(true)
    const pending = { ...PENDING_SIGNUP_OPERATION, cancelable: true }
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue(pending)
    vi.mocked(billingApi.cancelBillingOp).mockRejectedValueOnce(
      new WorkspaceApiError('Error from gateway', 502, 'PAYMENT_IN_FLIGHT'),
    )
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const recovery = scope.run(() => useSubscriptionPaymentRecovery())!
    await nextTick()
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
      ...pending,
      cancelable: false,
    })

    vi.useFakeTimers()
    try {
      const cancel = recovery.cancelPayment()
      await vi.advanceTimersByTimeAsync(1500)
      expect(recovery.isCanceling.value).toBe(true)
      expect(recovery.recoveryPaymentPage.value.kind).toBe('unavailable')
      await vi.advanceTimersByTimeAsync(30_000)
      await cancel
      expect(recovery.canRecheckCancellation.value).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('shares the verified cancel retry with a billing surface that opened during the POST', async () => {
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: 'ws-shared-cancel-retry',
    })
    const context = serveRecovery(true)
    context.statusPaymentRecovery = context.subscriptionPaymentRecovery
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
      ...PENDING_SIGNUP_OPERATION,
      cancelable: true,
    })
    let failPost = () => {}
    vi.mocked(billingApi.cancelBillingOp).mockReturnValueOnce(
      new Promise((_, reject) => {
        failPost = () => reject(new Error('request lost'))
      }),
    )
    const pricing = effectScope()
    onTestFinished(() => pricing.stop())
    const first = pricing.run(() => useSubscriptionPaymentRecovery())!
    await nextTick()

    vi.useFakeTimers()
    try {
      const cancel = first.cancelPayment()
      const billing = effectScope()
      onTestFinished(() => billing.stop())
      const second = billing.run(() =>
        useSubscriptionPaymentRecovery('status'),
      )!
      expect(second.isCanceling.value).toBe(true)
      failPost()
      await vi.advanceTimersByTimeAsync(1500)
      await cancel
      pricing.stop()

      expect(second.canCancel.value).toBe(true)
      expect(second.recoveryPaymentPage.value.kind).toBe('unavailable')
    } finally {
      vi.useRealTimers()
    }
  })

  it('allows a safe cancel retry after an ambiguous request without reopening payment', async () => {
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: 'ws-cancel-retry',
    })
    serveRecovery(true)
    const pending = { ...PENDING_SIGNUP_OPERATION, cancelable: true }
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue(pending)
    vi.mocked(billingApi.cancelBillingOp).mockRejectedValueOnce(
      new Error('request lost'),
    )
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const recovery = scope.run(() => useSubscriptionPaymentRecovery())!
    await nextTick()

    vi.useFakeTimers()
    try {
      const cancel = recovery.cancelPayment()
      expect(recovery.isCanceling.value).toBe(true)
      await vi.advanceTimersByTimeAsync(1500)
      await cancel
      expect(recovery.canCancel.value).toBe(true)
      expect(recovery.isCanceling.value).toBe(false)
      expect(recovery.recoveryPaymentPage.value.kind).toBe('unavailable')

      vi.mocked(billingApi.cancelBillingOp).mockResolvedValueOnce(undefined)
      vi.mocked(billingApi.getBillingOpStatus).mockResolvedValueOnce({
        ...pending,
        status: 'failed',
      })
      const retry = recovery.cancelPayment()
      await vi.advanceTimersByTimeAsync(1500)
      await retry
      expect(billingApi.cancelBillingOp).toHaveBeenCalledTimes(2)
      expect(recovery.canCancel.value).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('offers checkout for an exact failed operation only with explicit replacement recovery', async () => {
    serveRecovery(true)
    serveBillingWebDestination()
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-signup' })
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
      ...SECRET_ONLY_SIGNUP_OPERATION,
      status: 'failed',
      retryable: true,
      recovery_action: 'replace_payment_method',
    })
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const recovery = scope.run(() => useSubscriptionPaymentRecovery())!
    await nextTick()
    expect(recovery.retryUrl.value).toContain(SIGNUP_OP)
    expect(recovery.recoveryPaymentPage.value.kind).toBe('unavailable')
    expect(recovery.canCancel.value).toBe(false)
  })

  it('re-reads plans, status and capabilities when the customer returns from the billing-web verification', async () => {
    const context = serveRecovery(true)

    useSubscriptionPaymentRecovery().refreshOnVerificationReturn()
    const [refresh] = vi.mocked(registerRefreshOnReturn).mock.calls[0]
    await refresh(new Event('focus'))

    expect(context.fetchPlans).toHaveBeenCalledOnce()
    expect(context.fetchStatus).toHaveBeenCalledOnce()
    expect(useBillingCapabilities().refresh).toHaveBeenCalledOnce()
  })

  it('reads the payment page as unavailable when billing-web is not the hosted destination for a client-secret-only operation', async () => {
    serveRecovery(true)
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue(
      SECRET_ONLY_SIGNUP_OPERATION,
    )

    const { recoveryPlanTier, recoveryPaymentPage } =
      useSubscriptionPaymentRecovery()

    await vi.waitFor(() => expect(recoveryPlanTier.value).toBe('CREATOR'))
    expect(recoveryPaymentPage.value).toEqual({ kind: 'unavailable' })
  })

  it('links billing-web checkout once billing-web becomes the hosted destination for the same client-secret-only operation', async () => {
    serveRecovery(true)
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue(
      SECRET_ONLY_SIGNUP_OPERATION,
    )

    const { recoveryPlanTier, recoveryPaymentPage } =
      useSubscriptionPaymentRecovery()
    await vi.waitFor(() => expect(recoveryPlanTier.value).toBe('CREATOR'))
    serveBillingWebDestination()

    expect(recoveryPaymentPage.value).toMatchObject({
      kind: 'clientSecretOnly',
    })
    expect(billingApi.getBillingOpStatus).toHaveBeenCalledOnce()
  })

  it('leaves the plan unnamed and the payment page unavailable when the operation read fails', async () => {
    serveRecovery(true)
    const failure = new Error('network down')
    vi.mocked(billingApi.getBillingOpStatus).mockRejectedValue(failure)

    const { recoveryPlanTier, recoveryPaymentPage } =
      useSubscriptionPaymentRecovery()

    await vi.waitFor(() =>
      expect(reportError).toHaveBeenCalledWith(
        failure,
        expect.objectContaining({
          errorType: 'error_reading_signup_payment_recovery_plan',
        }),
      ),
    )
    expect(recoveryPlanTier.value).toBeNull()
    expect(recoveryPaymentPage.value).toEqual({ kind: 'unavailable' })
  })

  it('does nothing when the server serves no recovery', async () => {
    serveRecovery(false)

    await useSubscriptionPaymentRecovery().finishPayment()

    expect(reserveBillingTab).not.toHaveBeenCalled()
    expect(billingApi.getBillingOpStatus).not.toHaveBeenCalled()
  })
})

describe('useSubscriptionPaymentRecovery return refresh across pricing dialogs', () => {
  beforeEach(() => {
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue(
      PENDING_SIGNUP_OPERATION,
    )
    vi.mocked(reserveBillingTab).mockImplementation(trackedTab)
  })

  it('keeps one return refresh armed when pricing is reopened to pay again and again', async () => {
    serveRecovery(true)
    const armedReturnRefreshes = trackArmedReturnRefreshes()

    await payFromClosedDialogs(3)

    expect(registerRefreshOnReturn).toHaveBeenCalledTimes(3)
    expect(armedReturnRefreshes()).toBe(1)
  })

  it('disarms every return refresh once the latest open dialog stops being served the recovery', async () => {
    const recovery = serveLiveRecovery()
    const armedReturnRefreshes = trackArmedReturnRefreshes()
    await payFromClosedDialogs(2)
    const latest = openPricingDialog()
    await latest.finishPayment()

    recovery.value = null
    await nextTick()

    expect(armedReturnRefreshes()).toBe(0)
  })

  it('disarms a closed dialog return refresh when pricing reopens after the recovery cleared', async () => {
    const recovery = serveLiveRecovery()
    const armedReturnRefreshes = trackArmedReturnRefreshes()
    const closed = openPricingDialog()
    await closed.finishPayment()
    closed.close()
    recovery.value = null

    openPricingDialog()

    expect(armedReturnRefreshes()).toBe(0)
  })

  it('drops a plans payment whose recovery cleared while its operation loaded, keeping the status refresh', async () => {
    const plansRecovery = serveLiveRecovery()
    const context = useBillingContext()
    context.statusPaymentRecovery = computed(() => ({
      billing_op_id: SIGNUP_OP,
      reason: 'payment_required',
    }))
    vi.mocked(useBillingContext).mockReturnValue(context)
    const armedReturnRefreshes = trackArmedReturnRefreshes()
    const pricing = openPricingDialog()
    const settlePricing = deferNextOperationLookup()
    const pricingPaying = pricing.finishPayment()
    const tab = vi.mocked(reserveBillingTab).mock.results.at(-1)?.value
    await useSubscriptionPaymentRecovery('status').finishPayment()

    plansRecovery.value = null
    await nextTick()
    settlePricing()
    await pricingPaying

    expect(tab).toMatchObject({ opened: [], closed: true })
    expect(registerRefreshOnReturn).toHaveBeenCalledOnce()
    expect(armedReturnRefreshes()).toBe(1)
  })

  it.for([
    {
      settles: 'the closed dialog lookup',
      first: 'closed',
      second: 'reopened',
    },
    {
      settles: 'the reopened dialog lookup',
      first: 'reopened',
      second: 'closed',
    },
  ] as const)(
    'keeps one return refresh armed when $settles settles first across a reopen',
    async ({ first, second }) => {
      serveRecovery(true)
      const armedReturnRefreshes = trackArmedReturnRefreshes()
      const closed = openPricingDialog()
      const settleClosed = deferNextOperationLookup()
      const closedPaying = closed.finishPayment()
      closed.close()
      const reopened = openPricingDialog()
      const settleReopened = deferNextOperationLookup()
      const reopenedPaying = reopened.finishPayment()
      const attempts = {
        closed: { settle: settleClosed, paying: closedPaying },
        reopened: { settle: settleReopened, paying: reopenedPaying },
      }

      attempts[first].settle()
      await attempts[first].paying
      attempts[second].settle()
      await attempts[second].paying

      expect(registerRefreshOnReturn).toHaveBeenCalledTimes(2)
      expect(armedReturnRefreshes()).toBe(1)
    },
  )
})
