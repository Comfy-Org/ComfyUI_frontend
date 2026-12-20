import { withTimeout } from 'es-toolkit/promise'

import type {
  PlanNotStartedBanner,
  RecoveryPaymentPage,
} from '@comfyorg/account-core/billing'
import {
  OPERATION_POLL_TIMING,
  validateActionUrl,
} from '@comfyorg/account-core/billing'
import {
  computed,
  onScopeDispose,
  shallowReactive,
  shallowRef,
  watch,
} from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { t } from '@/i18n'
import { billingApi } from '@/platform/billing/api/billingApi'
import { reserveBillingTab } from '@/platform/billing/billingTab'
import { hostedBillingRoute } from '@/platform/billing/hostedBillingRoutes'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { registerRefreshOnReturn } from '@/platform/billing/refreshOnReturn'
import { reportError } from '@comfyorg/telemetry/reportError'

const CANCEL_READS = 10
const CANCEL_RECONCILE_TIMEOUT_MS = 30_000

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

type CancellationRequest = 'accepted' | 'refused' | 'unanswered'
type Cancellation =
  | { readonly phase: 'posting' }
  | { readonly phase: 'retry' }
  | { readonly phase: 'reading'; readonly request: CancellationRequest }
  | { readonly phase: 'unresolved'; readonly request: CancellationRequest }
type WorkspaceId = ReturnType<typeof useWorkspaceIdentity>['activeWorkspaceId']

const cancelingOperations = shallowReactive(new Map<string, Cancellation>())
const cancelKey = (workspaceId: WorkspaceId, id: string) =>
  JSON.stringify([workspaceId, id])
const latestCancellationRead = shallowReactive(
  new Map<string | null | undefined, BillingOperation>(),
)

function lastCancellationRead(id: string, workspaceId: WorkspaceId) {
  const read = latestCancellationRead.get(workspaceId)
  return read?.id === id ? read : undefined
}

let pendingPaymentRefresh: {
  readonly source: RecoverySource
  readonly stop: () => void
} | null = null

function armPendingPaymentRefresh(
  source: RecoverySource,
  refresh: () => Promise<unknown>,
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
  source: RecoverySource = 'plans',
) {
  const billing = useBillingContext()
  const { fetchPlans, fetchStatus } = billing
  const subscriptionPaymentRecovery = {
    plans: billing.subscriptionPaymentRecovery,
    status: billing.statusPaymentRecovery,
  }[source]
  const capabilities = useBillingCapabilities()
  const { flags } = useFeatureFlags()
  const workspace = useWorkspaceIdentity()

  function paymentPageOf(
    opId: string,
    operation: BillingOperation,
  ): RecoveryPaymentPage {
    if (operation.status !== 'pending') return { kind: 'unavailable' }
    if (validateActionUrl(operation.action_url)) return { kind: 'hostedPage' }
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
        workspaceId: workspace.activeWorkspaceId ?? undefined,
      },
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
  const current = computed(() => {
    const settled = latestCancellationRead.get(workspace.activeWorkspaceId)
    if (settled && isServedRecovery(settled.id)) return settled
    const read = operationRead.value
    return read.kind === 'read' &&
      read.workspaceId === workspace.activeWorkspaceId &&
      isServedRecovery(read.opId) &&
      read.operation.id === read.opId
      ? read.operation
      : undefined
  })
  const recoveryPlanTier = computed<PlanNotStartedBanner['planTier']>(
    () => current.value?.plan?.tier ?? null,
  )
  const cancellation = computed(() => {
    const id = subscriptionPaymentRecovery.value?.billing_op_id
    return id === undefined
      ? undefined
      : cancelingOperations.get(cancelKey(workspace.activeWorkspaceId, id))
  })
  const isCanceling = computed(
    () =>
      cancellation.value?.phase === 'posting' ||
      cancellation.value?.phase === 'reading',
  )
  const canRecheckCancellation = computed(
    () => cancellation.value?.phase === 'unresolved',
  )
  const canCancel = computed(
    () =>
      !canRecheckCancellation.value &&
      current.value?.status === 'pending' &&
      current.value.cancelable === true,
  )
  const recoveryPaymentPage = computed<RecoveryPaymentPage>(() => {
    if (cancellation.value) return { kind: 'unavailable' }
    const read = operationRead.value
    if (current.value) return paymentPageOf(current.value.id, current.value)
    return read.kind === 'loading'
      ? { kind: 'loading' }
      : { kind: 'unavailable' }
  })

  const supportUrl = computed(() => {
    const id = subscriptionPaymentRecovery.value?.billing_op_id
    return `mailto:support@comfy.org?body=${encodeURIComponent(id ? `Operation: ${id}` : '')}`
  })

  const retryUrl = computed(() => {
    const operation = current.value
    if (
      cancellation.value ||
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
        workspaceId: workspace.activeWorkspaceId ?? undefined,
      },
    )
    return checkout.kind === 'billing_web' ? checkout.url.href : undefined
  })

  let scope = new AbortController()
  let pauseReconciliation: (() => void) | undefined
  watch(
    [
      () => workspace.activeWorkspaceId,
      () => subscriptionPaymentRecovery.value?.billing_op_id,
    ],
    () => {
      scope.abort()
      pauseReconciliation?.()
      scope = new AbortController()
    },
    { flush: 'sync' },
  )
  onScopeDispose(() => {
    scope.abort()
    pauseReconciliation?.()
  })

  function acceptExactRead(
    id: string,
    workspaceId: typeof workspace.activeWorkspaceId,
    operation: BillingOperation | undefined,
  ) {
    if (operation?.id !== id) return
    if (isServedRecovery(id))
      operationRead.value = { kind: 'read', opId: id, workspaceId, operation }
    return operation
  }

  function mayRetryCancellation(exact: BillingOperation | undefined) {
    return exact?.status === 'pending' && exact.cancelable === true
  }

  function endsCancellationPoll(
    exact: BillingOperation | undefined,
    request: CancellationRequest,
  ) {
    if (exact === undefined) return false
    return (
      exact.status !== 'pending' ||
      (request === 'unanswered' && mayRetryCancellation(exact))
    )
  }

  async function pollCancellation(
    id: string,
    workspaceId: WorkspaceId,
    request: CancellationRequest,
    live: () => boolean,
    limit: number,
    signal: AbortSignal,
  ) {
    let exact: BillingOperation | undefined
    for (let attempt = 0; attempt < limit && live(); attempt++) {
      if (limit > 1)
        await new Promise((resolve) =>
          setTimeout(resolve, OPERATION_POLL_TIMING.initialMs),
        )
      if (!live()) return
      const next = await billingApi
        .getBillingOpStatus(id, signal)
        .catch(() => undefined)
      if (!live()) return
      exact = acceptExactRead(id, workspaceId, next)
      if (endsCancellationPoll(exact, request)) return exact
    }
    return exact
  }

  async function refreshAfterCancellation() {
    const reads = await Promise.allSettled([
      fetchPlans(),
      billing.fetchStatusFresh?.({ fresh: true }) ?? Promise.resolve(false),
      capabilities.refresh(),
    ])
    const status = reads[1]
    return (
      status.status === 'fulfilled' &&
      status.value &&
      reads.every((read) => read.status === 'fulfilled') &&
      billing.error.value === null
    )
  }

  function beginReconciliation(key: string, request: CancellationRequest) {
    const active: Cancellation = { phase: 'reading', request }
    const controller = new AbortController()
    const paused: Cancellation = { phase: 'unresolved', request }
    const live = () => cancelingOperations.get(key) === active
    const owned = () => live() || cancelingOperations.get(key) === paused
    const pause = () => {
      controller.abort()
      if (live()) cancelingOperations.set(key, paused)
      if (pauseReconciliation === pause) pauseReconciliation = undefined
    }
    pauseReconciliation?.()
    pauseReconciliation = pause
    cancelingOperations.set(key, active)
    return { live, owned, pause, signal: controller.signal }
  }

  async function applyCancellationRead(
    id: string,
    workspaceId: WorkspaceId,
    exact: BillingOperation | undefined,
    request: CancellationRequest,
    read: ReturnType<typeof beginReconciliation>,
    retryIfCancelable: boolean,
  ) {
    if (!read.live() || !exact) return
    const key = cancelKey(workspaceId, id)
    if (exact.status === 'pending' && request !== 'refused') {
      if (
        (request === 'unanswered' || retryIfCancelable) &&
        mayRetryCancellation(exact)
      ) {
        latestCancellationRead.set(workspaceId, exact)
        cancelingOperations.set(key, { phase: 'retry' })
      }
      return
    }
    if ((await refreshAfterCancellation()) && read.owned()) {
      latestCancellationRead.set(workspaceId, exact)
      cancelingOperations.delete(key)
    }
  }

  async function reconcileCancellation(
    id: string,
    workspaceId: WorkspaceId,
    request: CancellationRequest,
    limit: number,
    retryIfCancelable = limit > 1,
  ) {
    const read = beginReconciliation(cancelKey(workspaceId, id), request)
    let timer: ReturnType<typeof setTimeout> | undefined
    const settle = async () => {
      const exact = await pollCancellation(
        id,
        workspaceId,
        request,
        read.live,
        limit,
        read.signal,
      )
      await applyCancellationRead(
        id,
        workspaceId,
        exact,
        request,
        read,
        retryIfCancelable,
      )
    }
    try {
      await Promise.race([
        settle(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, CANCEL_RECONCILE_TIMEOUT_MS)
        }),
      ])
    } finally {
      clearTimeout(timer)
      read.pause()
    }
  }

  async function recheckCancellation(retryIfCancelable = true) {
    const id = subscriptionPaymentRecovery.value?.billing_op_id
    const entry = cancellation.value
    if (id === undefined || !entry) return
    if (entry.phase === 'unresolved' || entry.phase === 'retry')
      await reconcileCancellation(
        id,
        workspace.activeWorkspaceId,
        entry.phase === 'retry' ? 'unanswered' : entry.request,
        1,
        retryIfCancelable,
      )
  }

  async function cancelPayment() {
    const id = current.value?.id
    if (!id || !canCancel.value || isCanceling.value) return
    const workspaceId = workspace.activeWorkspaceId
    const key = cancelKey(workspaceId, id)
    const signal = scope.signal
    const posting: Cancellation = { phase: 'posting' }
    cancelingOperations.set(key, posting)
    const request = await postCancellation(id, signal)
    if (cancelingOperations.get(key) !== posting) return
    if (signal.aborted || request === undefined) {
      cancelingOperations.set(key, {
        phase: 'unresolved',
        request: request ?? 'unanswered',
      })
      return
    }
    await reconcileCancellation(
      id,
      workspaceId,
      request,
      request === 'refused' ? 1 : CANCEL_READS,
    )
  }

  async function postCancellation(id: string, owner: AbortSignal) {
    const request = new AbortController()
    const abort = () => request.abort()
    if (owner.aborted) return
    owner.addEventListener('abort', abort, { once: true })
    try {
      return await withTimeout(
        () => requestCancellation(id, request.signal),
        CANCEL_RECONCILE_TIMEOUT_MS,
      )
    } catch {
      return undefined
    } finally {
      request.abort()
      owner.removeEventListener('abort', abort)
    }
  }

  async function requestCancellation(id: string, signal: AbortSignal) {
    try {
      await billingApi.cancelBillingOp(id, signal)
      return 'accepted'
    } catch (error) {
      if (signal.aborted) return 'unanswered'
      if (
        error instanceof WorkspaceApiError &&
        error.status !== undefined &&
        error.status >= 400 &&
        error.status < 500 &&
        (error.code === 'NOT_CANCELABLE' || error.code === 'PAYMENT_IN_FLIGHT')
      ) {
        toast.warning(
          t(
            error.code === 'PAYMENT_IN_FLIGHT'
              ? 'billingOperation.cancelPaymentInFlight'
              : 'billingOperation.cancelPaymentNotCancelable',
          ),
        )
        return 'refused'
      }
      reportError(error, {
        surface: 'billing',
        errorType: 'error_canceling_signup_payment',
      })
      toast.error(t('billingOperation.cancelPaymentFailed'))
      return 'unanswered'
    }
  }

  function refreshBillingState() {
    return Promise.allSettled([
      fetchPlans(),
      fetchStatus(),
      capabilities.refresh(),
    ])
  }

  function reportPaymentUnavailable() {
    toast.error(t('subscription.signupPaymentRecovery.unavailable'))
    void refreshBillingState()
  }

  function canOpenPayment(
    id: string,
    workspaceId: typeof workspace.activeWorkspaceId,
  ) {
    return (
      isServedRecovery(id) &&
      workspace.activeWorkspaceId === workspaceId &&
      cancellation.value === undefined
    )
  }

  function pendingPaymentUrl(operation: BillingOperation, id: string) {
    return operation.id === id && operation.status === 'pending'
      ? validateActionUrl(operation.action_url)
      : undefined
  }

  async function finishPayment(): Promise<void> {
    const recovery = subscriptionPaymentRecovery.value
    if (!recovery || isOpeningPayment.value || cancellation.value) return
    const workspaceId = workspace.activeWorkspaceId
    const lastStatus = lastCancellationRead(
      recovery.billing_op_id,
      workspaceId,
    )?.status
    const tab = reserveBillingTab()
    if (!tab) {
      toast.warning(t('g.warning'), {
        description: t('subscription.preview.paymentPopupBlocked'),
      })
      return
    }
    isOpeningPayment.value = true
    try {
      const operation = await billingApi.getBillingOpStatus(
        recovery.billing_op_id,
      )
      if (
        lastStatus !==
          lastCancellationRead(recovery.billing_op_id, workspaceId)?.status ||
        !canOpenPayment(recovery.billing_op_id, workspaceId)
      ) {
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
        errorType: 'error_reading_signup_payment_recovery_action',
      })
      reportPaymentUnavailable()
    } finally {
      isOpeningPayment.value = false
    }
  }

  function refreshOnVerificationReturn() {
    armPendingPaymentRefresh(source, refreshBillingState)
  }

  watch(
    () =>
      [
        subscriptionPaymentRecovery.value?.billing_op_id,
        workspace.activeWorkspaceId,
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
      if (cancellation.value) {
        await recheckCancellation(false)
        return
      }
      const lastRead = lastCancellationRead(opId, workspaceId)
      try {
        const operation = await billingApi.getBillingOpStatus(opId)
        if (readState.stale || !isServedRecovery(opId)) return
        if (
          cancelingOperations.has(cancelKey(workspaceId, opId)) ||
          lastRead !== lastCancellationRead(opId, workspaceId)
        )
          return
        if (!acceptExactRead(opId, workspaceId, operation)) {
          operationRead.value = { kind: 'failed' }
          return
        }
        if (latestCancellationRead.get(workspaceId)?.id === opId)
          latestCancellationRead.set(workspaceId, operation)
      } catch (error) {
        if (!readState.stale && isServedRecovery(opId)) {
          operationRead.value = { kind: 'failed' }
        }
        reportError(error, {
          surface: 'billing',
          errorType: 'error_reading_signup_payment_recovery_plan',
        })
      }
    },
    { immediate: true },
  )

  return {
    subscriptionPaymentRecovery,
    recoveryPlanTier,
    recoveryPaymentPage,
    isOpeningPayment,
    supportUrl,
    retryUrl,
    canCancel,
    isCanceling,
    canRecheckCancellation,
    recheckCancellation: () => recheckCancellation(),
    cancelPayment,
    finishPayment,
    refreshOnVerificationReturn,
  }
}
