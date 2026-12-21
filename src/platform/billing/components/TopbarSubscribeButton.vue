<template>
  <Button
    v-if="isCloud && isFreeTier && !subscribeToRunPromptVisible"
    class="mr-2 shrink-0"
    variant="subscribe"
    size="sm"
    data-testid="topbar-subscribe-button"
    :data-dd-action-name="BILLING_ACTION_NAME.subscribeTopbar"
    @click="handleClick"
  >
    {{ $t('subscription.subscribeForMore') }}
  </Button>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'

import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useSubscribeToRunPromptPresence } from '@/platform/billing/subscription/composables/useSubscribeCtaPresence'
import { useSubscriptionDialog } from '@/platform/billing/subscription/composables/useSubscriptionDialog'
import { BILLING_ACTION_NAME } from '@/platform/billing/utils/billingActionNames'
import { isCloud } from '@/platform/distribution/types'

const { isFreeTier } = useBillingContext()
const subscribeToRunPromptVisible = useSubscribeToRunPromptPresence()
const subscriptionDialog = useSubscriptionDialog()

function handleClick() {
  void subscriptionDialog.showPricingTable({ reason: 'subscribe_now_button' })
}
</script>
