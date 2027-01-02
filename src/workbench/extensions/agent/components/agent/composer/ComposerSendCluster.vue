<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useI18n } from 'vue-i18n'

import ComposerModelRunControl from './ComposerModelRunControl.vue'

const {
  editing,
  showStop,
  hideSend,
  stopDisabled,
  tooltip,
  blockedReason,
  ariaDisabled,
  cancelEditDisabled,
  disabled,
  showVoice,
  voiceDisabled,
} = defineProps<{
  editing: boolean
  showStop: boolean
  hideSend: boolean
  stopDisabled: boolean
  tooltip: string
  blockedReason?: string
  ariaDisabled?: boolean
  cancelEditDisabled?: boolean
  disabled: boolean
  showVoice?: boolean
  voiceDisabled?: boolean
}>()

const emit = defineEmits<{
  cancelEdit: []
  primary: [event: MouseEvent]
  stop: []
  startVoice: []
}>()

const { t } = useI18n()
</script>

<template>
  <div class="flex min-w-0 items-center gap-1">
    <ComposerModelRunControl />
    <Button
      v-show="editing"
      type="button"
      variant="muted-textonly"
      size="sm"
      :aria-label="t('agent.queue.cancelEdit')"
      :disabled="cancelEditDisabled"
      @click="emit('cancelEdit')"
    >
      {{ t('agent.queue.cancelEdit') }}
    </Button>
    <Button
      v-if="showVoice"
      :tooltip="t('agent.voice.start')"
      type="button"
      variant="muted-textonly"
      size="icon"
      :aria-label="t('agent.voice.start')"
      :disabled="voiceDisabled"
      @click="emit('startVoice')"
    >
      <i-lucide:mic class="size-4" />
    </Button>
    <Button
      v-if="!hideSend"
      :tooltip
      type="button"
      variant="inverted"
      size="icon"
      :aria-label="t('agent.send')"
      :aria-disabled="ariaDisabled"
      :aria-description="blockedReason"
      :disabled
      class="aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-foreground"
      @click="emit('primary', $event)"
    >
      <i-lucide:arrow-up class="size-4" />
    </Button>
    <Button
      v-if="showStop"
      :tooltip="t('agent.stop')"
      type="button"
      variant="secondary"
      size="icon"
      :aria-label="t('agent.stop')"
      :disabled="stopDisabled"
      @click="emit('stop')"
    >
      <i-lucide:square class="size-4" />
      <template #tooltip>
        {{ t('agent.stop') }}
        <span class="ml-1 opacity-50">{{ t('agent.stopShortcut') }}</span>
      </template>
    </Button>
  </div>
</template>
