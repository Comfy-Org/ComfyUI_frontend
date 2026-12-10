<template>
  <div
    :class="cn('relative', COMPOSER_FRAME_CLASS)"
    data-testid="new-tab-start-search-box"
  >
    <i
      v-if="!composerHasContent"
      data-testid="new-tab-start-search-box-icon"
      :class="
        cn(
          'pointer-events-none absolute top-4 left-3.75 z-1 text-muted-foreground',
          composing ? 'icon-[lucide--astroid]' : 'icon-[lucide--search]'
        )
      "
      aria-hidden="true"
    />
    <StartScreenGrow>
      <StartScreenComposer
        v-if="composing"
        ref="composerRef"
        :upload-scope
        :draft-key
        @send="emit('send', $event)"
        @manage-skills="emit('manageSkills')"
        @exit="emit('exitComposer')"
      />
      <InputGroup
        v-else
        class="h-12 rounded-none bg-transparent has-[[data-slot=input-group-control]:focus-visible]:ring-0"
        @keydown="clearOnEscape"
      >
        <InputGroupInput
          ref="inputRef"
          :model-value="query"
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
          @update:model-value="updateQuery"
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
    </StartScreenGrow>
  </div>
</template>

<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import Badge from '@comfyorg/design-system/badge/Badge'
import InputGroup from '@comfyorg/design-system/input-group/InputGroup'
import InputGroupAddon from '@comfyorg/design-system/input-group/InputGroupAddon'
import InputGroupButton from '@comfyorg/design-system/input-group/InputGroupButton'
import InputGroupInput from '@comfyorg/design-system/input-group/InputGroupInput'
import { cn } from '@comfyorg/tailwind-utils'

import { COMPOSER_FRAME_CLASS } from '@/workbench/extensions/agent/components/agent/composer/composerFrame'
import type { AgentPromptDraft } from '@/workbench/extensions/agent/types/agentPromptDraft'

import StartScreenComposer from './StartScreenComposer.vue'
import StartScreenGrow from './StartScreenGrow.vue'
import { isPlainEscape } from './startScreenEscape'
import { RESULTS_LISTBOX_ID } from './startScreenIds'
import { SEARCH_TEXT_INSET } from './startScreenStyles'

const {
  composing = false,
  shortcutHint,
  expanded = false,
  activeDescendant,
  uploadScope,
  draftKey
} = defineProps<{
  composing?: boolean
  shortcutHint?: string
  expanded?: boolean
  activeDescendant?: string
  uploadScope: string
  draftKey: string
}>()
const query = defineModel<string>({ required: true })
const emit = defineEmits<{
  enter: []
  move: [step: 1 | -1]
  send: [draft: AgentPromptDraft]
  exitComposer: []
  manageSkills: []
  searchInput: [text: string]
}>()

const { t } = useI18n()
const inputRef = useTemplateRef<{ $el?: HTMLElement }>('inputRef')
const composerRef = useTemplateRef<{
  focus: () => void
  hasContent: boolean
}>('composerRef')
const composerHasContent = computed(
  () => composing && (composerRef.value?.hasContent ?? false)
)

const KEY_ACTIONS: Record<string, () => void> = {
  Enter: () => emit('enter'),
  ArrowDown: () => emit('move', 1),
  ArrowUp: () => emit('move', -1)
}

function updateQuery(value: string | number): void {
  const text = String(value)
  query.value = text
  emit('searchInput', text)
}

function onKeydown(event: KeyboardEvent): void {
  const action = KEY_ACTIONS[event.key]
  if (!action || event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  action()
}

function clearOnEscape(event: KeyboardEvent): void {
  if (!query.value || !isPlainEscape(event)) return
  event.preventDefault()
  clear()
}

function clear(): void {
  updateQuery('')
  focus()
}

function focus(): void {
  if (composing) composerRef.value?.focus()
  else inputRef.value?.$el?.focus()
}

defineExpose({ focus })
</script>
