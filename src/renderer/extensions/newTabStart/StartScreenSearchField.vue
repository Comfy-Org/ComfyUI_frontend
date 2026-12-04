<template>
  <InputGroup
    class="h-12 rounded-none bg-transparent has-[[data-slot=input-group-control]:focus-visible]:ring-0"
    @keydown="clearOnEscape"
  >
    <InputGroupInput
      ref="inputRef"
      v-model="query"
      :class="cn('text-sm', SEARCH_TEXT_INSET)"
      :placeholder="t('newTabStart.searchPlaceholder')"
      :aria-label="t('newTabStart.searchLabel')"
      autocomplete="off"
      data-testid="new-tab-start-search"
      role="combobox"
      aria-autocomplete="list"
      :aria-expanded="expanded"
      :aria-controls="RESULTS_LISTBOX_ID"
      :aria-activedescendant="expanded ? activeDescendant : undefined"
      @keydown="onKeydown"
    />
    <InputGroupAddon
      v-if="!query && shortcutHint"
      align="inline-end"
      class="pr-4"
      data-testid="new-tab-start-shortcut"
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
        :aria-label="t('newTabStart.clearSearch')"
        @click="clear"
      >
        <i class="icon-[lucide--x]" aria-hidden="true" />
      </InputGroupButton>
    </InputGroupAddon>
  </InputGroup>
</template>

<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import Badge from '@comfyorg/design-system/badge/Badge'
import InputGroup from '@comfyorg/design-system/input-group/InputGroup'
import InputGroupAddon from '@comfyorg/design-system/input-group/InputGroupAddon'
import InputGroupButton from '@comfyorg/design-system/input-group/InputGroupButton'
import InputGroupInput from '@comfyorg/design-system/input-group/InputGroupInput'

import { isPlainEscape } from './startScreenEscape'
import { RESULTS_LISTBOX_ID } from './startScreenIds'
import { SEARCH_TEXT_INSET } from './startScreenStyles'

const {
  shortcutHint,
  expanded = false,
  activeDescendant
} = defineProps<{
  shortcutHint?: string
  expanded?: boolean
  activeDescendant?: string
}>()
const query = defineModel<string>({ required: true })
const emit = defineEmits<{ enter: []; move: [step: 1 | -1] }>()

const { t } = useI18n()
const inputRef = useTemplateRef<{ $el?: HTMLElement }>('inputRef')

function focus(): void {
  inputRef.value?.$el?.focus()
}

const KEY_ACTIONS: Record<string, () => void> = {
  Enter: () => emit('enter'),
  ArrowDown: () => emit('move', 1),
  ArrowUp: () => emit('move', -1)
}

function isComposing(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229
}

function onKeydown(event: KeyboardEvent): void {
  const action = KEY_ACTIONS[event.key]
  if (!action || isComposing(event)) return
  event.preventDefault()
  action()
}

function clearOnEscape(event: KeyboardEvent): void {
  if (!query.value || !isPlainEscape(event)) return
  event.preventDefault()
  clear()
}

function clear(): void {
  query.value = ''
  focus()
}

defineExpose({ focus })
</script>
