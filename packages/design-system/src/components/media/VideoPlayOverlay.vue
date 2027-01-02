<template>
  <template v-if="visible">
    <div
      data-slot="video-play-overlay"
      :class="cn('pointer-events-none absolute inset-0', overlayClass)"
    />
    <div
      data-slot="video-play-overlay-icon"
      class="pointer-events-none absolute inset-0 flex items-center justify-center"
    >
      <i
        aria-hidden="true"
        :class="cn('icon-[lucide--play] text-white', iconSizeClass)"
      />
    </div>
  </template>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'

const {
  visible = true,
  size = 'md',
  overlayClass = 'bg-black/15',
} = defineProps<{
  visible?: boolean
  size?: 'sm' | 'md'
  overlayClass?: string
}>()

const iconSizeClass = computed(() => (size === 'sm' ? 'size-3' : 'size-6'))
</script>
