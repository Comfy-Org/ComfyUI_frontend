<script setup lang="ts">
import type { AssetMetadata } from '@/platform/extApi/types'

defineProps<{
  metadata?: AssetMetadata
}>()
</script>

<template>
  <template v-if="metadata">
    <span
      v-if="metadata.baseModel"
      class="shrink-0 rounded-sm bg-muted px-1 py-0.5 text-2xs text-muted-foreground"
    >
      {{ metadata.baseModel }}
    </span>
    <span
      v-for="badge in metadata.badges ?? []"
      :key="badge"
      class="shrink-0 rounded-sm bg-primary/15 px-1 py-0.5 text-2xs text-foreground"
    >
      {{ badge }}
    </span>
  </template>
</template>
