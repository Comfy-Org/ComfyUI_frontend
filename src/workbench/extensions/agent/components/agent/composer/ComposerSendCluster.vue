<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import ComposerModelRunControl from './ComposerModelRunControl.vue'

const {
  editing,
  showStop,
  showSeparateStop = false,
  tooltip,
  label,
  shortcut,
  blockedReason,
  ariaDisabled,
  cancelEditDisabled,
  disabled
} = defineProps<{
  editing: boolean
  showStop: boolean
  showSeparateStop?: boolean
  tooltip: string
  label: string
  shortcut?: string
  blockedReason?: string
  ariaDisabled?: boolean
  cancelEditDisabled?: boolean
  disabled: boolean
}>()

const emit = defineEmits<{
  cancelEdit: []
  primary: []
  stop: []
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
      v-if="showSeparateStop"
      :tooltip="t('agent.stop')"
      type="button"
      variant="secondary"
      size="icon"
      :aria-label="t('agent.stop')"
      @click="emit('stop')"
    >
      <i-lucide:square class="size-4" />
      <template #tooltip>
        {{ t('agent.stop') }}
        <span class="ml-1 opacity-50">{{ t('agent.stopShortcut') }}</span>
      </template>
    </Button>
    <Button
      :tooltip
      type="button"
      :variant="showStop ? 'secondary' : 'inverted'"
      size="icon"
      :aria-label="label"
      :aria-disabled="ariaDisabled"
      :aria-description="blockedReason"
      :disabled
      class="aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-foreground"
      @click="emit('primary')"
    >
      <i-lucide:square v-if="showStop" class="size-4" />
      <i-lucide:arrow-up v-else class="size-4" />
      <template #tooltip>
        {{ tooltip }}
        <span v-if="shortcut" class="ml-1 opacity-50">{{ shortcut }}</span>
      </template>
    </Button>
  </div>
</template>
