import { watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import {
  options,
  panelChat,
  panelChatId,
  pendingPanelDraft,
  reply,
  scopeOf,
  startPanelChat
} from '@/workbench/extensions/agent/proto/des1270'
import {
  orchestrate,
  replyToActor
} from '@/workbench/extensions/agent/proto/des1270Orchestra'

import { toPlanNodes } from './canvasAgentActors'

const NODE_TOKEN = /@\[Node: [^\]]*\]\s*/g

/**
 * The side panel's half of "Send goes to: Current panel chat": it puts a
 * question the busy chat couldn't take into the panel composer, and sends the
 * panel composer into the canvas chat it shows. On the hybrid landing, a send
 * starts a new chat in `landingScope`.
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

  const workflowStore = useWorkflowStore()

  function sendToLead(question: string): boolean {
    const scope = scopeOf(workflowStore.activeWorkflow)
    const shown = panelChat.value?.scope === scope ? panelChat.value : undefined
    if (shown?.actor) replyToActor(shown.id, question)
    else {
      const graphNodes = useCanvasStore().getCanvas().graph?.nodes ?? []
      const lead =
        scope &&
        orchestrate(
          scope,
          question,
          toPlanNodes(graphNodes),
          shown?.subtaskIds ? shown.id : null
        )
      if (!lead) return false
      panelChatId.value = lead.id
    }
    composer.clearDraft()
    return true
  }

  function sendInPanelChat(
    text: string,
    landingScope?: string | null
  ): boolean {
    const nodes = composer.nodes
    const question = text.replace(NODE_TOKEN, '').trim()
    if (options.value.orchestration === 'actors') return sendToLead(question)
    if (landingScope) {
      panelChatId.value = startPanelChat(
        landingScope,
        nodes.map((node) => node.id),
        nodes.map((node) => node.title),
        question
      ).id
      composer.clearDraft()
      return true
    }
    const chat = panelChat.value
    if (options.value.sendTo !== 'panelChat' || !chat) return false
    reply(chat.id, question, {
      nodeTitles: nodes.map((node) => node.title)
    })
    composer.clearDraft()
    return true
  }

  return { sendInPanelChat }
}
