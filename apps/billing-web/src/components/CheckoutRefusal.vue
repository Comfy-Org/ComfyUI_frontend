<script setup lang="ts">
import { useI18n } from 'vue-i18n'

const { message, canReturn } = defineProps<{
  message?: string
  canReturn: boolean
}>()
const emit = defineEmits<{ back: [] }>()
const { t } = useI18n()
</script>

<template>
  <section class="rounded-xl border border-border/50 bg-secondary p-6 text-sm">
    <p v-if="message !== undefined" class="m-0 text-destructive">
      {{ message }}
    </p>
    <h2 v-else>{{ t('checkout.fullPage.ending.refused.title') }}</h2>
    <button
      v-if="canReturn"
      type="button"
      class="mt-4 cursor-pointer text-foreground underline underline-offset-4"
      @click="emit('back')"
    >
      {{ t('checkout.back') }}
    </button>
  </section>
</template>
