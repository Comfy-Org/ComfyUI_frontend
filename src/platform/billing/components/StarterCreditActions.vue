<template>
  <div ref="actions" class="flex flex-wrap items-center gap-2">
    <Button variant="secondary" :size @click="choose('top_up')">{{
      t('starterCredit.add')
    }}</Button>
    <Button variant="inverted" :size @click="choose('plans')">{{
      t('starterCredit.plans')
    }}</Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useDocumentVisibility, useIntersectionObserver } from '@vueuse/core'
import { ref, useTemplateRef, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import { useBillingDialogs } from '@/platform/billing/composables/useBillingDialogs'
import type { CreditMessage } from '@/platform/billing/composables/useStarterCredit'
import { recordCreditMessage } from '@/platform/billing/composables/useStarterCredit'

const { notice, size = 'md' } = defineProps<{
  notice: CreditMessage
  size?: 'md' | 'lg'
}>()
const emit = defineEmits<{ chosen: [] }>()
const { t } = useI18n()
const dialogs = useBillingDialogs()
const actions = useTemplateRef('actions')
const visible = ref(false)
useIntersectionObserver(
  actions,
  ([entry]) => {
    visible.value =
      !!entry &&
      entry.target === actions.value &&
      entry.isIntersecting &&
      entry.intersectionRatio > 0
  },
  { threshold: 0.01 },
)
const tab = useDocumentVisibility()

watchEffect(() => {
  if (tab.value === 'visible' && visible.value)
    recordCreditMessage(notice, 'shown')
})

function choose(destination: 'plans' | 'top_up') {
  recordCreditMessage(notice, 'clicked', destination)
  emit('chosen')
  if (destination === 'plans') void dialogs.showSubscriptionRequiredDialog()
  else void dialogs.showTopUpCreditsDialog()
}
</script>
