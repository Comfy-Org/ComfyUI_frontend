<template>
  <AppDialogPanel
    size="compact"
    class="w-90 max-w-full"
    data-testid="budget-check-unavailable-dialog"
    @close="onClose"
  >
    <template #title>
      <span class="flex items-center gap-2">
        <i
          class="icon-[lucide--cloud-off] text-muted-foreground"
          aria-hidden="true"
        />
        {{ t('subscription.plansLink.runRefusedTitle') }}
      </span>
    </template>

    <p class="m-0 text-sm text-muted-foreground">
      {{ t('subscription.plansLink.budgetRefused.unavailable.body') }}
    </p>

    <template #footer>
      <Button variant="muted-textonly" size="lg" @click="onClose">
        {{ t('g.close') }}
      </Button>
      <Button
        variant="inverted"
        size="lg"
        :disabled="waitSeconds > 0"
        @click="tryAgain"
      >
        {{
          waitSeconds > 0
            ? t('subscription.plansLink.budgetRefused.unavailable.tryAgainIn', {
                seconds: waitSeconds
              })
            : t('subscription.plansLink.budgetRefused.unavailable.tryAgain')
        }}
      </Button>
    </template>
  </AppDialogPanel>
</template>

<script setup lang="ts">
import { useNow } from '@vueuse/core'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'
import Button from '@comfyorg/design-system/button/Button'

const { retryAfterSeconds, onTryAgain, onClose } = defineProps<{
  retryAfterSeconds: number
  onTryAgain: () => void
  onClose: () => void
}>()

const { t } = useI18n()

const availableAt = Date.now() + retryAfterSeconds * 1000
const now = useNow({ interval: 1000 })
const waitSeconds = computed(() =>
  Math.max(0, Math.ceil((availableAt - now.value.getTime()) / 1000))
)

function tryAgain() {
  onClose()
  onTryAgain()
}
</script>
