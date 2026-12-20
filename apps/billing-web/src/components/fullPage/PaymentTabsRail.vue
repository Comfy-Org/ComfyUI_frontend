<script setup lang="ts">
import type { SavedPaymentMethod } from '@comfyorg/account-core/billing'

import type { PaymentTab, RailView } from '@/checkout/checkoutPage'
import PaymentFormError from '@/components/fullPage/PaymentFormError.vue'
import PaymentMethodTabs from '@/components/fullPage/PaymentMethodTabs.vue'
import SavedMethodPanel from '@/components/fullPage/SavedMethodPanel.vue'

const {
  rail,
  methods,
  locked = false,
  savedPayTarget,
} = defineProps<{
  rail: Extract<RailView, { kind: 'tabs' }>
  methods: readonly SavedPaymentMethod[]
  locked?: boolean
  savedPayTarget?: string
}>()

const emit = defineEmits<{
  selectTab: [tab: PaymentTab]
  paySaved: [savedMethodId: string]
  retrySaved: []
  retryElement: []
}>()
</script>

<template>
  <PaymentMethodTabs
    :selected="rail.tab"
    :inert="locked"
    @select="emit('selectTab', $event)"
  />
  <SavedMethodPanel
    v-if="rail.tab === 'saved'"
    :saved="rail.saved"
    :methods
    :pay-target="savedPayTarget"
    :locked
    @pay="emit('paySaved', $event)"
    @retry="emit('retrySaved')"
  >
    <template #pay>
      <slot name="pay" />
    </template>
  </SavedMethodPanel>
  <PaymentFormError
    v-if="rail.element === 'failed' && (rail.tab !== 'saved' || savedPayTarget)"
    rail="element"
    @retry="emit('retryElement')"
  />
</template>
