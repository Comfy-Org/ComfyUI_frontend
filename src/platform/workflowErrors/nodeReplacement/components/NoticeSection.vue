<template>
  <div
    class="overflow-hidden rounded-lg border border-secondary not-first:mt-3"
  >
    <ErrorCardSection
      v-model:collapse="collapse"
      :data-testid="testId"
      :title
      :count
      severity="notice"
    >
      <div class="flex flex-col items-start gap-2 px-3 pb-2">
        <p class="m-0 text-xs/relaxed text-muted-foreground">
          {{ message }}
        </p>
        <slot name="buttons" />
      </div>
      <slot />
    </ErrorCardSection>
  </div>
</template>

<script setup lang="ts">
import ErrorCardSection from '@/platform/workflowErrors/panel/ErrorCardSection.vue'

const { testId, title, count, message } = defineProps<{
  testId: string
  title: string
  count: number
  message: string
}>()

const collapse = defineModel<boolean>('collapse', { default: false })
</script>
