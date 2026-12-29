<template>
  <AppDialogPanel size="compact" class="w-90 max-w-full" @close="onClose">
    <template #title>
      {{
        notice.reason === 'expired'
          ? t('deploymentRun.expired')
          : t('deploymentRun.exhausted')
      }}
    </template>
    <p class="text-sm text-muted-foreground">{{ t('deploymentRun.next') }}</p>
    <template #footer>
      <StarterCreditActions :notice @chosen="onClose" />
    </template>
  </AppDialogPanel>
</template>

<script setup lang="ts">
import { watch } from 'vue'
import { useI18n } from 'vue-i18n'

import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'
import type { CreditMessage } from '@/platform/billing/composables/useStarterCredit'
import { currentCreditScope } from '@/platform/billing/composables/useStarterCredit'

import StarterCreditActions from './StarterCreditActions.vue'

const { notice, scopeKey, onClose } = defineProps<{
  notice: CreditMessage
  scopeKey: string
  onClose: () => void
}>()
const { t } = useI18n()
watch(
  () => currentCreditScope()?.key,
  (key) => {
    if (key !== scopeKey) onClose()
  },
  { immediate: true, flush: 'sync' },
)
</script>
