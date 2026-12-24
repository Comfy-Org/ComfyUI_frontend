<template>
  <Menu v-model:open="open" :items align="end">
    <template #trigger>
      <Button
        variant="outline"
        size="icon"
        class="no-drag size-6 shrink-0 rounded-full p-0"
        :aria-label="ASSISTANT.name"
        :tooltip="ASSISTANT.name"
        data-testid="outside-assistant"
      >
        <i :class="cn(ASSISTANT.icon, 'size-3.5')" />
        <span
          v-if="store.hasWaitingDot"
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

import { ASSISTANT, useOutsideAssistantStore } from './outsideAssistantStore'
import { bridge } from './startBridge'

const WAITING_LABEL = 'Waiting for your OK'

const store = useOutsideAssistantStore()
const open = ref(false)

const place = computed(() => {
  if (store.isWorking) return `Working in ${store.workflow}`
  return store.lastNodeId === null
    ? 'Connected'
    : `Last worked in ${store.workflow}`
})

function showWhereItWorks() {
  const { workflow, lastNodeId } = store
  if (!workflow) return
  if (lastNodeId === null) void bridge()?.openWorkflow(workflow)
  else void bridge()?.showNode(workflow, lastNodeId)
}

const editingSwitch = computed<MenuItem>(() => {
  if (store.isEditingOff)
    return {
      label: `Let ${ASSISTANT.name} edit`,
      icon: 'icon-[lucide--pencil]',
      command: () => bridge()?.setEditingAllowed(true),
    }
  return {
    label: store.isWorking
      ? `Stop ${ASSISTANT.name} editing`
      : `Don’t let ${ASSISTANT.name} edit`,
    icon: store.isWorking ? 'icon-[lucide--circle-stop]' : 'icon-[lucide--ban]',
    command: () => bridge()?.setEditingAllowed(false),
  }
})

const items = computed<MenuItem[]>(() => [
  {
    label: place.value,
    icon: 'icon-[lucide--locate]',
    disabled: !store.isWorking && store.lastNodeId === null,
    command: showWhereItWorks,
  },
  { separator: true },
  editingSwitch.value,
])
</script>
