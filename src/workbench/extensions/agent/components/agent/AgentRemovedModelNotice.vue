<script setup lang="ts">
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
</script>

<template>
  <div
    role="status"
    data-testid="agent-removed-model-notice"
    class="relative flex items-start gap-2 overflow-hidden rounded-lg bg-background p-4 ring-1 ring-border/50 before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-primary"
  >
    <i
      aria-hidden="true"
      class="icon-[heroicons--information-circle-20-solid] size-5 text-primary"
    />
    <p class="my-0 min-w-0 flex-1 text-sm">
      {{ t('agent.removedModelNotice') }}
    </p>
  </div>
</template>
