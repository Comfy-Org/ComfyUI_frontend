<template>
  <!-- One box for search and the agent composer, styled like the agent
       panel's composer, so switching reads as the same box growing. -->
  <div
    class="rounded-lg border border-border bg-background transition-colors focus-within:border-muted-foreground"
    data-testid="new-tab-start-search-box"
  >
    <StartScreenGrow class="overflow-hidden">
      <StartScreenComposer
        v-if="composing"
        ref="composerRef"
        v-model="text"
        @send="emit('send', $event)"
        @exit="emit('exitComposer')"
      />
      <StartScreenSearchField
        v-else
        ref="searchRef"
        v-model="text"
        :shortcut-hint
        @enter="emit('enter')"
        @move="emit('move', $event)"
      />
    </StartScreenGrow>
  </div>
</template>

<script setup lang="ts">
import { useTemplateRef } from 'vue'

import StartScreenComposer from './StartScreenComposer.vue'
import StartScreenGrow from './StartScreenGrow.vue'
import StartScreenSearchField from './StartScreenSearchField.vue'

const { composing = false, shortcutHint } = defineProps<{
  composing?: boolean
  shortcutHint?: string
}>()
const text = defineModel<string>({ required: true })
const emit = defineEmits<{
  enter: []
  move: [step: 1 | -1]
  send: [text: string]
  exitComposer: []
}>()

const searchRef = useTemplateRef<{ focus: () => void }>('searchRef')
const composerRef = useTemplateRef<{ focus: () => void }>('composerRef')

function focus(): void {
  if (composing) composerRef.value?.focus()
  else searchRef.value?.focus()
}

defineExpose({ focus })
</script>
