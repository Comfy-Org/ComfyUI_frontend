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
                seconds: waitSeconds,
              })
            : t('subscription.plansLink.budgetRefused.unavailable.tryAgain')
        }}
      </Button>
    </template>
  </AppDialogPanel>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useNow } from '@vueuse/core'
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'

const { availableAt, onTryAgain, onClose } = defineProps<{
  availableAt: number
  onTryAgain: () => void
  onClose: () => void
}>()

const { t } = useI18n()

const { now, resume } = useNow({ interval: 1000, controls: true })
const waitSeconds = computed(() =>
  Math.max(0, Math.ceil((availableAt - now.value.getTime()) / 1000)),
)

watch(
  () => availableAt,
  () => {
    now.value = new Date()
    resume()
  },
  { flush: 'sync' },
)

function tryAgain() {
  onClose()
  onTryAgain()
}
</script>
