<template>
  <div
    role="status"
    class="relative flex w-full gap-3 rounded-lg border border-border/50 bg-secondary/50 p-3"
    data-testid="queue-status-note"
  >
    <i :class="cn('size-4 shrink-0', iconClass)" aria-hidden="true" />
    <div class="flex min-w-0 flex-1 flex-col gap-1">
      <p
        :class="
          cn(
            'm-0 text-sm/4 font-medium wrap-anywhere text-foreground',
            dismissLabel && 'pr-6',
          )
        "
      >
        {{ title }}
      </p>
      <p class="m-0 text-xs/4 text-muted-foreground">{{ body }}</p>
      <div v-if="$slots.actions" class="mt-2 flex flex-wrap items-center gap-2">
        <slot name="actions" />
      </div>
    </div>
    <Button
      v-if="dismissLabel"
      variant="muted-textonly"
      size="icon-sm"
      class="absolute top-2 right-2"
      :aria-label="dismissLabel"
      @click="emit('dismiss')"
    >
      <i class="icon-[lucide--x]" aria-hidden="true" />
    </Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'

const { title, body, iconClass, dismissLabel } = defineProps<{
  title: string
  body: string
  iconClass: string
  dismissLabel?: string
}>()

const emit = defineEmits<{ dismiss: [] }>()
</script>
