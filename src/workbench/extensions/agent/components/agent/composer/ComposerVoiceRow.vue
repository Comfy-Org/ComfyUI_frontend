<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useNow } from '@vueuse/core'
import { computed, nextTick, onMounted, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { BusyVoiceInputState } from '@/workbench/extensions/agent/utils/voiceInputState'

const { state } = defineProps<{ state: BusyVoiceInputState }>()
const emit = defineEmits<{ cancel: []; finish: [] }>()

const { t } = useI18n()
const now = useNow({ interval: 250 })
const row = useTemplateRef<HTMLDivElement>('row')

const elapsed = computed(() => {
  if (state.phase !== 'recording') return undefined
  const seconds = Math.max(
    0,
    Math.floor((now.value.getTime() - state.startedAt) / 1000),
  )
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
})

/** The button that had focus is gone in the next phase, so keep focus in the row. */
function focusMainButton(): void {
  row.value
    ?.querySelector<HTMLButtonElement>(
      state.phase === 'recording' ? '[data-voice-finish]' : 'button',
    )
    ?.focus()
}

onMounted(focusMainButton)
watch(
  () => state.phase,
  async () => {
    const hadFocus = row.value?.contains(document.activeElement)
    await nextTick()
    if (hadFocus) focusMainButton()
  },
)
</script>

<template>
  <div
    ref="row"
    data-testid="composer-voice-row"
    class="flex shrink-0 items-center gap-2 px-3 py-2"
  >
    <Button
      type="button"
      variant="secondary"
      size="icon"
      :tooltip="t('agent.voice.cancel')"
      :aria-label="t('agent.voice.cancel')"
      @click="emit('cancel')"
    >
      <i-lucide:x class="size-4" />
    </Button>
    <div
      class="flex min-w-0 flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
    >
      <template v-if="state.phase === 'recording'">
        <span
          aria-hidden="true"
          class="size-2 shrink-0 rounded-full bg-destructive motion-safe:animate-pulse"
        />
        <span>{{ t('agent.voice.recording') }}</span>
        <span role="timer" class="text-foreground tabular-nums">{{
          elapsed
        }}</span>
      </template>
      <template v-else>
        <i
          aria-hidden="true"
          class="icon-[lucide--loader-circle] motion-safe:animate-spin"
        />
        <span class="truncate">{{ t(`agent.voice.${state.phase}`) }}</span>
      </template>
    </div>
    <Button
      v-if="state.phase === 'recording'"
      type="button"
      variant="inverted"
      size="icon"
      data-voice-finish
      :tooltip="t('agent.voice.finish')"
      :aria-label="t('agent.voice.finish')"
      @click="emit('finish')"
    >
      <i-lucide:check class="size-4" />
    </Button>
    <span v-else aria-hidden="true" class="size-8 shrink-0" />
  </div>
</template>
