import type { BillingClient } from '@comfyorg/account-core/billing'
import {
  TOPUP_TAX_CLASSIFICATION_REQUIRED,
  TOPUP_TAX_REFUSAL,
} from '@comfyorg/account-core/billing'
import { throwIfAborted } from '@comfyorg/api-client/abortSignal'
import type { CreateTopupResponse } from '@comfyorg/billing-core'
import type { TopupAutoTopUpSettings } from '@comfyorg/ingest-types'
import type { PaymentIntentSource } from '@comfyorg/telemetry/types'
import { delay } from 'es-toolkit'
import { computed } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { billingApi } from '@/platform/billing/api/billingApi'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingSdkStore } from '@/platform/billing/sdk/billingSdkStore'
import { projectTopupPurchaseReceipt } from '@/platform/billing/sdk/topupOperationView'
import type {
  HostedCheckoutSession,
  OpenedTopupPurchase,
  TopupQuoteFacts,
} from '@/platform/billing/sdk/topupOperationView'
import { useBillingOperationStore } from '@/platform/billing/stores/billingOperationStore'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'

const RETRYABLE_CHECKOUT_REFUSALS: ReadonlyArray<readonly [number, string]> = [
  [409, 'TOPUP_CHECKOUT_BUSY'],
  [409, 'TOPUP_CHECKOUT_NOT_PAYABLE'],
  [503, 'TOPUP_CHECKOUT_UNAVAILABLE'],
]

const CHECKOUT_RETRY_DELAYS_MS = [1000, 2000]

function isRetryableCheckoutRefusal(
  error: unknown,
  enrollsAutoTopUp: boolean,
): boolean {
  return (
    error instanceof WorkspaceApiError &&
    !(enrollsAutoTopUp && error.code === 'TOPUP_CHECKOUT_NOT_PAYABLE') &&
    RETRYABLE_CHECKOUT_REFUSALS.some(
      ([status, code]) => error.status === status && error.code === code,
    )
  )
}

/**
 * The top-up quote, checkout session and operation the dialog reads, from one rail.
 * The rail is fixed when the dialog opens: a flag flip mid-operation must not
 * issue on one rail and observe on the other, or move a live operation
 * between two observers.
 */
export function useTopupOperation() {
  const { flags } = useFeatureFlags()
  const sdkStore = flags.billingSdkRailEnabled ? useBillingSdkStore() : null
  const operationStore = useBillingOperationStore()
  const billingContext = useBillingContext()
  const billingClient: BillingClient = sdkStore ? 'sdk' : 'legacy'

  const isAddingCredits = computed(() =>
    sdkStore ? sdkStore.isAddingCredits : operationStore.isAddingCredits,
  )
  const topupOperation = computed(() =>
    sdkStore
      ? sdkStore.topupActionOperation
      : operationStore.topupActionOperation,
  )

  function topup(
    amountCents: number,
    dispatchSignal?: AbortSignal,
  ): Promise<CreateTopupResponse | void> {
    if (sdkStore) return sdkStore.createTopup(amountCents, dispatchSignal)
    return dispatchSignal
      ? billingContext.topup(amountCents, dispatchSignal)
      : billingContext.topup(amountCents)
  }

  async function createHostedCheckout(
    amountCents: number,
    returnUrl: string,
    signal?: AbortSignal,
    autoTopUp?: TopupAutoTopUpSettings,
  ): Promise<HostedCheckoutSession> {
    for (const retryDelayMs of CHECKOUT_RETRY_DELAYS_MS) {
      try {
        return await mintHostedCheckout(
          amountCents,
          returnUrl,
          signal,
          autoTopUp,
        )
      } catch (error) {
        if (!isRetryableCheckoutRefusal(error, autoTopUp !== undefined))
          throw error
        await delay(retryDelayMs, { signal })
      }
    }
    return mintHostedCheckout(amountCents, returnUrl, signal, autoTopUp)
  }

  async function mintHostedCheckout(
    amountCents: number,
    returnUrl: string,
    signal: AbortSignal | undefined,
    autoTopUp: TopupAutoTopUpSettings | undefined,
  ): Promise<HostedCheckoutSession> {
    throwIfAborted(signal)
    if (sdkStore) {
      return sdkStore.createHostedTopupCheckout(
        amountCents,
        returnUrl,
        signal,
        autoTopUp,
      )
    }
    const { checkout_url, session_id } = await billingApi.createTopupCheckout(
      amountCents,
      returnUrl,
      signal,
      autoTopUp,
    )
    return session_id === undefined
      ? { url: checkout_url }
      : { url: checkout_url, sessionId: session_id }
  }

  async function readTopupPurchaseReceipt(
    purchaseId: string,
    signal: AbortSignal,
  ) {
    if (sdkStore)
      return useBillingSdkStore().readTopupPurchaseReceipt(purchaseId, signal)
    try {
      const purchase = await billingApi.getTopupPurchase(purchaseId, signal)
      if (purchase.purchase_id !== purchaseId) return undefined
      return projectTopupPurchaseReceipt({
        status: purchase.status,
        autoTopUp: purchase.auto_top_up,
        effectiveMonthlyBudgetCents: purchase.effective_monthly_budget_cents,
        autoTopUpActivation: purchase.auto_top_up_activation,
        autoTopUpActivationReason: purchase.auto_top_up_activation_reason,
      })
    } catch {
      return undefined
    }
  }

  async function openTopupPurchase(
    amountCents: number,
    signal: AbortSignal,
    autoTopUp: TopupAutoTopUpSettings | undefined,
  ): Promise<OpenedTopupPurchase | typeof TOPUP_TAX_REFUSAL | undefined> {
    if (sdkStore)
      return useBillingSdkStore().openTopupPurchase(
        amountCents,
        signal,
        autoTopUp,
      )
    try {
      const opened = await billingApi.createTopupPurchase(
        amountCents,
        signal,
        autoTopUp,
      )
      return {
        purchaseId: opened.purchase_id,
        offersEnrollment: Boolean(opened.auto_top_up_consent_token?.trim()),
      }
    } catch (error) {
      return error instanceof WorkspaceApiError &&
        error.code === TOPUP_TAX_CLASSIFICATION_REQUIRED
        ? TOPUP_TAX_REFUSAL
        : undefined
    }
  }

  async function quoteTopup(
    amountCents: number,
    signal: AbortSignal,
  ): Promise<TopupQuoteFacts | typeof TOPUP_TAX_REFUSAL | null> {
    if (sdkStore) return sdkStore.quoteTopup(amountCents, signal)
    try {
      const quoted = await billingApi.quoteTopup(amountCents, signal)
      const facts = {
        credits: quoted.credits,
        paymentConfigured: quoted.payment_method_configuration_id !== undefined,
        ...(quoted.hosted_checkout_required === undefined
          ? {}
          : { hostedCheckoutRequired: quoted.hosted_checkout_required }),
      }
      return quoted.balance_after_credits === undefined ||
        quoted.runs_paused_after === undefined
        ? facts
        : {
            ...facts,
            balanceAfter: {
              credits: quoted.balance_after_credits,
              runsPaused: quoted.runs_paused_after,
            },
          }
    } catch (error) {
      return error instanceof WorkspaceApiError &&
        error.code === TOPUP_TAX_CLASSIFICATION_REQUIRED
        ? TOPUP_TAX_REFUSAL
        : null
    }
  }

  function dismissOperation(operationId: string): void {
    if (sdkStore) sdkStore.dismissOperation(operationId)
    else operationStore.dismissOperation(operationId)
  }

  async function adoptPendingOperation(
    operationId: string,
    metadata: {
      attemptStartedAt: number
      paymentIntentSource?: PaymentIntentSource
    },
  ): Promise<void> {
    if (sdkStore) return
    await operationStore.startOperation(operationId, 'topup', metadata)
  }

  return {
    billingClient,
    isAddingCredits,
    topupOperation,
    topup,
    createHostedCheckout,
    dismissOperation,
    adoptPendingOperation,
    openTopupPurchase,
    readTopupPurchaseReceipt,
    quoteTopup,
  }
}
