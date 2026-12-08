<script setup lang="ts">
import type { AssetMetadata } from '@/platform/extApi/types'

defineProps<{
  metadata?: AssetMetadata
}>()
</script>

<template>
  <div
    v-if="metadata"
    data-part="widget-select-asset-metadata"
    class="flex items-start gap-2 border-t border-border p-2 text-2xs text-muted-foreground"
  >
    <img
      v-if="metadata.previewUrl"
      :src="metadata.previewUrl"
      alt=""
      class="size-10 shrink-0 rounded-sm object-cover"
    />
    <div class="min-w-0 flex-1 space-y-1">
      <p v-if="metadata.description" class="line-clamp-2 text-foreground">
        {{ metadata.description }}
      </p>
      <div v-if="metadata.triggerWords?.length" class="flex flex-wrap gap-1">
        <span
          v-for="word in metadata.triggerWords"
          :key="word"
          class="rounded-sm bg-secondary px-1 py-0.5 font-mono text-foreground"
        >
          {{ word }}
        </span>
      </div>
    </div>
  </div>
</template>
