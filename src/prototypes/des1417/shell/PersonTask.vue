<template>
  <div
    role="status"
    class="flex shrink-0 items-center gap-2 px-3 py-1 text-sm text-foreground"
  >
    <i
      class="icon-[lucide--mouse-pointer-click] text-muted-foreground"
      aria-hidden="true"
    />
    <span class="min-w-0 flex-1">{{ hint }}</span>
    <Button
      variant="outline"
      size="md"
      class="shrink-0 px-3"
      @click="emit('act')"
    >
      {{ copy.doItForMe }}
    </Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'

import { copy } from './copy'

const { hint } = defineProps<{ hint: string }>()
const emit = defineEmits<{ act: [] }>()
</script>
