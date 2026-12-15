<template>
  <span class="flex min-w-0 items-center gap-2">
    <span
      class="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-sm text-foreground"
      aria-hidden="true"
    >
      {{ initial }}
    </span>
    <span class="flex min-w-0 flex-col text-start text-sm">
      <span class="flex min-w-0 items-center gap-1">
        <TextTooltip :text="name">
          <span class="truncate text-foreground">{{ name }}</span>
        </TextTooltip>
        <span v-if="you" class="shrink-0 text-muted-foreground">
          ({{ $t('g.you') }})
        </span>
      </span>
      <TextTooltip v-if="email !== name" :text="email">
        <span class="truncate text-xs text-muted-foreground">{{ email }}</span>
      </TextTooltip>
    </span>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip'

const { name } = defineProps<{ name: string; email: string; you?: boolean }>()

const initial = computed(() => [...name.trim()][0]?.toUpperCase() ?? '?')
</script>
