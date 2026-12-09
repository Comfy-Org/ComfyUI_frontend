import type {
  PlanNotStartedBanner,
  RecoveryPaymentPage
} from '@comfyorg/account-core/billing'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'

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
    const read = operationRead.value
    return read.kind === 'read' &&
      read.workspaceId === workspace.activeWorkspaceId &&
      isServedRecovery(read.opId) &&
      read.operation.id === read.opId
      ? read.operation
      : undefined
  })
  const cancelingId = shallowRef<string>()
  const isCanceling = computed(
    () => cancelingId.value !== undefined && isServedRecovery(cancelingId.value)
  )
  const canCancel = computed(
    () =>
      current.value?.status === 'pending' && current.value.cancelable === true
  )
  const recoveryPaymentPage = computed<RecoveryPaymentPage>(() => {
    if (isCanceling.value) return { kind: 'unavailable' }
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
      let stale = false
      onCleanup(() => {
        stale = true
      })
      operationRead.value = { kind: 'loading' }
      if (!opId) {
        disarmPendingPaymentRefresh(source)
        return
      }
      try {
        const operation = await billingApi.getBillingOpStatus(opId)
        if (stale || !isServedRecovery(opId)) return
        operationRead.value = { kind: 'read', opId, workspaceId, operation }
      } catch (error) {
        if (!stale && isServedRecovery(opId)) {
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

  let disposed = false
  onScopeDispose(() => {
    disposed = true
  })

  async function cancelPayment() {
    const operation = current.value
    if (!operation || !canCancel.value || isCanceling.value) return
    const id = operation.id
    const workspaceId = workspace.activeWorkspaceId
    const stillCurrent = () =>
      !disposed &&
      isServedRecovery(id) &&
      workspace.activeWorkspaceId === workspaceId
    cancelingId.value = id
    try {
      await billingApi.cancelBillingOp(id)
      while (stillCurrent()) {
        await new Promise((resolve) => setTimeout(resolve, 1500))
        if (!stillCurrent()) break
        const next = await billingApi
          .getBillingOpStatus(id)
          .catch(() => undefined)
        if (!stillCurrent() || next?.id !== id) continue
        operationRead.value = {
          kind: 'read',
          opId: id,
          workspaceId,
          operation: next
        }
        if (next.status !== 'pending') {
          await refreshBillingState()
          break
        }
      }
    } catch {
      reportPaymentUnavailable()
    } finally {
      if (cancelingId.value === id) cancelingId.value = undefined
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

  async function finishPayment(): Promise<void> {
    const recovery = subscriptionPaymentRecovery.value
    if (!recovery || isOpeningPayment.value || isCanceling.value) return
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
      if (
        !isServedRecovery(recovery.billing_op_id) ||
        workspace.activeWorkspaceId !== workspaceId
      ) {
        tab.close()
        return
      }
      if (
        operation.id !== recovery.billing_op_id ||
        operation.status !== 'pending' ||
        !operation.action_url
      ) {
        tab.close()
        reportPaymentUnavailable()
        return
      }
      tab.navigate(operation.action_url)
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
