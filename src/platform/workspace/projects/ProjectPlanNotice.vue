<template>
  <div
    role="status"
    class="flex items-start gap-3 rounded-lg border border-solid border-border p-3 text-sm"
  >
    <i
      :class="cn(icon, 'mt-0.5 size-4 shrink-0 text-muted-foreground')"
      aria-hidden="true"
    />
    <div class="flex min-w-0 flex-1 flex-col gap-1">
      <p class="m-0 text-foreground">{{ title }}</p>
      <p class="m-0 text-muted-foreground">{{ message }}</p>
    </div>
    <Button variant="secondary" size="md" @click="emit('action')">
      {{ actionLabel }}
    </Button>
  </div>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'

import Button from '@comfyorg/design-system/button/Button'

defineProps<{
  icon: string
  title: string
  message: string
  actionLabel: string
}>()

const emit = defineEmits<{ action: [] }>()
</script>
