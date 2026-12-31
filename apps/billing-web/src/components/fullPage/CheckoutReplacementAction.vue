<template>
  <button
    v-if="available"
    type="button"
    class="self-start text-sm font-semibold underline"
    :disabled="disabled"
    @click="emit('replace')"
  >
    {{ t('checkout.fullPage.outcome.tryAnotherPaymentMethod') }}
  </button>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

defineProps<{ available: boolean; disabled: boolean }>()
const emit = defineEmits<{ replace: [] }>()
const { t } = useI18n()
</script>
