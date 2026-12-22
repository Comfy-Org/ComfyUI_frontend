<template>
  <div class="flex flex-col items-start gap-2 text-xs">
    <p role="status" class="m-0 text-white/70">
      {{ message ?? t('assetLineage.cannotLoad') }}
    </p>
    <p v-if="waitSeconds > 0" class="m-0 text-white/70 tabular-nums">
      {{ waitText }}
    </p>
    <Button
      variant="secondary"
      size="sm"
      :disabled="waitSeconds > 0"
      @click="emit('retry')"
    >
      {{ t('assetLineage.tryAgain') }}
    </Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useNow } from '@vueuse/core'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const { retryAt = 0, message } = defineProps<{
  message?: string
  /** Epoch milliseconds before which the server refuses another read. */
  retryAt?: number
}>()

const emit = defineEmits<{ retry: [] }>()

const { t } = useI18n()

const now = useNow({ interval: 1000 })
const waitSeconds = computed(() =>
  Math.max(0, Math.ceil((retryAt - now.value.getTime()) / 1000)),
)

const waitText = computed(() => {
  const seconds = waitSeconds.value
  if (seconds <= 60) return t('assetLineage.tryAgainIn', { seconds }, seconds)
  const minutes = Math.ceil(seconds / 60)
  return t('assetLineage.tryAgainInMinutes', { minutes }, minutes)
})
</script>
