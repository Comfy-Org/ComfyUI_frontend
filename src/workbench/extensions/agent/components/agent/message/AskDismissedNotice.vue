<script setup lang="ts">
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
</script>

<template>
  <p role="status" class="m-0 text-sm/5 text-muted-foreground">
    {{ t('agent.askDismissed') }}
  </p>
</template>
