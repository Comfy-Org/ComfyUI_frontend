import { storeToRefs } from 'pinia'
import { onScopeDispose, ref, toRaw } from 'vue'

import type { AgentPanelOpenedMetadata } from '@comfyorg/telemetry/types'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useAgentConsent } from '@/workbench/extensions/agent/composables/agent/useAgentConsent'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

export function useOpenAgentPanel(source: AgentPanelOpenedMetadata['source']) {
  const panel = useAgentPanelStore()
  const { enabled } = storeToRefs(panel)
  const isOpening = ref(false)
  let isActive = true
  onScopeDispose(() => {
    isActive = false
  })

  async function open(
    prompt?: string,
    isStillWanted: () => boolean = () => true,
    mode: 'prefill' | 'send' = 'prefill'
  ): Promise<boolean> {
    const askingTab = toRaw(useWorkflowStore().activeWorkflow)
    const handOff = (text: string) => {
      if (mode === 'send') panel.pendingSendPrompt = { text, tab: askingTab }
      else panel.pendingCloudHandoff = text
    }
    const canOpen = () => isActive && enabled.value && isStillWanted()
    if (isOpening.value || !canOpen()) return false
    if (panel.isVisible) {
      panel.view = { screen: 'chat' }
      if (prompt) handOff(prompt)
      return true
    }
    isOpening.value = true
    panel.suppressRestoredOpen()
    let opened = false
    try {
      await useAgentConsent().withConsent(
        'button_click',
        () => {
          if (!canOpen()) return
          panel.view = { screen: 'chat' }
          panel.open(source)
          if (prompt) handOff(prompt)
          opened = true
        },
        { canShow: canOpen }
      )
      return opened
    } finally {
      isOpening.value = false
    }
  }

  return { enabled, isOpening, open }
}
