import { defineStore } from 'pinia'
import { computed, reactive, ref } from 'vue'

import type { AssistantId, NodeButtonTarget } from '@/prototypes/des1417/bridge'
import type { EditingAgent } from '@/stores/agentHighlightStore'

const COLOR = { cursor: 'var(--foreground)', label: 'var(--background)' }

function createAssistant(id: AssistantId, name: string, icon: string) {
  const agent: EditingAgent = { name, icon, color: COLOR }
  return reactive({
    id,
    agent,
    isConnected: false,
    workflow: null as string | null,
    lastNodeId: null as number | null,
    isWorking: false,
    isEditingOff: false,
    isWaitingForAnswer: false,
  })
}

export type OutsideAssistant = ReturnType<typeof createAssistant>

/** The outside assistants that can connect to this ComfyUI. */
export const useOutsideAssistantStore = defineStore(
  'des1417OutsideAssistant',
  () => {
    const all = {
      claude: createAssistant('claude', 'Claude Code', 'icon-[comfy--claude]'),
      codex: createAssistant('codex', 'Codex', 'icon-[comfy--openai]'),
    }
    const showsWaitingDot = ref(false)
    const showsNodeButton = ref(false)
    const nodeButtonTarget = ref<NodeButtonTarget>('comfy')
    const copiedText = ref<string | null>(null)
    const settingsAssistant = ref<AssistantId>('claude')

    const connected = computed(() =>
      Object.values(all).filter(({ isConnected }) => isConnected),
    )

    return {
      all,
      connected,
      showsWaitingDot,
      showsNodeButton,
      nodeButtonTarget,
      copiedText,
      settingsAssistant,
    }
  },
)
