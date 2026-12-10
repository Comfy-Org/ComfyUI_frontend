<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'
import type { ClassValue } from '@comfyorg/tailwind-utils'

const {
  nodeTitle,
  widgetName,
  isDraggable = false,
  isPhysical = false,
  isShown = false,
  toggleDisabled = false,
  action,
  class: className
} = defineProps<{
  nodeTitle: string
  widgetName: string
  isDraggable?: boolean
  isPhysical?: boolean
  isShown?: boolean
  toggleDisabled?: boolean
  action?: 'hide' | 'show' | 'expose' | 'remove'
  class?: ClassValue
}>()
defineEmits<{ toggleVisibility: [] }>()

const { t } = useI18n()

const icon = computed(() =>
  isPhysical
    ? 'icon-[lucide--link]'
    : isShown
      ? 'icon-[lucide--eye]'
      : 'icon-[lucide--eye-off]'
)

const toggleLabels = {
  hide: 'rightSidePanel.hideInput',
  show: 'rightSidePanel.showInput',
  expose: 'rightSidePanel.exposeInput',
  remove: 'rightSidePanel.removeInput'
} as const

const toggleLabel = computed(() =>
  t(toggleLabels[action ?? (isShown ? 'hide' : 'show')])
)
</script>

<template>
  <div
    :class="
      cn(
        'flex items-center gap-1 rounded-sm px-2 py-1 break-all',
        'bg-node',
        isDraggable && 'ring-accent hover:ring-1',
        className
      )
    "
    data-testid="subgraph-widget-item"
  >
    <div class="pointer-events-none flex-1">
      <div
        class="line-clamp-1 text-xs text-muted-foreground"
        data-testid="subgraph-widget-node-name"
      >
        {{ nodeTitle }}
      </div>
      <div class="line-clamp-1 text-sm/8" data-testid="subgraph-widget-label">
        {{ widgetName }}
      </div>
    </div>
    <Button
      variant="muted-textonly"
      size="sm"
      data-testid="subgraph-widget-toggle"
      :aria-label="toggleLabel"
      :disabled="toggleDisabled"
      @click.stop="$emit('toggleVisibility')"
    >
      <i :class="icon" :data-testid="isPhysical ? 'icon-link' : 'icon-eye'" />
    </Button>
    <i
      v-if="isDraggable"
      aria-hidden="true"
      data-testid="subgraph-widget-drag-handle"
      class="pointer-events-none icon-[lucide--grip-vertical]"
    />
  </div>
</template>
