<template>
  <Button
    :tooltip="buttonTooltip"
    tooltip-side="bottom"
    class="subscribe-to-run-button h-8 gap-1.5 rounded-lg px-4 group-data-narrow/docked-actionbar:max-w-full group-data-narrow/docked-actionbar:min-w-0 group-data-narrow/docked-actionbar:overflow-hidden group-data-narrow/docked-actionbar:px-2"
    variant="subscribe"
    size="unset"
    data-testid="subscribe-to-run-button"
    :data-dd-action-name="BILLING_ACTION_NAME.subscribeToRun"
    @click="handleSubscribeToRun"
  >
    <i class="icon-[lucide--lock]" />
    {{ buttonLabel }}
  </Button>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { breakpointsTailwind, useBreakpoints } from '@vueuse/core'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useRunButtonTelemetry } from '@/composables/useRunButtonTelemetry'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingUI } from '@/platform/billing/composables/useBillingUI'
import { useSubscriptionPaywall } from '@/platform/billing/composables/useSubscriptionPaywall'
import { registerSubscribeToRunPrompt } from '@/platform/billing/subscription/composables/useSubscribeCtaPresence'
import { subscribeToRunDialogOptions } from '@/platform/billing/subscription/utils/subscribeToRunDialogOptions'
import { BILLING_ACTION_NAME } from '@/platform/billing/utils/billingActionNames'
import { isCloud } from '@/platform/distribution/types'

const { t } = useI18n()

// Mounting suppresses TopbarSubscribeButton; see useSubscribeCtaPresence
registerSubscribeToRunPrompt()
const breakpoints = useBreakpoints(breakpointsTailwind)
const isMdOrLarger = breakpoints.greaterOrEqual('md')

const { permissions } = useBillingUI()
const { subscription, subscriptionState } = useBillingContext()
const { showSubscriptionDialog } = useSubscriptionPaywall()
const { trackRunButton } = useRunButtonTelemetry()

const canResubscribe = computed(() => permissions.value.canManageSubscription)

const buttonLabel = computed(() => {
  if (!canResubscribe.value) return t('subscription.inactive.runLabel')
  return isMdOrLarger.value
    ? t('subscription.subscribeToRunFull')
    : t('subscription.subscribeToRun')
})

const buttonTooltip = computed(() =>
  canResubscribe.value
    ? t('subscription.subscribeToRunFull')
    : t('subscription.inactive.memberRunTooltip'),
)

function handleSubscribeToRun() {
  if (isCloud) {
    trackRunButton({ subscribe_to_run: true })
  }

  showSubscriptionDialog(
    subscribeToRunDialogOptions({
      subscriptionState: subscriptionState.value,
      hasFunds: subscription.value?.hasFunds,
    }),
  )
}
</script>
