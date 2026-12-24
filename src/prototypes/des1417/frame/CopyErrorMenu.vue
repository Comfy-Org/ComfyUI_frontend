<template>
  <ContextMenu v-if="canCopyForAssistant" :model="items">
    <slot />
  </ContextMenu>
  <slot v-else />
</template>

<script setup lang="ts">
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import ContextMenu from '@comfyorg/design-system/menu/ContextMenu'
import { computed } from 'vue'

import type { AgentErrorProblem } from '@/platform/workflowErrors/agentErrorContext'

import {
  COPY_ICON,
  COPY_LABEL,
  canCopyForAssistant,
  copyErrors,
} from './copyForAssistant'

const { problem } = defineProps<{ problem: () => AgentErrorProblem[] }>()
const emit = defineEmits<{ locate: [] }>()

const items = computed<MenuItem[]>(() => [
  {
    label: COPY_LABEL,
    icon: COPY_ICON,
    command: () => copyErrors(problem()),
  },
  {
    label: 'Go to node',
    icon: 'icon-[lucide--locate]',
    command: () => emit('locate'),
  },
])
</script>
