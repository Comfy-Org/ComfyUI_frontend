/**
 * The app's single billing SDK instance and the top-up effects the poller
 * performs today, moved onto the lifecycle's state: the progress toast and —
 * for an operation this tab reattached to rather than issued — the refresh,
 * dialog routing, toast, and telemetry that the dialog performs for the
 * operations it issues itself.
 */
import type {
  BillingOperationKind,
  BillingOperationState,
  BillingEventsReadOptions,
  BillingOperationTelemetryEvent,
  BillingResult,
  CapabilitiesReadOptions,
  PendingBillingOperation,
  PreviewSubscribeInput,
  SubscribeInput,
  BillingStatusReadOptions,
  CreditsReadOptions,
} from '@comfyorg/account-core/billing'
import {
  BILLING_CHECKOUT_FRICTION_TELEMETRY_EVENT,
  BILLING_OPERATION_TELEMETRY_EVENT,
  isTopupTaxRefusal,
  TOPUP_TAX_REFUSAL,
  toBillingTelemetryEvent,
  validateActionUrl,
} from '@comfyorg/account-core/billing'
import { fetchWithRetry } from '@comfyorg/api-client/fetchWithRetry'
import { webSessionRequests } from '@comfyorg/api-client/webSessionFetch'
import type {
  BillingBalanceResponse,
  BillingCapabilitiesRead,
  BillingEventsResponse,
  BillingPlansResponse,
  BillingStatusResponse,
  CreateTopupResponse,
  PreviewSubscribeResponse,
  SavedPaymentMethod,
} from '@comfyorg/billing-core'
import type { BillingSdkOptions } from '@comfyorg/billing-core/sdk'
import { createBillingSdk } from '@comfyorg/billing-core/sdk'
import type { TopupAutoTopUpSettings } from '@comfyorg/ingest-types'
import { useTelemetry } from '@comfyorg/telemetry'
import { until, useEventListener } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, shallowRef } from 'vue'

import { safeSessionStorage } from '@/base/storage/safeStorage'
import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { t } from '@/i18n'
import { refreshBilling } from '@/platform/billing/billingRefresh'
import { openBillingUrl } from '@/platform/billing/billingTab'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { provideBillingSdkStore } from '@/platform/billing/composables/useBillingReadRail'
import type {
  ProgressToast,
  ProgressToastKind,
} from '@/platform/billing/customerAttention'
import {
  isParkedCheckout,
  isUnsettled,
  needsCustomerAttention,
  progressToastKind,
} from '@/platform/billing/customerAttention'
import { getCheckoutJourneyPaymentIntentSource } from '@/platform/billing/utils/checkoutJourney'
import { isCloud } from '@/platform/distribution/types'
import { ingestApiUrl } from '@/platform/remote/ingest/ingestApiUrl'
import { useSettingsDialog } from '@/platform/settings/composables/useSettingsDialog'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import { useWorkspaceSession } from '@/platform/workspace/ports/workspaceSession'
import { useDialogStore } from '@/stores/dialogStore'

import { projectBillingBalance } from './billingBalanceView'
import { projectBillingCapabilities } from './billingCapabilitiesView'
import { projectBillingPlans } from './billingPlansView'
import { projectBillingStatus } from './billingStatusView'
import type { BillingOperationRecordView } from './operationRecordView'
import { projectOperationRecord } from './operationRecordView'
import type {
  SettledCommand,
  SettledSubscribeResponse,
  SubscriptionRailOutcome,
} from './subscriptionOperationView'
import {
  projectCancelOperationResult,
  projectPaymentPortalResult,
  projectPreviewSubscribeResult,
  projectSubscribeResult,
  projectSubscriptionResult,
} from './subscriptionOperationView'
import type {
  HostedCheckoutSession,
  OpenedTopupPurchase,
  TopupQuoteFacts,
} from './topupOperationView'
import {
  declineDetail,
  projectHostedTopupCheckoutResult,
  projectTopupOperation,
  projectTopupPurchaseReceipt,
  projectTopupResult,
} from './topupOperationView'
import { createWebSessionBillingSession } from './webSessionBillingSession'

const PROGRESS_SUMMARY = {
  topup: {
    processing: 'billingOperation.topupProcessing',
    action: 'billingOperation.topupActionRequired',
  },
  subscription: {
    processing: 'billingOperation.subscriptionProcessing',
    action: 'billingOperation.subscriptionActionRequired',
  },
} as const satisfies Record<string, Record<ProgressToastKind, string>>

const FRICTION_EVENT_NAMES: ReadonlySet<string> = new Set(
  Object.values(BILLING_CHECKOUT_FRICTION_TELEMETRY_EVENT),
)

function isFrictionEvent(event: BillingOperationTelemetryEvent): boolean {
  return FRICTION_EVENT_NAMES.has(event.name)
}

export const useBillingSdkStore = defineStore('billingSdk', () => {
  const workspaceAuthStore = useWorkspaceSession()
  const workspaceStore = useWorkspaceIdentity()
  const toast = useToast()
  const { flags } = useFeatureFlags()
  const billingCapabilities = useBillingCapabilities()

  const operations = shallowRef<readonly BillingOperationState[]>([])
  const dismissed = shallowRef<ReadonlySet<string>>(new Set())
  const resumedOperations = new Set<string>()
  const callerStarted = new Set<BillingOperationKind>()
  const offeredActions = new Map<string, Set<string>>()
  const progressToasts = new Map<string, ProgressToast>()
  const closedProgressToasts = new Set<string>()

  function sessionPorts(): Pick<
    BillingSdkOptions,
    'session' | 'scopeSource' | 'workspaceId'
  > {
    const requests = webSessionRequests()
    if (requests) {
      const session = createWebSessionBillingSession(requests)
      return {
        session,
        scopeSource: session,
        workspaceId: requests.workspaceId,
      }
    }
    return {
      session: workspaceAuthStore.getUnifiedSessionClient(),
      workspaceId: () => workspaceAuthStore.getUnifiedMintWorkspaceId(),
    }
  }

  const sdk = createBillingSdk({
    ...sessionPorts(),
    resolveUrl: ingestApiUrl,
    fetchImpl: fetchWithRetry,
    pointerStorage: safeSessionStorage,
    hostedDestination: () => flags.hostedBillingDestination,
    onTelemetry: reportTelemetry,
  })

  sdk.lifecycle.subscribe((state) => {
    operations.value = sdk.lifecycle.getSnapshot()
    if (state.kind === 'topup') onTopupChanged(state)
    else onSubscriptionChanged(state)
  })

  const wake = () => {
    if (document.visibilityState === 'visible') sdk.lifecycle.wake()
  }
  useEventListener(document, 'visibilitychange', wake)
  useEventListener(window, 'focus', wake)

  const topupViews = computed(() =>
    operations.value
      .filter((state) => !dismissed.value.has(state.id))
      .flatMap((state) => projectTopupOperation(state) ?? []),
  )
  const isAddingCredits = computed(() =>
    topupViews.value.some(
      (view) =>
        view.status === 'pending' &&
        view.authenticationState !== 'failed_retryable',
    ),
  )
  const topupActionOperation = computed(() =>
    topupViews.value.find(needsCustomerAttention),
  )

  // The lifecycle already refuses anything but https on the way in
  // (`operationLifecycle.ts` adoption, `operationState.ts` on every poll); the
  // same predicate runs again here so the rule holds for whoever publishes a
  // state, and so the guarantee is readable where the URL is handed out.
  const hostedActionUrl = (state: BillingOperationState): string | undefined =>
    state.phase === 'pending' ? validateActionUrl(state.actionUrl) : undefined

  const subscriptionActionUrl = computed(
    () =>
      operations.value.flatMap((state) =>
        state.kind === 'subscription' ? (hostedActionUrl(state) ?? []) : [],
      )[0] ?? null,
  )

  // The four below mirror `billingOperationStore`'s own predicates, including
  // where it does and does not scope to the active workspace: the lifecycle
  // keeps operations from a scope it has left, and a consumer switching rails
  // must not find a different answer on the other side.
  const operationRecords = computed(() =>
    operations.value.flatMap((state) => projectOperationRecord(state) ?? []),
  )

  const hasPendingOperations = computed(() =>
    operationRecords.value.some((record) => record.status === 'pending'),
  )

  const isSettingUp = computed(() =>
    operationRecords.value.some(
      (record) =>
        record.kind === 'subscription' &&
        record.status === 'pending' &&
        record.authenticationState !== 'requires_action' &&
        record.authenticationState !== 'failed_retryable' &&
        !isParkedCheckout(record) &&
        record.workspaceId === workspaceStore.activeWorkspaceId,
    ),
  )

  const subscriptionActionOperation = computed(() =>
    operationRecords.value.find(
      (record) =>
        record.kind === 'subscription' &&
        record.workspaceId === workspaceStore.activeWorkspaceId &&
        needsCustomerAttention(record),
    ),
  )

  const unsettledSubscriptionOperation = computed(() =>
    operationRecords.value.find(
      (record) =>
        record.kind === 'subscription' &&
        record.workspaceId === workspaceStore.activeWorkspaceId &&
        isUnsettled(record),
    ),
  )

  function getOperation(opId: string): BillingOperationRecordView | undefined {
    return operationRecords.value.find((record) => record.opId === opId)
  }

  // A top-up the dialog issued is reported by the dialog, exactly as before;
  // the lifecycle's events stand in for the poller's only on an operation
  // this tab reattached to. A cancel or subscribe the caller announced with
  // its own `started` keeps that one event: the lifecycle's `started` is
  // dropped inside the caller's command window, and its terminal is always
  // forwarded, since only the lifecycle holds the operation's id, category
  // and timing. A command no caller announced — a resubscribe, a checkout
  // that reports nothing — is reported at both ends by the lifecycle.
  // Friction inside an operation has no other reporter, so it always goes.
  function reportTelemetry(event: BillingOperationTelemetryEvent) {
    if (isFrictionEvent(event)) {
      useTelemetry()?.trackBillingEvent(toBillingTelemetryEvent(event))
      return
    }
    if (event.operation_type === 'topup' && !event.resumed) return
    const started = event.name === BILLING_OPERATION_TELEMETRY_EVENT.started
    if (started && event.resumed) resumedOperations.add(event.billing_op_id)
    if (started && !event.resumed && callerStarted.has(event.operation_type)) {
      return
    }
    useTelemetry()?.trackBillingEvent(
      toBillingTelemetryEvent(
        event,
        getCheckoutJourneyPaymentIntentSource(event.billing_op_id),
      ),
    )
  }

  // Sound because the lifecycle runs one command per kind at a time and
  // emits both of an issued operation's events before the command resolves.
  async function withCallerStart<T>(
    kind: BillingOperationKind,
    run: () => Promise<T>,
  ): Promise<T> {
    callerStarted.add(kind)
    try {
      return await run()
    } finally {
      callerStarted.delete(kind)
    }
  }

  function onTopupChanged(state: BillingOperationState) {
    if (state.phase === 'pending') {
      syncProgressToast(state, 'topup')
      return
    }
    clearProgressToast(state.id)
    closedProgressToasts.delete(state.id)
    dismissed.value = new Set(
      [...dismissed.value].filter((id) => id !== state.id),
    )
    if (state.phase === 'timed_out') {
      toast.error(t('billingOperation.topupTimeout'))
    }
    if (resumedOperations.delete(state.id)) void settleResumed(state)
  }

  function syncProgressToast(
    state: PendingBillingOperation,
    kind: keyof typeof PROGRESS_SUMMARY,
  ) {
    const progress = progressToastKind({
      actionUrl: state.actionUrl,
      phase: state.serverPhase,
    })
    const current = progressToasts.get(state.id)
    if (current?.kind === progress) return
    if (current && toast.takeClosedByUser(current.id)) {
      closedProgressToasts.add(state.id)
    }
    clearProgressToast(state.id)
    if (
      progress === undefined ||
      (progress === 'processing' && closedProgressToasts.has(state.id))
    ) {
      return
    }
    const title = t(PROGRESS_SUMMARY[kind][progress])
    const id =
      progress === 'action' ? toast.warning(title) : toast.loading(title)
    progressToasts.set(state.id, { kind: progress, id })
  }

  function clearProgressToast(operationId: string) {
    const current = progressToasts.get(operationId)
    if (!current) return
    toast.dismiss(current.id)
    progressToasts.delete(operationId)
  }

  function onSubscriptionChanged(state: BillingOperationState) {
    if (state.phase !== 'pending') {
      clearProgressToast(state.id)
      closedProgressToasts.delete(state.id)
      offeredActions.delete(state.id)
      if (resumedOperations.delete(state.id)) {
        void settleResumedSubscription(state)
      }
      return
    }
    if (state.kind === 'subscription') syncProgressToast(state, 'subscription')
    if (resumedOperations.has(state.id)) return
    openHostedAction(state)
  }

  function openHostedStep(operationId: string, actionUrl: string): boolean {
    if (!openBillingUrl(actionUrl)) return false
    sdk.lifecycle.reportHostedStepOpened(operationId, 'new_tab')
    return true
  }

  function isHostedStepOwed(operationId: string, actionUrl: string): boolean {
    const current = sdk.lifecycle.get(operationId)
    return current !== undefined && hostedActionUrl(current) === actionUrl
  }

  function openHostedAction(state: PendingBillingOperation) {
    const actionUrl = hostedActionUrl(state)
    if (actionUrl === undefined) return
    const offered = offeredActions.get(state.id) ?? new Set<string>()
    if (offered.has(actionUrl)) return
    offeredActions.set(state.id, offered.add(actionUrl))
    if (openHostedStep(state.id, actionUrl)) return
    toast.warning(t('g.warning'), {
      description: t('subscription.preview.paymentPopupBlocked'),
      action: {
        label: t('subscription.planLoadErrorRetry'),
        onClick: () => {
          if (isHostedStepOwed(state.id, actionUrl)) {
            openHostedStep(state.id, actionUrl)
          }
        },
      },
    })
  }

  async function settleResumed(state: BillingOperationState) {
    if (state.phase === 'succeeded') {
      await Promise.allSettled([
        refreshBilling('account'),
        billingCapabilities.refresh(),
      ])
      useDialogStore().closeDialog({ key: 'top-up-credits' })
      useSettingsDialog().show(isCloud ? 'workspace' : 'credits')
      toast.success(t('billingOperation.topupSuccess'), {
        duration: 5000,
      })
      return
    }
    if (state.phase === 'failed') {
      toast.error(t('billingOperation.topupFailed'), {
        description: declineDetail(state.declineReason),
        duration: 7000,
      })
    }
  }

  // A subscribe this tab reattached to after a reload has no checkout left to
  // report it, so it settles the way the poller settled it. Only a subscribe
  // is ever reattached: the status names a pending subscription or top-up.
  async function settleResumedSubscription(state: BillingOperationState) {
    if (state.phase === 'succeeded') {
      await refreshAfterSubscriptionChange()
      toast.success(t('billingOperation.subscriptionSuccess'), {
        duration: 5000,
      })
      return
    }
    if (state.phase === 'timed_out') {
      toast.error(t('billingOperation.subscriptionTimeout'))
      return
    }
    if (state.phase === 'failed') {
      toast.error(t('billingOperation.subscriptionFailed'), {
        description: declineDetail(state.declineReason),
        duration: 7000,
      })
    }
  }

  async function createTopup(
    amountCents: number,
    dispatchSignal?: AbortSignal,
  ): Promise<CreateTopupResponse | undefined> {
    const result = await sdk.topup.createTopupCheckout({
      amountCents,
      ...(dispatchSignal === undefined ? {} : { dispatchSignal }),
    })
    if (
      result.status === 'error' &&
      result.code === 'SUPERSEDED' &&
      dispatchSignal?.aborted
    )
      return undefined
    if (result.status === 'ok') void billingCapabilities.refresh()
    return projectTopupResult(result, amountCents)
  }

  async function quoteTopup(
    amountCents: number,
    signal: AbortSignal,
  ): Promise<TopupQuoteFacts | typeof TOPUP_TAX_REFUSAL | null> {
    const quoted = await sdk.topup.quoteTopup({ amountCents, signal })
    if (quoted.status !== 'ok')
      return isTopupTaxRefusal(quoted) ? TOPUP_TAX_REFUSAL : null
    const {
      credits,
      paymentMethodConfigurationId,
      balanceAfter,
      hostedCheckoutRequired,
    } = quoted.value
    return {
      credits,
      paymentConfigured: paymentMethodConfigurationId !== undefined,
      ...(balanceAfter === undefined ? {} : { balanceAfter }),
      ...(hostedCheckoutRequired === undefined
        ? {}
        : { hostedCheckoutRequired }),
    }
  }

  async function readTopupPurchaseReceipt(
    purchaseId: string,
    signal: AbortSignal,
  ) {
    const read = await sdk.topup.readTopupPurchase(purchaseId, signal)
    return read.status === 'ok' && read.value.purchaseId === purchaseId
      ? projectTopupPurchaseReceipt(read.value)
      : undefined
  }

  async function openTopupPurchase(
    amountCents: number,
    signal: AbortSignal,
    autoTopUp: TopupAutoTopUpSettings | undefined,
  ): Promise<OpenedTopupPurchase | typeof TOPUP_TAX_REFUSAL | undefined> {
    const opened = await sdk.topup.createTopupPurchase({
      amountCents,
      signal,
      ...(autoTopUp === undefined ? {} : { autoTopUp }),
    })
    if (opened.status !== 'ok')
      return isTopupTaxRefusal(opened) ? TOPUP_TAX_REFUSAL : undefined
    return {
      purchaseId: opened.value.purchaseId,
      offersEnrollment: Boolean(opened.value.autoTopUpConsentToken?.trim()),
    }
  }

  async function createHostedTopupCheckout(
    amountCents: number,
    returnUrl: string,
    signal?: AbortSignal,
    autoTopUp?: TopupAutoTopUpSettings,
  ): Promise<HostedCheckoutSession> {
    return projectHostedTopupCheckoutResult(
      await sdk.topup.createHostedTopupCheckout({
        amountCents,
        returnUrl,
        ...(signal === undefined ? {} : { signal }),
        ...(autoTopUp === undefined ? {} : { autoTopUp }),
      }),
    )
  }

  // The backend gate on these routes is independent of the client flag, so a
  // 404 means the rail is on too early. One answer settles it for the tab:
  // every later action goes straight to the legacy call.
  const subscriptionRouteAvailable = shallowRef(true)

  async function onSubscriptionRoute<T>(
    run: () => Promise<SubscriptionRailOutcome<T>>,
  ): Promise<SubscriptionRailOutcome<T>> {
    if (!subscriptionRouteAvailable.value) return { status: 'unavailable' }
    const outcome = await run()
    if (outcome.status === 'unavailable') {
      subscriptionRouteAvailable.value = false
    }
    return outcome
  }

  async function runSubscriptionCommand<T>(
    command: () => Promise<SubscriptionRailOutcome<T>>,
    refresh: () => Promise<void>,
  ): Promise<SubscriptionRailOutcome<T>> {
    const outcome = await onSubscriptionRoute(command)
    if (outcome.status === 'ok') await refresh()
    return outcome
  }

  // What the poller refreshes when one of its operations succeeds, so the
  // panels read the same state whichever rail settled the operation.
  async function refreshAfterCancel(): Promise<void> {
    await Promise.allSettled([
      refreshBilling('account'),
      billingCapabilities.refresh(),
    ])
  }

  async function refreshAfterSubscriptionChange(): Promise<void> {
    await Promise.allSettled([
      refreshBilling('subscription'),
      billingCapabilities.refresh(),
    ])
  }

  function cancelSubscription(): Promise<
    SubscriptionRailOutcome<SettledCommand>
  > {
    return withCallerStart('cancel', () =>
      runSubscriptionCommand(
        async () =>
          projectSubscriptionResult(await sdk.commands.cancelSubscription()),
        refreshAfterCancel,
      ),
    )
  }

  function resubscribe(): Promise<SubscriptionRailOutcome<SettledCommand>> {
    return runSubscriptionCommand(
      async () => projectSubscriptionResult(await sdk.commands.resubscribe()),
      refreshAfterSubscriptionChange,
    )
  }

  function subscribe(
    input: SubscribeInput,
    { callerStarted: announced = false }: { callerStarted?: boolean } = {},
  ): Promise<SubscriptionRailOutcome<SettledSubscribeResponse>> {
    const run = () =>
      runSubscriptionCommand(
        async () => projectSubscribeResult(await sdk.commands.subscribe(input)),
        refreshAfterSubscriptionChange,
      )
    return announced ? withCallerStart('subscription', run) : run()
  }

  // A quote changes nothing, so it refreshes nothing; it shares the route
  // latch because the backend gates it with the rest of them.
  async function previewSubscribe(
    input: PreviewSubscribeInput,
  ): Promise<SubscriptionRailOutcome<PreviewSubscribeResponse>> {
    return onSubscriptionRoute(async () =>
      projectPreviewSubscribeResult(await sdk.commands.previewSubscribe(input)),
    )
  }

  async function openPaymentPortal(
    returnUrl: string,
  ): Promise<SubscriptionRailOutcome<string>> {
    const outcome = await onSubscriptionRoute(async () =>
      projectPaymentPortalResult(
        await sdk.commands.openPaymentPortal({ returnUrl }),
      ),
    )
    // The portal may add or remove a card and says nothing on the way back, so
    // handing the URL out is the last moment this tab's list is known good.
    if (outcome.status === 'ok') sdk.paymentMethods.invalidate()
    return outcome
  }

  async function cancelOperation(
    opId: string,
  ): Promise<SubscriptionRailOutcome> {
    return projectCancelOperationResult(
      await sdk.commands.cancelOperation(opId),
    )
  }

  /** Adopts the operation the server reports pending; true once one is adopted. */
  async function recover(): Promise<boolean> {
    const adopted = await sdk.lifecycle.recover()
    return adopted.status === 'ok' && adopted.value !== undefined
  }

  /**
   * Adopt the operation the server reports pending and resolve once it settles,
   * for the caller that has something to decide on the outcome.
   * `lifecycle.recover()` resolves at adoption, not at settlement, and it
   * adopts whatever the server names — so an id other than the one asked for
   * means the pointer this caller held is stale.
   */
  async function recoverPendingOperation(
    opId: string,
  ): Promise<BillingOperationRecordView | undefined> {
    const adopted = await sdk.lifecycle.recover()
    if (adopted.status === 'error' || adopted.value?.id !== opId) {
      return undefined
    }
    const record = computed(() => getOperation(opId))
    return until(record).toMatch(
      (view) => view === undefined || view.status !== 'pending',
    )
  }

  // The readers the commands above already refresh after a success, exposed
  // so the panels read the state the rail settled rather than a second read
  // through the workspace client.
  async function readStatus(
    options?: BillingStatusReadOptions,
  ): Promise<BillingResult<BillingStatusResponse>> {
    const result = await sdk.status.read(options)
    if (result.status === 'error') return result
    const status = projectBillingStatus(result.value.status)
    return status === undefined
      ? { status: 'error', code: 'MALFORMED_RESPONSE' }
      : { status: 'ok', value: status }
  }

  async function readBalance(
    options?: CreditsReadOptions,
  ): Promise<BillingResult<BillingBalanceResponse>> {
    const result = await sdk.credits.read(options)
    return result.status === 'ok'
      ? { status: 'ok', value: projectBillingBalance(result.value.balance) }
      : result
  }

  async function readPlans(): Promise<BillingResult<BillingPlansResponse>> {
    const result = await sdk.plans.read()
    if (result.status === 'error') return result
    const plans = projectBillingPlans(result.value.data)
    return plans === undefined
      ? { status: 'error', code: 'MALFORMED_RESPONSE' }
      : { status: 'ok', value: plans }
  }

  async function readCapabilities(
    options: CapabilitiesReadOptions,
  ): Promise<BillingResult<BillingCapabilitiesRead>> {
    const result = await sdk.capabilities.read(options)
    return result.status === 'ok'
      ? { status: 'ok', value: projectBillingCapabilities(result.value) }
      : result
  }

  async function readPaymentMethods(): Promise<
    BillingResult<SavedPaymentMethod[]>
  > {
    const result = await sdk.paymentMethods.read()
    return result.status === 'ok'
      ? { status: 'ok', value: [...result.value.methods] }
      : result
  }

  function savedPaymentMethodsSnapshot(): SavedPaymentMethod[] | undefined {
    const snapshot = sdk.paymentMethods.getSnapshot()
    return snapshot && [...snapshot.methods]
  }

  // The one read with nothing to project: the events response carries no
  // int64, so the decoded page already holds the numbers the host's type
  // says it does. Only the scope and read instant the snapshot adds are
  // dropped here.
  async function readEvents(
    options?: BillingEventsReadOptions,
  ): Promise<BillingResult<BillingEventsResponse>> {
    const result = await sdk.events.read(options)
    if (result.status === 'error') return result
    const { events, page, limit, total, totalPages } = result.value
    return {
      status: 'ok',
      value: { events: [...events], page, limit, total, totalPages },
    }
  }

  function dismissOperation(operationId: string) {
    dismissed.value = new Set([...dismissed.value, operationId])
  }

  return {
    isAddingCredits,
    topupActionOperation,
    subscriptionActionUrl,
    hasPendingOperations,
    isSettingUp,
    subscriptionActionOperation,
    unsettledSubscriptionOperation,
    subscriptionRouteAvailable,
    getOperation,
    recoverPendingOperation,
    createTopup,
    createHostedTopupCheckout,
    openTopupPurchase,
    readTopupPurchaseReceipt,
    quoteTopup,
    subscribe,
    previewSubscribe,
    cancelSubscription,
    resubscribe,
    openPaymentPortal,
    cancelOperation,
    recover,
    readStatus,
    readBalance,
    readPlans,
    readCapabilities,
    readPaymentMethods,
    savedPaymentMethodsSnapshot,
    readEvents,
    dismissOperation,
  }
})

provideBillingSdkStore(useBillingSdkStore)
