<template>
  <InputGroup
    :class="
      cn(
        SEARCH_BAR_HEIGHT,
        boxed
          ? // The box around it draws the edge and the focus state, so the
            // input's own focus ring is off; it would show as a second
            // outline while the box shrinks back from composer mode.
            'rounded-none bg-transparent has-[[data-slot=input-group-control]:focus-visible]:ring-0'
          : 'rounded-full border border-border shadow-md'
      )
    "
    @click.self="focus"
  >
    <InputGroupAddon class="pl-3.75">
      <i class="icon-[lucide--search]" aria-hidden="true" />
    </InputGroupAddon>
    <InputGroupInput
      ref="inputRef"
      v-model="query"
      :class="
        // In the box, the input is one line tall, like the composer's line
        // box, so both render their first line at the same pixel row.
        cn('text-sm', boxed && 'h-lh py-0')
      "
      :placeholder="
        boxed
          ? t('blankCanvasAgent.placeholderVersionB')
          : t('blankCanvasAgent.placeholder')
      "
      :aria-label="t('blankCanvasAgent.inputLabel')"
      autocomplete="off"
      data-testid="blank-canvas-agent-input"
      @keydown.enter.prevent="emit('enter')"
      @keydown.down.prevent="emit('move', 1)"
      @keydown.up.prevent="emit('move', -1)"
      @keydown.escape="clearOnEscape"
    />
    <InputGroupAddon
      v-if="!query && shortcutHint"
      align="inline-end"
      class="pr-4"
      data-testid="blank-canvas-agent-shortcut-hint"
    >
      <Badge variant="outline" class="text-muted-foreground">
        {{ shortcutHint }}
      </Badge>
    </InputGroupAddon>
    <InputGroupAddon
      v-if="query"
      align="inline-end"
      class="has-[>button]:pr-1.75"
    >
      <InputGroupButton
        size="icon-sm"
        class="rounded-full"
        :aria-label="t('blankCanvasAgent.clearSearch')"
        data-testid="blank-canvas-agent-clear"
        @click="clear"
      >
        <i class="icon-[lucide--x]" />
      </InputGroupButton>
    </InputGroupAddon>
  </InputGroup>
</template>

<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import Badge from '@comfyorg/design-system/badge/Badge'
import InputGroup from '@comfyorg/design-system/input-group/InputGroup'
import InputGroupAddon from '@comfyorg/design-system/input-group/InputGroupAddon'
import InputGroupButton from '@comfyorg/design-system/input-group/InputGroupButton'
import InputGroupInput from '@comfyorg/design-system/input-group/InputGroupInput'
import { cn } from '@comfyorg/tailwind-utils'

import { SEARCH_BAR_HEIGHT } from './searchBarMetrics'

/** The start screen's search bar. The shortcut hint shows while it is empty. */
const { shortcutHint, boxed = false } = defineProps<{
  shortcutHint?: string
  /** Version B: the bar sits in the composer-style box, which draws its edge. */
  boxed?: boolean
}>()
const query = defineModel<string>({ required: true })
const emit = defineEmits<{ enter: []; move: [step: 1 | -1] }>()

const { t } = useI18n()
const inputRef = useTemplateRef<{ $el?: HTMLElement }>('inputRef')

function focus(): void {
  inputRef.value?.$el?.focus()
}

/** Esc clears a query; with none, it is left for the start screen. */
function clearOnEscape(event: KeyboardEvent): void {
  if (!query.value) return
  event.preventDefault()
  query.value = ''
}

function clear(): void {
  query.value = ''
  focus()
}

defineExpose({ focus })
</script>
