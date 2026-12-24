<template>
  <Menu v-model:open="open" align="end" class="max-w-72">
    <template #trigger>
      <Button
        variant="outline"
        size="icon"
        class="no-drag size-6 shrink-0 rounded-full p-0"
        :aria-label="assistant.agent.name"
        :tooltip="assistant.agent.name"
        data-testid="outside-assistant"
      >
        <i :class="cn(assistant.agent.icon, 'size-3.5')" />
        <span
          v-if="store.showsWaitingDot && assistant.isWaitingForAnswer"
          role="img"
          :aria-label="WAITING_LABEL"
          class="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-warning ring-2 ring-background"
        />
      </Button>
    </template>
    <MenuLabel class="flex flex-col">
      <span class="truncate text-sm font-medium text-foreground">
        {{ assistant.agent.name }}
      </span>
      <span class="truncate">{{ status }}</span>
    </MenuLabel>
    <MenuSeparator />
    <MenuItems :items @select="open = false" />
  </Menu>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import Menu from '@comfyorg/design-system/menu/Menu'
import MenuItems from '@comfyorg/design-system/menu/MenuItems'
import MenuLabel from '@comfyorg/design-system/menu/MenuLabel'
import MenuSeparator from '@comfyorg/design-system/menu/MenuSeparator'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, ref } from 'vue'

import { useSettingsDialog } from '@/platform/settings/composables/useSettingsDialog'

import { useOutsideAssistantStore } from './outsideAssistantStore'
import type { OutsideAssistant } from './outsideAssistantStore'
import { bridge } from './startBridge'

const WAITING_LABEL = 'Waiting for your OK'

const { assistant } = defineProps<{ assistant: OutsideAssistant }>()

const store = useOutsideAssistantStore()
const open = ref(false)

const status = computed(() => {
  if (assistant.isWorking) return `Working in ${assistant.workflow}`
  return assistant.isEditingOff ? 'Connected, can’t edit' : 'Connected'
})

function showWhereItWorks() {
  const { workflow, lastNodeId } = assistant
  if (!workflow) return
  if (lastNodeId === null) void bridge()?.openWorkflow(workflow)
  else void bridge()?.showNode(workflow, lastNodeId)
}

function openSettings() {
  store.settingsAssistant = assistant.id
  useSettingsDialog().show('ai-assistants')
}

const editing = computed<MenuItem>(() =>
  assistant.isWorking
    ? {
        key: 'stop-editing',
        label: 'Stop editing',
        icon: 'icon-[lucide--circle-stop]',
        command: () => bridge()?.setEditingAllowed(assistant.id, false),
      }
    : {
        key: 'allow-editing',
        label: 'Allow editing',
        icon: 'icon-[lucide--pencil]',
        checked: !assistant.isEditingOff,
        presentation: 'switch',
        command: () =>
          bridge()?.setEditingAllowed(assistant.id, assistant.isEditingOff),
      },
)

const items = computed<MenuItem[]>(() => [
  {
    key: 'go-to',
    label: `Go to ${assistant.workflow}`,
    icon: 'icon-[lucide--locate]',
    visible: assistant.workflow !== null,
    command: showWhereItWorks,
  },
  editing.value,
  { separator: true },
  {
    key: 'connection-settings',
    label: 'Connection settings',
    icon: 'icon-[lucide--settings]',
    command: openSettings,
  },
])
</script>
