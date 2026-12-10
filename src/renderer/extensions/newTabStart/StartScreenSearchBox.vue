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
      <StartScreenSearchField
        v-else
        ref="searchRef"
        v-model="query"
        :shortcut-hint
        :expanded
        :active-descendant
        @update:model-value="emit('searchInput', $event)"
        @enter="emit('enter')"
        @move="emit('move', $event)"
      />
    </StartScreenGrow>
  </div>
</template>

<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'

import { cn } from '@comfyorg/tailwind-utils'

import { COMPOSER_FRAME_CLASS } from '@/workbench/extensions/agent/components/agent/composer/composerFrame'
import type { AgentPromptDraft } from '@/workbench/extensions/agent/types/agentPromptDraft'

import StartScreenComposer from './StartScreenComposer.vue'
import StartScreenGrow from './StartScreenGrow.vue'
import StartScreenSearchField from './StartScreenSearchField.vue'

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

const searchRef = useTemplateRef<{ focus: () => void }>('searchRef')
const composerRef = useTemplateRef<{
  focus: () => void
  hasContent: boolean
}>('composerRef')
const composerHasContent = computed(
  () => composing && (composerRef.value?.hasContent ?? false)
)

function focus(): void {
  if (composing) composerRef.value?.focus()
  else searchRef.value?.focus()
}

defineExpose({ focus })
</script>
