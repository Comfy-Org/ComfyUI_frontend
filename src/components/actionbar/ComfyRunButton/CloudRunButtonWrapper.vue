<template>
  <ComfyQueueButton
    v-if="canRunWorkflows"
    :payment-recovery-lock="null"
    @payment-recovery-click="showPaymentRecoveryDialog(refreshOnReturn)"
  />
  <ComfyQueueButton
    v-else-if="
      !showsSubscribeToRunPrompt || paymentRecoveryLock || isSalesManagedPlan
    "
    :payment-recovery-lock="paymentRecoveryLock"
    @payment-recovery-click="showPaymentRecoveryDialog(refreshOnReturn)"
  />
  <SubscribeToRunButton v-else />
</template>
<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { computed } from 'vue'

import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { usePaymentRecoveryDialog } from '@/platform/billing/composables/usePaymentRecoveryDialog'
import SubscribeToRunButton from '@/platform/billing/subscription/components/SubscribeToRun.vue'
import { isSalesManagedTier } from '@/platform/billing/subscription/constants/tierPricing'
import ComfyQueueButton from '@/platform/queue/components/run/ComfyQueueButton.vue'
import { useDeploymentRunPresentation } from '@/platform/telemetry/deploymentRun'

const { showsSubscribeToRunPrompt, subscription, fetchStatus, fetchBalance } =
  useBillingContext()
const { canRunWorkflows } = useBillingCapabilities()
const { paymentRecoveryLock, refreshCapabilities, showPaymentRecoveryDialog } =
  usePaymentRecoveryDialog()

// A sales-managed plan has no self-serve checkout to upsell into; the run
// button stays a run button and lapsed access routes through sales.
const isSalesManagedPlan = computed(() =>
  isSalesManagedTier(subscription.value?.tier),
)
useDeploymentRunPresentation(() => {
  if (paymentRecoveryLock.value || isSalesManagedPlan.value) return
  return canRunWorkflows.value || !showsSubscribeToRunPrompt.value
    ? 'run'
    : 'subscribe'
})

let billingRefreshRequest: Promise<void> | null = null
let refreshBillingOnFocus = false

function refreshOnReturn() {
  refreshBillingOnFocus = true
}

function refreshStaleBillingState() {
  if (
    billingRefreshRequest ||
    (!refreshBillingOnFocus &&
      (!showsSubscribeToRunPrompt.value || paymentRecoveryLock.value))
  ) {
    return
  }

  refreshBillingOnFocus = false
  billingRefreshRequest = Promise.allSettled([
    fetchStatus(),
    fetchBalance(),
    refreshCapabilities(),
  ]).then(() => undefined)
  void billingRefreshRequest.finally(() => {
    billingRefreshRequest = null
  })
}

useEventListener(window, 'focus', refreshStaleBillingState)
useEventListener(document, 'visibilitychange', () => {
  if (document.visibilityState === 'visible') refreshStaleBillingState()
})
</script>
