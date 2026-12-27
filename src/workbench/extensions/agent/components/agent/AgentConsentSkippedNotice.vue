<script setup lang="ts">
const { visible, queued } = defineProps<{ visible: boolean; queued: boolean }>()
</script>

<template>
  <p v-if="visible" role="status" class="my-0 text-xs text-muted-foreground">
    {{ $t('agent.consent.skippedSend') }}
  </p>
  <p v-if="queued" role="status" class="my-0 text-xs text-muted-foreground">
    {{ $t('agent.consent.skippedQueuedSend') }}
  </p>
</template>
