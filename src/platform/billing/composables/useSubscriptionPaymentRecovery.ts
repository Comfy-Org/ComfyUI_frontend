import type {
  PlanNotStartedBanner,
  RecoveryPaymentPage
} from '@comfyorg/account-core/billing'
import { computed, shallowReactive, shallowRef, watch } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { t } from '@/i18n'
import { billingApi } from '@/platform/billing/api/billingApi'
import { reserveBillingTab } from '@/platform/billing/billingTab'
import { hostedBillingRoute } from '@/platform/billing/hostedBillingRoutes'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { registerRefreshOnReturn } from '@/platform/billing/refreshOnReturn'
import { reportError } from '@comfyorg/telemetry/reportError'

type RecoverySource = 'plans' | 'status'
type BillingOperation = Awaited<
  ReturnType<typeof billingApi.getBillingOpStatus>
>
type OperationRead =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | {
      kind: 'read'
      opId: string
      workspaceId: string | null | undefined
      operation: BillingOperation
    }

const cancelingOperations = shallowReactive(
  new Map<string, 'polling' | 'retry'>()
)
const latestSettledCancel = shallowReactive(
  new Map<string | null | undefined, BillingOperation>()
)

let pendingPaymentRefresh: {
  readonly source: RecoverySource
  readonly stop: () => void
} | null = null

function armPendingPaymentRefresh(
  source: RecoverySource,
  refresh: () => Promise<unknown>
) {
  pendingPaymentRefresh?.stop()
  pendingPaymentRefresh = { source, stop: registerRefreshOnReturn(refresh) }
}

function disarmPendingPaymentRefresh(source: RecoverySource) {
  if (pendingPaymentRefresh?.source !== source) return
  pendingPaymentRefresh.stop()
  pendingPaymentRefresh = null
}

/** Opens the served payment action for an unpaid initial-signup invoice, read from the plans or the status copy of the served fact. */
export function useSubscriptionPaymentRecovery(
  source: RecoverySource = 'plans'
) {
  const billing = useBillingContext()
  const { fetchPlans, fetchStatus } = billing
  const subscriptionPaymentRecovery = {
    plans: billing.subscriptionPaymentRecovery,
    status: billing.statusPaymentRecovery
  }[source]
  const capabilities = useBillingCapabilities()
  const { flags } = useFeatureFlags()
  const workspace = useWorkspaceIdentity()

  function paymentPageOf(
    opId: string,
    operation: BillingOperation
  ): RecoveryPaymentPage {
    if (operation.status !== 'pending') return { kind: 'unavailable' }
    if (operation.action_url) return { kind: 'hostedPage' }
    if (!operation.payment_intent_client_secret || !operation.plan) {
      return { kind: 'unavailable' }
    }
    const checkout = hostedBillingRoute(
      flags.hostedBillingDestination,
      'checkout',
      {
        plan: operation.plan.slug,
        teamCreditStopId: operation.plan.team_credit_stop_id,
        operationId: opId,
        workspaceId: workspace.activeWorkspaceId ?? undefined
      }
    )
    return checkout.kind === 'billing_web'
      ? { kind: 'clientSecretOnly', checkoutUrl: checkout.url.href }
      : { kind: 'unavailable' }
  }

  function isServedRecovery(opId: string) {
    return subscriptionPaymentRecovery.value?.billing_op_id === opId
  }
  const toast = useToast()
  const isOpeningPayment = shallowRef(false)
  const operationRead = shallowRef<OperationRead>({ kind: 'loading' })
  const recoveryPlanTier = computed<PlanNotStartedBanner['planTier']>(() =>
    operationRead.value.kind === 'read'
      ? (operationRead.value.operation.plan?.tier ?? null)
      : null
  )
  const current = computed(() => {
    const settled = latestSettledCancel.get(workspace.activeWorkspaceId)
    if (settled && isServedRecovery(settled.id)) return settled
    const read = operationRead.value
    return read.kind === 'read' &&
      read.workspaceId === workspace.activeWorkspaceId &&
      isServedRecovery(read.opId) &&
      read.operation.id === read.opId
      ? read.operation
      : undefined
  })
  const cancelKey = (id: string) =>
    JSON.stringify([workspace.activeWorkspaceId, id])
  const cancellation = computed(() => {
    const id = subscriptionPaymentRecovery.value?.billing_op_id
    return id === undefined ? undefined : cancelingOperations.get(cancelKey(id))
  })
  const isCanceling = computed(() => cancellation.value === 'polling')
  const canCancel = computed(
    () =>
      current.value?.status === 'pending' && current.value.cancelable === true
  )
  const recoveryPaymentPage = computed<RecoveryPaymentPage>(() => {
    if (cancellation.value) return { kind: 'unavailable' }
    const read = operationRead.value
    if (current.value) return paymentPageOf(current.value.id, current.value)
    return read.kind === 'loading'
      ? { kind: 'loading' }
      : { kind: 'unavailable' }
  })

  watch(
    () =>
      [
        subscriptionPaymentRecovery.value?.billing_op_id,
        workspace.activeWorkspaceId
      ] as const,
    async ([opId, workspaceId], _, onCleanup) => {
      const readState = { stale: false }
      onCleanup(() => {
        readState.stale = true
      })
      operationRead.value = { kind: 'loading' }
      if (!opId) {
        disarmPendingPaymentRefresh(source)
        return
      }
      try {
        const operation = await billingApi.getBillingOpStatus(opId)
        if (readState.stale || !isServedRecovery(opId)) return
        operationRead.value = { kind: 'read', opId, workspaceId, operation }
      } catch (error) {
        if (!readState.stale && isServedRecovery(opId)) {
          operationRead.value = { kind: 'failed' }
        }
        reportError(error, {
          surface: 'billing',
          errorType: 'error_reading_signup_payment_recovery_plan'
        })
      }
    },
    { immediate: true }
  )

  const supportUrl = computed(() => {
    const id = subscriptionPaymentRecovery.value?.billing_op_id
    return `mailto:support@comfy.org?body=${encodeURIComponent(id ? `Operation: ${id}` : '')}`
  })

  const retryUrl = computed(() => {
    const operation = current.value
    if (
      isCanceling.value ||
      operation?.status !== 'failed' ||
      operation.retryable !== true ||
      operation.recovery_action !== 'replace_payment_method' ||
      !operation.plan
    )
      return undefined
    const checkout = hostedBillingRoute(
      flags.hostedBillingDestination,
      'checkout',
      {
        plan: operation.plan.slug,
        teamCreditStopId: operation.plan.team_credit_stop_id,
        operationId: operation.id,
        workspaceId: workspace.activeWorkspaceId ?? undefined
      }
    )
    return checkout.kind === 'billing_web' ? checkout.url.href : undefined
  })

  async function pollCancellation(
    id: string,
    workspaceId: typeof workspace.activeWorkspaceId,
    requestAccepted: boolean
  ) {
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      if (workspace.activeWorkspaceId !== workspaceId) continue
      const next = await billingApi
        .getBillingOpStatus(id)
        .catch(() => undefined)
      if (workspace.activeWorkspaceId !== workspaceId || next?.id !== id)
        continue
      if (isServedRecovery(id))
        operationRead.value = {
          kind: 'read',
          opId: id,
          workspaceId,
          operation: next
        }
      if (
        next.status !== 'pending' ||
        (!requestAccepted && next.cancelable === true)
      )
        return next
    }
  }

  async function cancelPayment() {
    const operation = current.value
    if (!operation || !canCancel.value || isCanceling.value) return
    const { id } = operation
    const workspaceId = workspace.activeWorkspaceId
    const key = cancelKey(id)
    cancelingOperations.set(key, 'polling')
    const accepted = await requestCancellation(id)
    const operationAfterCancel = await pollCancellation(
      id,
      workspaceId,
      accepted
    )
    if (operationAfterCancel.status === 'pending') {
      cancelingOperations.set(key, 'retry')
      return
    }
    latestSettledCancel.set(workspaceId, operationAfterCancel)
    await refreshBillingState()
    cancelingOperations.delete(key)
  }

  async function requestCancellation(id: string): Promise<boolean> {
    try {
      await billingApi.cancelBillingOp(id)
      return true
    } catch (error) {
      reportError(error, {
        surface: 'billing',
        errorType: 'error_canceling_signup_payment'
      })
      toast.error(t('billingOperation.cancelPaymentFailed'))
      return false
    }
  }

  function refreshBillingState() {
    return Promise.allSettled([
      fetchPlans(),
      fetchStatus(),
      capabilities.refresh()
    ])
  }

  function reportPaymentUnavailable() {
    toast.error(t('subscription.signupPaymentRecovery.unavailable'))
    void refreshBillingState()
  }

  function canOpenPayment(
    id: string,
    workspaceId: typeof workspace.activeWorkspaceId
  ) {
    return (
      isServedRecovery(id) &&
      workspace.activeWorkspaceId === workspaceId &&
      cancellation.value === undefined
    )
  }

  function pendingPaymentUrl(operation: BillingOperation, id: string) {
    return operation.id === id && operation.status === 'pending'
      ? operation.action_url
      : undefined
  }

  async function finishPayment(): Promise<void> {
    const recovery = subscriptionPaymentRecovery.value
    if (!recovery || isOpeningPayment.value || cancellation.value) return
    const workspaceId = workspace.activeWorkspaceId
    const tab = reserveBillingTab()
    if (!tab) {
      toast.warning(t('g.warning'), {
        description: t('subscription.preview.paymentPopupBlocked')
      })
      return
    }
    isOpeningPayment.value = true
    try {
      const operation = await billingApi.getBillingOpStatus(
        recovery.billing_op_id
      )
      if (!canOpenPayment(recovery.billing_op_id, workspaceId)) {
        tab.close()
        return
      }
      const url = pendingPaymentUrl(operation, recovery.billing_op_id)
      if (!url) {
        tab.close()
        reportPaymentUnavailable()
        return
      }
      tab.navigate(url)
      armPendingPaymentRefresh(source, refreshBillingState)
    } catch (error) {
      tab.close()
      reportError(error, {
        surface: 'billing',
        errorType: 'error_reading_signup_payment_recovery_action'
      })
      reportPaymentUnavailable()
    } finally {
      isOpeningPayment.value = false
    }
  }

  function refreshOnVerificationReturn() {
    armPendingPaymentRefresh(source, refreshBillingState)
  }

  return {
    subscriptionPaymentRecovery,
    recoveryPlanTier,
    recoveryPaymentPage,
    isOpeningPayment,
    supportUrl,
    retryUrl,
    canCancel,
    isCanceling,
    cancelPayment,
    finishPayment,
    refreshOnVerificationReturn
  }
}
