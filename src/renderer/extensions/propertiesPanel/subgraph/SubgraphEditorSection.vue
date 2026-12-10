<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'

const { show, label, actionLabel } = defineProps<{
  show: boolean
  label: string
  actionLabel: string
}>()

const emit = defineEmits<{ action: [] }>()
</script>

<template>
  <div v-if="show" class="flex flex-col border-b">
    <div
      class="sticky top-0 z-10 flex min-h-12 items-center justify-between px-4 backdrop-blur-xl"
    >
      <div class="line-clamp-1 text-sm font-semibold uppercase">
        {{ label }}
      </div>
      <Button variant="link" size="sm" @click.stop="emit('action')">
        {{ actionLabel }}
      </Button>
    </div>
    <slot />
  </div>
</template>
