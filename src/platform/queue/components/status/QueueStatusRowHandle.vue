<template>
  <TextTooltip
    :text="t('queueStatus.reorderRunHint', { key: ALT_KEY })"
    side="left"
  >
    <Button
      variant="muted-textonly"
      size="icon"
      class="shrink-0 cursor-grab touch-none hover:bg-background/80 hover:text-foreground data-dragging:cursor-grabbing data-dragging:text-foreground"
      :aria-label="t('queueStatus.reorderRun', { title: name })"
      :data-reorder-handle="id"
      :data-dragging="dragging || undefined"
      data-testid="queue-status-row-handle"
      @pointerdown="emit('grab', $event)"
      @keydown="emit('step', $event)"
    >
      <span
        v-if="variant === 'number'"
        :class="
          cn(
            'text-xs font-normal tabular-nums',
            !dragging &&
              'group-focus-within:hidden group-hover:hidden pointer-coarse:hidden',
          )
        "
        aria-hidden
      >
        {{ position }}
      </span>
      <i
        v-if="variant === 'grip' || !dragging"
        :class="
          cn(
            'icon-[lucide--grip-vertical] size-3.5',
            variant === 'number' &&
              'hidden group-focus-within:block group-hover:block pointer-coarse:block',
          )
        "
        aria-hidden
      />
    </Button>
  </TextTooltip>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip'
import { cn } from '@comfyorg/tailwind-utils'
import { useI18n } from 'vue-i18n'

const { id, name, variant, position, dragging } = defineProps<{
  id: string
  name: string
  variant: 'grip' | 'number'
  position?: number
  dragging: boolean
}>()

const emit = defineEmits<{
  grab: [event: PointerEvent]
  step: [event: KeyboardEvent]
}>()

const ALT_KEY = /Mac|iPhone|iPad/.test(navigator.userAgent) ? 'Option' : 'Alt'

const { t } = useI18n()
</script>
