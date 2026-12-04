import { useRafFn } from '@vueuse/core'
import { computed, onUnmounted } from 'vue'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import type { ComposerTarget } from '@/workbench/extensions/agent/proto/des1270'
import {
  ask,
  askInPanel,
  composerFor,
  currentPanelChat,
  pendingPanelDraft,
  openCardId,
  openSurface,
  options,
  panelChatId,
  scopeOf
} from '@/workbench/extensions/agent/proto/des1270'
import { orchestrate } from '@/workbench/extensions/agent/proto/des1270Orchestra'

import { toPlanNodes } from './canvasAgentActors'
import { shiftIntoView } from './canvasAgentGeometry'

/** How a message was sent: `action` for an example prompt that builds or edits. */
export interface SendOptions {
  action?: boolean
}

/** Opens, sends and closes the canvas agent's mini composer. */
export function useCanvasAgentComposer() {
  const workflowStore = useWorkflowStore()
  const panel = useAgentPanelStore()

  function openFor(nodes: readonly LGraphNode[], fromWidth?: number): void {
    if (!nodes.length || options.value.reveal === 'off') return
    composerFor.value = {
      ids: nodes.map((node) => String(node.id)),
      titles: nodes.map((node) => node.title || node.type || 'Node'),
      fromWidth
    }
    openCardId.value = null
  }

  function close(): void {
    composerFor.value = null
  }

  function sendToPanel(
    target: ComposerTarget,
    scope: string,
    text: string
  ): void {
    composerFor.value = null
    panel.view = { screen: 'chat' }
    panel.open('topbar_button')
    const current = currentPanelChat(scope)
    if (current?.status === 'working') {
      panelChatId.value = current.id
      pendingPanelDraft.value = {
        text,
        nodeIds: target.ids,
        nodeTitles: target.titles
      }
      return
    }
    panelChatId.value = askInPanel(scope, target.ids, target.titles, text).id
  }

  function send(text: string, sent: SendOptions = {}): void {
    const target = composerFor.value
    const scope = scopeOf(workflowStore.activeWorkflow)
    if (!target || !scope) return
    if (options.value.orchestration === 'actors') {
      composerFor.value = null
      const nodes = useCanvasStore().getCanvas().graph?.nodes ?? []
      orchestrate(scope, text, toPlanNodes(nodes))
      return
    }
    if (options.value.sendTo === 'panelChat')
      return sendToPanel(target, scope, text)
    const chat = ask(scope, target.ids, target.titles, text)
    composerFor.value = null
    if (options.value.threadSurface === 'pills')
      return openSurface(chat.id, 'pill')
    const toPanel = sent.action && options.value.actionPrompts === 'panel'
    if (!toPanel && !panel.isVisible) return
    panel.view = { screen: 'chat' }
    panelChatId.value = chat.id
    if (toPanel) panel.open('topbar_button')
  }

  return { openFor, close, send }
}

/** Where the ✦ lives and how its composer shows, for the selection toolbox. */
export function useToolbarAgent() {
  const panel = useAgentPanelStore()
  const inToolbar = computed(
    () => panel.enabled && options.value.reveal === 'toolbar'
  )
  const opensAs = (mode: typeof options.value.composerOpens) =>
    inToolbar.value &&
    options.value.composerOpens === mode &&
    composerFor.value !== null
  return {
    inToolbar,
    morphing: computed(() => opensAs('morph')),
    popoverAbove: computed(() => opensAs('aboveToolbar'))
  }
}

/** Shifts an element sideways, every frame, so it stays on the canvas and clear of the docked agent panel. */
export function useKeepInCanvas(
  target: () => HTMLElement | null | undefined,
  gutter = 8
): void {
  const lg = useCanvasStore().getCanvas()
  let last: HTMLElement | undefined
  useRafFn(() => {
    const el = target()
    if (!el) return
    last = el
    const current = Number.parseFloat(el.style.translate) || 0
    const box = el.getBoundingClientRect()
    const bounds = lg.canvas.getBoundingClientRect()
    const dock = document
      .querySelector('[data-testid="docked-agent-panel"]')
      ?.getBoundingClientRect()
    const right = dock?.width ? Math.min(bounds.right, dock.left) : bounds.right
    const shift = shiftIntoView(
      { left: box.left - current, right: box.right - current },
      { left: bounds.left, right },
      gutter
    )
    el.style.translate = shift ? `${shift}px 0` : ''
  })
  onUnmounted(() => {
    if (last) last.style.translate = ''
  })
}
