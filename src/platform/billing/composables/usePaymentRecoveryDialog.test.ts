import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, effectScope, nextTick, ref } from 'vue'

import { useTelemetry } from '@comfyorg/telemetry'

import type {
  BillingPortalOutcome,
  SubscriptionInfo
} from '@/platform/billing/composables/types'
import type { RenewalInvoice } from '@comfyorg/billing-core'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { reportError } from '@comfyorg/telemetry/reportError'
import {
  canManageBillingFact,
  paymentRecoveryAvailableFact,
  runWorkflowsDenialFact
} from '@/platform/billing/composables/__mocks__/useBillingCapabilities'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { usePaymentRecoveryDialog } from '@/platform/billing/composables/usePaymentRecoveryDialog'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useDialogService } from '@/services/dialogService'
import { useDialogStore } from '@/stores/dialogStore'

vi.mock(import('@/platform/billing/composables/useBillingContext'))
vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))
vi.mock(import('@/services/dialogService'))
vi.mock(import('@/composables/useErrorHandling'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@comfyorg/telemetry'))

const pausedSubscription: SubscriptionInfo = {
  isActive: false,
  tier: 'PRO',
  duration: 'MONTHLY',
  planSlug: null,
  scheduledChange: null,
  renewalDate: null,
  endDate: null,
  isCancelled: false,
  hasFunds: false,
  agentHasFunds: false,
  agentScopedHasFundsAuthoritative: false
}

describe('usePaymentRecoveryDialog', () => {
  beforeEach(() => {
    vi.mocked(useBillingContext).mockReturnValue(useBillingContext())
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-paused' })
  })

  it.for([true, false])(
    'opens the headless recovery dialog offering the portal when billing management is %s',
    (granted) => {
      useBillingCapabilities().canManageBilling = canManageBillingFact(granted)

      usePaymentRecoveryDialog().showPaymentRecoveryDialog()

      const [args] = vi.mocked(useDialogService().showLayoutDialog).mock
        .calls[0]
      expect(args).toMatchObject({
        key: 'subscription-paused',
        props: {
          canManage: granted,
          status: 'payment_failed',
          isUpdatingPayment: false
        },
        dialogComponentProps: { headless: true }
      })
    }
  )

  it.for<{ outcome: BillingPortalOutcome; calls: number }>([
    { outcome: { ok: true }, calls: 1 },
    { outcome: { ok: false, reason: 'blocked' }, calls: 0 }
  ])(
    'notifies the opener only when the portal opens from the dialog ($outcome.ok)',
    async ({ outcome, calls }) => {
      vi.mocked(useBillingContext().manageSubscription).mockResolvedValueOnce(
        outcome
      )
      const onPortalOpened = vi.fn()

      usePaymentRecoveryDialog().showPaymentRecoveryDialog(onPortalOpened)
      const [args] = vi.mocked(useDialogService().showLayoutDialog).mock
        .calls[0]
      assert('onUpdatePayment' in args.props)
      assert(typeof args.props.onUpdatePayment === 'function')
      await args.props.onUpdatePayment()

      expect(onPortalOpened).toHaveBeenCalledTimes(calls)
    }
  )

  it.for([
    { available: true, denial: 'payment_past_due', lock: 'owner' },
    { available: false, denial: 'payment_past_due', lock: 'member' },
    { available: false, denial: 'no_funds', lock: null },
    { available: false, denial: undefined, lock: null }
  ] as const)(
    'locks for recovery as $lock when payment_recovery_available is $available and can_run_workflows is denied for $denial',
    ({ available, denial, lock }) => {
      const capabilities = useBillingCapabilities()
      capabilities.paymentRecoveryAvailable =
        paymentRecoveryAvailableFact(available)
      capabilities.runWorkflowsDenial = runWorkflowsDenialFact(denial)

      expect(usePaymentRecoveryDialog().paymentRecoveryLock.value).toBe(lock)
    }
  )

  it('clears the recovery lock once refreshed capabilities drop the fact', async () => {
    const capabilities = useBillingCapabilities()
    const available = ref(true)
    capabilities.paymentRecoveryAvailable =
      paymentRecoveryAvailableFact(available)
    vi.mocked(capabilities.refresh).mockImplementationOnce(async () => {
      available.value = false
    })
    const recovery = usePaymentRecoveryDialog()
    expect(recovery.paymentRecoveryLock.value).toBe('owner')

    await recovery.refreshCapabilities()

    expect(recovery.paymentRecoveryLock.value).toBeNull()
  })

  it('closes the recovery dialog once the billing portal opens', async () => {
    await expect(
      usePaymentRecoveryDialog().updatePayment('status_banner')
    ).resolves.toEqual({
      ok: true
    })

    expect(useBillingContext().manageSubscription).toHaveBeenCalledOnce()
    expect(useDialogStore().closeDialog).toHaveBeenCalledWith({
      key: 'subscription-paused'
    })
    expect(reportError).not.toHaveBeenCalled()
  })

  it.for(['routing_unavailable', 'blocked', 'missing_url', 'failed'] as const)(
    'keeps the recovery dialog open when the portal did not open (%s)',
    async (reason) => {
      vi.mocked(useBillingContext().manageSubscription).mockResolvedValueOnce({
        ok: false,
        reason
      })

      await expect(
        usePaymentRecoveryDialog().updatePayment('status_banner')
      ).resolves.toEqual({ ok: false, reason })

      expect(useDialogStore().closeDialog).not.toHaveBeenCalled()
      expect(reportError).not.toHaveBeenCalled()
    }
  )

  it('reports a failed portal request once, shows it as a toast, and frees the retry', async () => {
    const failure = new Error('portal down')
    vi.mocked(useBillingContext().manageSubscription).mockRejectedValueOnce(
      failure
    )
    const recovery = usePaymentRecoveryDialog()

    await expect(recovery.updatePayment('status_banner')).resolves.toEqual({
      ok: false,
      reason: 'failed'
    })

    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure, {
      surface: 'billing',
      errorType: 'payment_recovery_portal_failure'
    })
    expect(
      useErrorHandling().toastErrorHandler
    ).toHaveBeenCalledExactlyOnceWith(failure)
    expect(useDialogStore().closeDialog).not.toHaveBeenCalled()
    expect(recovery.isUpdatingPayment.value).toBe(false)

    await recovery.updatePayment('status_banner')
    expect(useBillingContext().manageSubscription).toHaveBeenCalledTimes(2)
  })

  it('reopens the dialog showing the portal request still in flight', async () => {
    let resolvePortal: (outcome: BillingPortalOutcome) => void = () => {}
    vi.mocked(useBillingContext().manageSubscription).mockReturnValueOnce(
      new Promise<BillingPortalOutcome>((resolve) => {
        resolvePortal = resolve
      })
    )
    const recovery = usePaymentRecoveryDialog()
    const request = recovery.updatePayment('status_banner')

    recovery.showPaymentRecoveryDialog()

    const [args] = vi.mocked(useDialogService().showLayoutDialog).mock.calls[0]
    expect(args.props).toMatchObject({ isUpdatingPayment: true })
    resolvePortal({ ok: true })
    await request
    expect(useDialogStore().updateDialog).toHaveBeenLastCalledWith({
      key: 'subscription-paused',
      contentProps: { isUpdatingPayment: false }
    })
  })

  it('shares one in-flight portal request across callers', async () => {
    let resolvePortal: (outcome: BillingPortalOutcome) => void = () => {}
    const billing = useBillingContext()
    vi.mocked(billing.manageSubscription).mockReturnValueOnce(
      new Promise<BillingPortalOutcome>((resolve) => {
        resolvePortal = resolve
      })
    )
    const recovery = usePaymentRecoveryDialog()

    const first = recovery.updatePayment('status_banner')
    const second = recovery.updatePayment('status_banner')

    expect(recovery.isUpdatingPayment.value).toBe(true)
    expect(billing.manageSubscription).toHaveBeenCalledOnce()

    resolvePortal({ ok: true })
    await Promise.all([first, second])

    expect(recovery.isUpdatingPayment.value).toBe(false)
  })

  it.for([true, false])(
    'reports the recovery dialog as shown when billing management is %s',
    (granted) => {
      useBillingCapabilities().canManageBilling = canManageBillingFact(granted)

      usePaymentRecoveryDialog().showPaymentRecoveryDialog()

      expect(
        useTelemetry()?.trackPaymentRecoveryShown
      ).toHaveBeenCalledExactlyOnceWith({
        surface: 'paused_dialog',
        workspace_id: 'ws-paused',
        can_manage_billing: granted,
        renewal_invoice_available: null
      })
    }
  )

  it('does not report the recovery dialog again while it is already open', () => {
    vi.mocked(useDialogStore().isDialogOpen).mockImplementation(
      (key) => key === 'subscription-paused'
    )

    usePaymentRecoveryDialog().showPaymentRecoveryDialog()

    expect(useDialogService().showLayoutDialog).toHaveBeenCalledOnce()
    expect(useTelemetry()?.trackPaymentRecoveryShown).not.toHaveBeenCalled()
  })

  it('reports Update payment in the dialog as a paused_dialog click', async () => {
    usePaymentRecoveryDialog().showPaymentRecoveryDialog()
    const [args] = vi.mocked(useDialogService().showLayoutDialog).mock.calls[0]
    assert('onUpdatePayment' in args.props)
    assert(typeof args.props.onUpdatePayment === 'function')

    await args.props.onUpdatePayment()

    expect(
      useTelemetry()?.trackPaymentRecoveryClicked
    ).toHaveBeenCalledExactlyOnceWith({
      surface: 'paused_dialog',
      workspace_id: 'ws-paused',
      action: 'update_payment'
    })
  })

  it('reports each Update payment click with its surface, even while one is in flight', async () => {
    const recovery = usePaymentRecoveryDialog()

    await Promise.all([
      recovery.updatePayment('status_banner'),
      recovery.updatePayment('credits_flyout')
    ])

    const clicked = useTelemetry()?.trackPaymentRecoveryClicked
    expect(clicked).toHaveBeenNthCalledWith(1, {
      surface: 'status_banner',
      workspace_id: 'ws-paused',
      action: 'update_payment'
    })
    expect(clicked).toHaveBeenNthCalledWith(2, {
      surface: 'credits_flyout',
      workspace_id: 'ws-paused',
      action: 'update_payment'
    })
    expect(useBillingContext().manageSubscription).toHaveBeenCalledOnce()
  })

  it.for([
    { flag: true, served: true, amount: '$665.50' },
    { flag: false, served: true, amount: null },
    { flag: true, served: false, amount: null }
  ] as const)(
    'offers the invoice amount only with the flag on and an invoice served (flag $flag, invoice $served)',
    ({ flag, served, amount }) => {
      vi.mocked(useFeatureFlags().flags).v1PaymentRecovery = flag
      const invoice: RenewalInvoice = {
        amount_due: 66550,
        currency: 'usd',
        hosted_invoice_url: 'https://invoice.stripe.test/i'
      }
      useBillingContext().renewalInvoice = computed(() =>
        served ? invoice : null
      )

      expect(usePaymentRecoveryDialog().payInvoiceAmount.value).toBe(amount)
    }
  )

  it.for([
    { passed: 'no action', chosen: undefined, action: 'update_payment' },
    {
      passed: 'update_payment',
      chosen: 'update_payment',
      action: 'update_payment'
    },
    { passed: 'pay_invoice', chosen: 'pay_invoice', action: 'pay_invoice' }
  ] as const)(
    'opens the portal home and reports $action when called with $passed',
    async ({ chosen, action }) => {
      vi.mocked(useFeatureFlags().flags).v1PaymentRecovery = true
      useBillingContext().renewalInvoice = computed(() => ({
        amount_due: 2000,
        currency: 'usd',
        hosted_invoice_url: 'https://invoice.stripe.test/i'
      }))

      await usePaymentRecoveryDialog().updatePayment('status_banner', chosen)

      expect(
        useTelemetry()?.trackPaymentRecoveryClicked
      ).toHaveBeenCalledExactlyOnceWith({
        surface: 'status_banner',
        workspace_id: 'ws-paused',
        action
      })
      expect(useBillingContext().manageSubscription).toHaveBeenCalledOnce()
    }
  )

  it('opens the recovery dialog with the Pay invoice amount', () => {
    vi.mocked(useFeatureFlags().flags).v1PaymentRecovery = true
    useBillingContext().renewalInvoice = computed(() => ({
      amount_due: 2000,
      currency: 'usd',
      hosted_invoice_url: 'https://invoice.stripe.test/i'
    }))

    usePaymentRecoveryDialog().showPaymentRecoveryDialog()

    const [args] = vi.mocked(useDialogService().showLayoutDialog).mock.calls[0]
    expect(args.props).toMatchObject({ payInvoiceAmount: '$20.00' })
  })

  it.for([
    { open: 'showPaymentRecoveryDialog', surface: 'paused_dialog' },
    { open: 'showPlanChangeRecoveryDialog', surface: 'plan_change_dialog' }
  ] as const)(
    'reports each button of the $surface as its own action',
    async ({ open, surface }) => {
      const recovery = usePaymentRecoveryDialog()
      recovery[open]()
      const [args] = vi.mocked(useDialogService().showLayoutDialog).mock
        .calls[0]
      assert('onPayInvoice' in args.props)
      assert(typeof args.props.onPayInvoice === 'function')
      assert('onUpdatePayment' in args.props)
      assert(typeof args.props.onUpdatePayment === 'function')

      await args.props.onPayInvoice()
      await args.props.onUpdatePayment()

      expect(
        vi.mocked(useTelemetry()!.trackPaymentRecoveryClicked).mock.calls
      ).toEqual([
        [{ surface, workspace_id: 'ws-paused', action: 'pay_invoice' }],
        [{ surface, workspace_id: 'ws-paused', action: 'update_payment' }]
      ])
    }
  )

  it('opens the outstanding payment dialog for a plan change and reports it shown', () => {
    vi.mocked(useFeatureFlags().flags).v1PaymentRecovery = true
    useBillingContext().subscription = computed(() => pausedSubscription)
    useBillingContext().renewalInvoice = computed(() => ({
      amount_due: 2000,
      currency: 'usd',
      hosted_invoice_url: 'https://invoice.stripe.test/i'
    }))

    usePaymentRecoveryDialog().showPlanChangeRecoveryDialog()

    const [args] = vi.mocked(useDialogService().showLayoutDialog).mock.calls[0]
    expect(args).toMatchObject({
      key: 'subscription-paused',
      props: { status: 'outstanding_payment', payInvoiceAmount: '$20.00' }
    })
    expect(
      useTelemetry()?.trackPaymentRecoveryShown
    ).toHaveBeenCalledExactlyOnceWith({
      surface: 'plan_change_dialog',
      workspace_id: 'ws-paused',
      can_manage_billing: true,
      renewal_invoice_available: true
    })
  })

  it('reports a surface each time it appears once capabilities resolve and status is read', async () => {
    const resolved = ref(false)
    useBillingCapabilities().hasResolvedCapabilities = computed(
      () => resolved.value
    )
    useBillingContext().subscription = computed(() => pausedSubscription)
    useBillingContext().renewalInvoice = computed(() => ({
      amount_due: 2000,
      currency: 'usd',
      hosted_invoice_url: 'https://invoice.stripe.test/i'
    }))
    const shown = ref(true)
    const scope = effectScope()
    scope.run(() =>
      usePaymentRecoveryDialog().reportShownWhile('status_banner', shown)
    )
    const reported = useTelemetry()?.trackPaymentRecoveryShown
    expect(reported).not.toHaveBeenCalled()

    resolved.value = true
    await nextTick()
    shown.value = false
    await nextTick()
    shown.value = true
    await nextTick()
    scope.stop()

    expect(reported).toHaveBeenCalledTimes(2)
    expect(reported).toHaveBeenLastCalledWith({
      surface: 'status_banner',
      workspace_id: 'ws-paused',
      can_manage_billing: true,
      renewal_invoice_available: true
    })
  })

  it.for([true, false])(
    'counts a surface once across a capability reload (still shown while reloading: %s)',
    async (shownWhileReloading) => {
      const resolved = ref(true)
      useBillingCapabilities().hasResolvedCapabilities = computed(
        () => resolved.value
      )
      const shown = computed(() => shownWhileReloading || resolved.value)
      const scope = effectScope()
      scope.run(() =>
        usePaymentRecoveryDialog().reportShownWhile('billing_tab_banner', shown)
      )

      resolved.value = false
      await nextTick()
      resolved.value = true
      await nextTick()
      scope.stop()

      expect(useTelemetry()?.trackPaymentRecoveryShown).toHaveBeenCalledOnce()
    }
  )

  it('counts a surface closed and reopened during a capability reload as a new appearance', async () => {
    const resolved = ref(true)
    useBillingCapabilities().hasResolvedCapabilities = computed(
      () => resolved.value
    )
    const open = ref(true)
    const scope = effectScope()
    scope.run(() =>
      usePaymentRecoveryDialog().reportShownWhile(
        'credits_flyout',
        () => open.value && resolved.value,
        open
      )
    )
    const reported = useTelemetry()?.trackPaymentRecoveryShown

    resolved.value = false
    await nextTick()
    resolved.value = true
    await nextTick()
    expect(reported).toHaveBeenCalledOnce()

    resolved.value = false
    await nextTick()
    open.value = false
    await nextTick()
    open.value = true
    await nextTick()
    resolved.value = true
    await nextTick()
    scope.stop()

    expect(reported).toHaveBeenCalledTimes(2)
  })

  it('counts a surface that stays shown across a workspace switch once per workspace', async () => {
    const scope = effectScope()
    scope.run(() =>
      usePaymentRecoveryDialog().reportShownWhile('billing_tab_banner', true)
    )

    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-other' })
    await nextTick()
    scope.stop()

    const reported = useTelemetry()?.trackPaymentRecoveryShown
    expect(reported).toHaveBeenCalledTimes(2)
    expect(reported).toHaveBeenLastCalledWith(
      expect.objectContaining({ workspace_id: 'ws-other' })
    )
  })

  it('counts a return to the first workspace before the second resolves as a new appearance', async () => {
    const resolved = ref(true)
    useBillingCapabilities().hasResolvedCapabilities = computed(
      () => resolved.value
    )
    const workspaceStore = useTeamWorkspaceStore()
    const scope = effectScope()
    scope.run(() =>
      usePaymentRecoveryDialog().reportShownWhile('billing_tab_banner', true)
    )

    resolved.value = false
    Object.assign(workspaceStore, { activeWorkspaceId: 'ws-other' })
    await nextTick()
    Object.assign(workspaceStore, { activeWorkspaceId: 'ws-paused' })
    await nextTick()
    resolved.value = true
    await nextTick()
    scope.stop()

    const reported = useTelemetry()?.trackPaymentRecoveryShown
    expect(reported).toHaveBeenCalledTimes(2)
    expect(reported).toHaveBeenLastCalledWith(
      expect.objectContaining({ workspace_id: 'ws-paused' })
    )
  })

  it('reports an exposure at once while status is pending, with the invoice unknown', async () => {
    const status = ref<SubscriptionInfo | null>(null)
    useBillingContext().subscription = computed(() => status.value)
    useBillingContext().renewalInvoice = computed(() =>
      status.value
        ? {
            amount_due: 2000,
            currency: 'usd',
            hosted_invoice_url: 'https://invoice.stripe.test/i'
          }
        : null
    )
    const scope = effectScope()
    scope.run(() =>
      usePaymentRecoveryDialog().reportShownWhile('credits_flyout', true)
    )

    status.value = pausedSubscription
    await nextTick()
    scope.stop()

    expect(
      useTelemetry()?.trackPaymentRecoveryShown
    ).toHaveBeenCalledExactlyOnceWith({
      surface: 'credits_flyout',
      workspace_id: 'ws-paused',
      can_manage_billing: true,
      renewal_invoice_available: null
    })
  })

  it('records the exposure before a click when the surface closes before status loads', async () => {
    const shown = ref(true)
    const scope = effectScope()
    const recovery = scope.run(() => {
      const dialog = usePaymentRecoveryDialog()
      dialog.reportShownWhile('credits_flyout', shown)
      return dialog
    })
    assert(recovery)

    await recovery.updatePayment('credits_flyout')
    shown.value = false
    await nextTick()
    scope.stop()

    const telemetry = useTelemetry()
    assert(telemetry)
    const shownEvent = vi.mocked(telemetry.trackPaymentRecoveryShown)
    const clickedEvent = vi.mocked(telemetry.trackPaymentRecoveryClicked)
    expect(shownEvent).toHaveBeenCalledOnce()
    expect(shownEvent.mock.calls[0][0].renewal_invoice_available).toBeNull()
    expect(clickedEvent).toHaveBeenCalledOnce()
    expect(shownEvent.mock.invocationCallOrder[0]).toBeLessThan(
      clickedEvent.mock.invocationCallOrder[0]
    )
  })
})
