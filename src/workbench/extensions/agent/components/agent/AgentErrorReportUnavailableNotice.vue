<script setup lang="ts">
const { visible } = defineProps<{ visible: boolean }>()
</script>

<template>
  <p
    v-if="visible"
    role="status"
    data-testid="agent-error-report-unavailable"
    class="my-0 flex items-start gap-2 text-sm text-muted-foreground"
  >
    <i aria-hidden="true" class="mt-0.5 icon-[lucide--file-x] text-warning" />
    {{ $t('agent.errorContext.reportUnavailable') }}
  </p>
</template>
