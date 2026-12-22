<template>
  <!-- Its hit area covers the row; the stop button stays on top. -->
  <Button
    v-if="canvas"
    variant="inherit"
    size="unset"
    :class="
      cn(
        'static max-w-full min-w-0 self-start text-sm/5 font-normal text-foreground after:absolute after:inset-0 after:rounded-lg after:ring-ring after:ring-inset focus-visible:ring-0 focus-visible:after:ring-1',
        isOnCanvas && 'cursor-default',
      )
    "
    :tooltip="isOnCanvas ? '' : t('queueStatus.showOnCanvasTooltip')"
    tooltip-side="left"
    :aria-label="t('queueStatus.showOnCanvas', { title })"
    :aria-pressed="isOnCanvas"
    data-testid="queue-status-row-canvas"
    @click="emit('showOnCanvas')"
  >
    <span class="truncate">{{ title }}</span>
  </Button>
  <span v-else class="truncate text-sm/5 text-foreground" :title>
    {{ title }}
  </span>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { RunRow } from './queueStatusTypes'

const { title, canvas } = defineProps<{
  title: string
  canvas?: RunRow['canvas']
}>()
const emit = defineEmits<{ showOnCanvas: [] }>()

const { t } = useI18n()
const isOnCanvas = computed(() => canvas === 'shown')
</script>
