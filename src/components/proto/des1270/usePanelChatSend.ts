import { watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import {
  options,
  panelChat,
  pendingPanelDraft,
  reply
} from '@/workbench/extensions/agent/proto/des1270'

const NODE_TOKEN = /@\[Node: [^\]]*\]\s*/g

/**
 * The side panel's half of "Send goes to: Current panel chat": it puts a
 * question the busy chat couldn't take into the panel composer, and sends the
 * panel composer into the canvas chat it shows.
 */
export function usePanelChatSend() {
  const { t } = useI18n()
  const toast = useToast()
  const composer = useAgentComposerStore()

  watch(
    pendingPanelDraft,
    (draft) => {
      if (!draft) return
      pendingPanelDraft.value = null
      if (composer.hasDraft) {
        toast.warning(t('agent.canvas.busy'), { duration: 5000 })
        return
      }
      composer.setNodes(
        draft.nodeIds.map((id, i) => ({ id, title: draft.nodeTitles[i] }))
      )
      const staged = composer.prompt
      const gap = !staged.text || staged.text.endsWith(' ') ? '' : ' '
      composer.restorePrompt(
        {
          text: `${staged.text}${gap}${draft.text}`,
          references: staged.references
        },
        []
      )
    },
    { immediate: true }
  )

  function sendInPanelChat(text: string): boolean {
    const chat = panelChat.value
    if (options.value.sendTo !== 'panelChat' || !chat) return false
    const nodeTitles = composer.nodes.map((node) => node.title)
    reply(chat.id, text.replace(NODE_TOKEN, '').trim(), nodeTitles)
    composer.clearDraft()
    return true
  }

  return { sendInPanelChat }
}
