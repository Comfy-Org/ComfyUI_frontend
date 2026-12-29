<script setup lang="ts">
import { useI18n } from 'vue-i18n'

const { message, visible = true } = defineProps<{
  message?: string
  visible?: boolean
}>()
const emit = defineEmits<{ retry: [] }>()
const { t } = useI18n()
</script>

<template>
  <div
    v-if="visible"
    role="alert"
    class="mb-4 flex items-center justify-between gap-3 text-sm"
  >
    <span>{{ message ?? t('checkout.fullPage.summary.taxUnavailable') }}</span>
    <button type="button" class="underline" @click="emit('retry')">
      {{ t('checkout.fullPage.summary.taxRetry') }}
    </button>
  </div>
</template>
