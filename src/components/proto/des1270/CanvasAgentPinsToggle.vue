<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useSettingStore } from '@/platform/settings/settingStore'

const { t } = useI18n()
const settingStore = useSettingStore()
const commandStore = useCommandStore()
const hidden = computed(() => settingStore.get('Comfy.Agent.CanvasPinsHidden'))
const label = computed(() =>
  hidden.value ? t('agent.canvas.showPins') : t('agent.canvas.hidePins')
)
</script>

<template>
  <Button
    :tooltip="label"
    tooltip-side="bottom"
    variant="muted-textonly"
    size="icon-sm"
    :aria-label="label"
    :aria-pressed="hidden"
    data-testid="history-toggle-agent-pins-button"
    :class="hidden && 'bg-muted'"
    class="size-6"
    @click="commandStore.execute('Comfy.Canvas.ToggleAgentPins')"
  >
    <i aria-hidden="true" class="icon-[lucide--message-square-off]" />
  </Button>
</template>
