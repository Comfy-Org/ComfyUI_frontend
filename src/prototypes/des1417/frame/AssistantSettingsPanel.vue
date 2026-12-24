<template>
  <div class="flex flex-col gap-4">
    <h2 class="m-0 text-2xl font-bold">{{ TITLE }}</h2>
    <div class="flex items-center gap-3 rounded-lg bg-secondary p-4">
      <i :class="cn(assistant.agent.icon, 'size-5')" aria-hidden="true" />
      <span class="text-sm font-medium">{{ assistant.agent.name }}</span>
      <span class="ml-auto text-sm text-muted-foreground">
        {{ status }}
      </span>
    </div>
    <p class="m-0 text-sm text-muted-foreground">{{ NOTE }}</p>
  </div>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'

import { useOutsideAssistantStore } from './outsideAssistantStore'

const TITLE = 'AI assistants (MCP)'
const NOTE =
  'This is a stand-in for the prototype. The real page is designed in DES-1416.'

const store = useOutsideAssistantStore()
const assistant = computed(() => store.all[store.settingsAssistant])
const status = computed(() =>
  assistant.value.isConnected ? 'Connected' : 'Not connected',
)
</script>
