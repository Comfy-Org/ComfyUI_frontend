<template>
  <AppDialogPanel size="compact" class="w-90 max-w-full" @close="onClose">
    <template #title>{{ t('starterCredit.received', { amount }) }}</template>
    <p class="text-sm text-muted-foreground">
      {{
        notice.offer.scope === 'shared'
          ? t('starterCredit.coversCloud', { date })
          : t('starterCredit.coversDeployments', { date })
      }}
    </p>
    <template #footer>
      <Button variant="inverted" size="lg" @click="onClose">{{
        t('g.continue')
      }}</Button>
    </template>
  </AppDialogPanel>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { formatUsdFromCents } from '@comfyorg/shared-frontend-utils/creditsUtil'
import { useDocumentVisibility } from '@vueuse/core'
import { computed, watch, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'
import type { CreditMessage } from '@/platform/billing/composables/useStarterCredit'
import { recordCreditMessage } from '@/platform/billing/composables/useStarterCredit'

const { notice, isCurrent, onClose } = defineProps<{
  notice: CreditMessage
  isCurrent: () => boolean
  onClose: () => void
}>()
const { t, d, locale } = useI18n()
const amount = computed(() =>
  formatUsdFromCents({
    cents: notice.offer.amount_cents,
    locale: locale.value,
    numberOptions: {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 0,
    },
  }),
)
const date = computed(() =>
  d(new Date(notice.offer.expires_at), { month: 'short', day: 'numeric' }),
)
const tab = useDocumentVisibility()
watchEffect(() => {
  if (tab.value === 'visible' && isCurrent())
    recordCreditMessage(notice, 'shown')
})
watch(
  () => isCurrent(),
  (current) => {
    if (!current) onClose()
  },
  { immediate: true, flush: 'sync' },
)
</script>
