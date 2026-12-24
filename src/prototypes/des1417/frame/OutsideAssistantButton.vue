<template>
  <Menu v-model:open="open" :items align="end">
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
  </Menu>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import Menu from '@comfyorg/design-system/menu/Menu'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, ref } from 'vue'

import { useOutsideAssistantStore } from './outsideAssistantStore'
import type { OutsideAssistant } from './outsideAssistantStore'
import { bridge } from './startBridge'

const WAITING_LABEL = 'Waiting for your OK'

const { assistant } = defineProps<{ assistant: OutsideAssistant }>()

const store = useOutsideAssistantStore()
const open = ref(false)

const place = computed(() => {
  if (assistant.isWorking) return `Working in ${assistant.workflow}`
  return assistant.workflow === null
    ? 'Connected'
    : `Last worked in ${assistant.workflow}`
})

function showWhereItWorks() {
  const { workflow, lastNodeId } = assistant
  if (!workflow) return
  if (lastNodeId === null) void bridge()?.openWorkflow(workflow)
  else void bridge()?.showNode(workflow, lastNodeId)
}

const editingSwitch = computed<MenuItem>(() => {
  const { name } = assistant.agent
  if (assistant.isEditingOff)
    return {
      label: `Let ${name} edit`,
      icon: 'icon-[lucide--pencil]',
      command: () => bridge()?.setEditingAllowed(assistant.id, true),
    }
  return {
    label: assistant.isWorking
      ? `Stop ${name} editing`
      : `Don’t let ${name} edit`,
    icon: assistant.isWorking
      ? 'icon-[lucide--circle-stop]'
      : 'icon-[lucide--ban]',
    command: () => bridge()?.setEditingAllowed(assistant.id, false),
  }
})

const items = computed<MenuItem[]>(() => [
  {
    label: place.value,
    icon: 'icon-[lucide--locate]',
    disabled: assistant.workflow === null,
    command: showWhereItWorks,
  },
  { separator: true },
  editingSwitch.value,
])
</script>
