<script setup lang="ts">
const { visible } = defineProps<{ visible: boolean }>()
</script>

<template>
  <p v-if="visible" role="status" class="my-0 text-xs text-muted-foreground">
    {{ $t('agent.consent.skippedSend') }}
  </p>
</template>
