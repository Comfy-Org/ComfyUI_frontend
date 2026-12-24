import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import type { EditingAgent } from '@/stores/agentHighlightStore'

export const ASSISTANT: EditingAgent = {
  name: 'Claude Code',
  icon: 'icon-[comfy--claude]',
  color: { cursor: 'var(--foreground)', label: 'var(--background)' },
}

type Permission = 'unasked' | 'asking' | 'allowed' | 'denied'

/** Prototype only: the one outside assistant connected to this ComfyUI. */
export const useOutsideAssistantStore = defineStore(
  'des1417OutsideAssistant',
  () => {
    const connected = ref(true)
    const workflow = ref<string | null>(null)
    const lastNodeId = ref<number | null>(null)
    const isWorking = ref(false)
    const permission = ref<Permission>('unasked')
    const isWaitingForAnswer = ref(false)
    const showsWaitingDot = ref(false)

    const hasWaitingDot = computed(
      () => showsWaitingDot.value && isWaitingForAnswer.value,
    )
    const canEdit = computed(() => permission.value === 'allowed')

    return {
      connected,
      workflow,
      lastNodeId,
      isWorking,
      permission,
      isWaitingForAnswer,
      showsWaitingDot,
      hasWaitingDot,
      canEdit,
    }
  },
)
