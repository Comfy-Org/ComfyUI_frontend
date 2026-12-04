<script setup lang="ts">
import { useElementBounding, useEventListener } from '@vueuse/core'
import { computed, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import { onCanvasFrame } from '@/lib/litegraph/src/canvas/canvasFrame'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import { isLGraphNode } from '@/utils/litegraphUtil'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import type {
  CanvasChat,
  ReplyAttachments
} from '@/workbench/extensions/agent/proto/des1270'
import {
  chatForNodes,
  closeSurface,
  composerFor,
  chatsIn,
  focusRequest,
  markSeen,
  openCardId,
  openSurface,
  options,
  panelChatId,
  pinShows,
  reply,
  stop,
  scopeOf,
  surfaceSize,
  undo
} from '@/workbench/extensions/agent/proto/des1270'

import CanvasAgentBottomComposer from './CanvasAgentBottomComposer.vue'
import CanvasAgentCard from './CanvasAgentCard.vue'
import CanvasAgentComposer from './CanvasAgentComposer.vue'
import CanvasAgentPin from './CanvasAgentPin.vue'
import CanvasAgentTaskPill from './CanvasAgentTaskPill.vue'
import CanvasAgentTaskStrip from './CanvasAgentTaskStrip.vue'
import { animateToNodes } from './canvasAgentFocus'
import { useWheelToCanvas } from './canvasAgentWheel'
import { useCanvasClickOutside } from './useCanvasClickOutside'
import {
  useCanvasAgentComposer,
  useKeepInCanvas
} from './useCanvasAgentComposer'
import type { Box, CanvasView, ScreenPoint } from './canvasAgentGeometry'
import {
  clearOf,
  clearOfSockets,
  groupAnchor,
  groupPins,
  nodeAnchor,
  pinBox,
  toScreenPoint
} from './canvasAgentGeometry'

const BUTTON = 28
const CARD_GAP = 8
const GROUP_BELOW_SCALE = 0.5
const GROUP_RADIUS = 36

const { t } = useI18n()
const canvasStore = useCanvasStore()
const lg = canvasStore.getCanvas()
const panel = useAgentPanelStore()
const workflowStore = useWorkflowStore()
const settingStore = useSettingStore()
const scope = computed(() => scopeOf(workflowStore.activeWorkflow))
const scopedChats = computed(() => chatsIn(scope.value))
const { left: canvasLeft, top: canvasTop } = useElementBounding(lg.canvas)

const tick = ref(0)
const stopFrames = onCanvasFrame(lg, 'present', () => {
  tick.value++
  if (workflowStore.isBusy) return
  for (const chat of scopedChats.value) {
    const present = new Set(nodesFor(chat.nodeIds).map((n) => String(n.id)))
    const gone = chat.nodeIds.filter((id) => !present.has(id))
    const removed =
      chat.nodeIds.length > 0 && gone.length === chat.nodeIds.length
    if (chat.nodeRemoved !== removed) chat.nodeRemoved = removed
    if (gone.join() !== (chat.removedIds ?? []).join()) chat.removedIds = gone
  }
})
onUnmounted(stopFrames)

const hoveredId = ref<string | null>(null)
const layer = useTemplateRef<HTMLElement>('layer')
useWheelToCanvas(layer)
useEventListener(
  document,
  'pointermove',
  (event: PointerEvent) => {
    if (options.value.reveal !== 'hover') return
    const target = event.target as Element | null
    if (target && layer.value?.contains(target)) return
    const nodeEl = target?.closest<HTMLElement>('[data-node-id]')
    if (nodeEl) {
      hoveredId.value = nodeEl.dataset.nodeId ?? null
      return
    }
    if (target !== lg.canvas) return
    const { scale, offset } = lg.ds
    const node = lg.graph?.getNodeOnPos(
      (event.clientX - canvasLeft.value) / scale - offset[0],
      (event.clientY - canvasTop.value) / scale - offset[1]
    )
    hoveredId.value = node ? String(node.id) : null
  },
  { capture: true }
)

function view(): CanvasView {
  const { scale, offset } = lg.ds
  return {
    scale,
    offset: [offset[0], offset[1]],
    origin: { x: canvasLeft.value, y: canvasTop.value }
  }
}

function nodesFor(ids: readonly string[]): LGraphNode[] {
  const nodes = lg.graph?.nodes ?? []
  return ids.flatMap((id) => nodes.find((node) => String(node.id) === id) ?? [])
}

function socketsOf(node: LGraphNode): ScreenPoint[] {
  const at = view()
  return [
    ...(node.inputs ?? []).map((_, i) => node.getInputPos(i)),
    ...(node.outputs ?? []).map((_, i) => node.getOutputPos(i))
  ].map(([x, y]) => toScreenPoint([x, y], at))
}

function toolboxBox(): Box | undefined {
  const el = document.querySelector('[data-testid="selection-toolbox"]')
  const r = el?.getBoundingClientRect()
  return r && r.width
    ? { left: r.left, top: r.top, width: r.width, height: r.height }
    : undefined
}

function anchorFor(
  nodes: readonly LGraphNode[]
): { box: Box; distance: number } | undefined {
  const node = nodes[0]
  if (!node) return undefined
  const corner = toScreenPoint(nodeAnchor(node.boundingRect), view())
  const box = pinBox(corner, BUTTON)
  if (lg.low_quality) return { box, distance: Infinity }
  return clearOfSockets(box, socketsOf(node), { maxSteps: 3 })
}

function taskAnchor(nodes: readonly LGraphNode[]): Box | undefined {
  if (nodes.length < 2) return anchorFor(nodes)?.box
  const corner = toScreenPoint(
    groupAnchor(nodes.map((node) => node.boundingRect)),
    view()
  )
  const box = pinBox(corner, BUTTON)
  if (lg.low_quality) return box
  return clearOfSockets(box, nodes.flatMap(socketsOf), { maxSteps: 3 }).box
}

const dragging = computed(
  () =>
    tick.value >= 0 && (lg.isDragging || layoutStore.isDraggingVueNodes.value)
)

const triggerNodes = computed<LGraphNode[]>(() => {
  void tick.value
  void canvasStore.selectedItems
  if (options.value.reveal === 'off') return []
  if (options.value.reveal === 'hover')
    return hoveredId.value ? nodesFor([hoveredId.value]) : []
  return [...lg.selectedItems].filter(isLGraphNode)
})
const triggerIds = computed(() => triggerNodes.value.map((n) => String(n.id)))

const { openFor, close, send } = useCanvasAgentComposer()
const inToolbar = computed(() => options.value.reveal === 'toolbar')
const atBottom = computed(() => options.value.composerOpens === 'bottom')
const composerHere = computed(
  () => !inToolbar.value && !atBottom.value && options.value.reveal !== 'off'
)
const composerAnchor = computed(() => {
  void tick.value
  return composerFor.value
    ? anchorFor(nodesFor(composerFor.value.ids))
    : undefined
})

const button = computed(() => {
  if (
    options.value.reveal !== 'hover' ||
    composerFor.value ||
    dragging.value ||
    !triggerNodes.value.length
  )
    return undefined
  if (chatForNodes(scope.value, triggerIds.value)) return undefined
  const placed = anchorFor(triggerNodes.value)
  return placed && { ...placed, box: clearOf(placed.box, toolboxBox()) }
})

function openComposer(): void {
  openFor(triggerNodes.value)
}

const sameNodes = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id) => b.includes(id))

watch(triggerIds, (ids) => {
  const open = composerFor.value
  if (inToolbar.value && open && !sameNodes(ids, open.ids)) close()
})

const pins = computed(() => {
  void tick.value
  if (options.value.canvasPins === 'off') return []
  const hidden = settingStore.get('Comfy.Agent.CanvasPinsHidden')
  return scopedChats.value.flatMap((chat) => {
    if (!pinShows(chat, { hidden, openId: openCardId.value })) return []
    const box = taskAnchor(nodesFor(chat.nodeIds))
    return box ? [{ chat, box }] : []
  })
})

const groups = computed(() => {
  const grouping = lg.ds.scale < GROUP_BELOW_SCALE && tick.value >= 0
  const placed = pins.value.map(({ chat, box }) => ({
    id: chat.id,
    x: box.left,
    y: box.top,
    status: chat.status
  }))
  return grouping
    ? groupPins(placed, GROUP_RADIUS)
    : placed.map((p) => ({ ids: [p.id], x: p.x, y: p.y, status: p.status }))
})

const chatById = (id: string): CanvasChat | undefined =>
  scopedChats.value.find((chat) => chat.id === id)

watch(scope, () => {
  composerFor.value = null
  openCardId.value = null
})

function pinLabel(ids: string[]): string {
  if (ids.length > 1) return t('agent.canvas.pinGroup', { count: ids.length })
  const chat = chatById(ids[0])
  return chat
    ? t('agent.canvas.pin', {
        title: chat.title,
        status: t(`agent.canvas.status.${chat.status}`)
      })
    : ''
}

function onPin(ids: string[]): void {
  if (ids.length > 1) {
    const nodeIds = ids.flatMap((id) => chatById(id)?.nodeIds ?? [])
    animateToNodes(lg, nodesFor([...new Set(nodeIds)]))
    return
  }
  composerFor.value = null
  openedBySelection = false
  if (openCardId.value === ids[0]) return closeSurface()
  openSurface(ids[0], 'pill')
  markSeen(ids[0])
}

const pills = computed(() => options.value.threadSurface === 'pills')
let openedBySelection = false

const selectionKey = computed(() => triggerIds.value.join())

watch(selectionKey, () => {
  const ids = triggerIds.value
  if (!pills.value) return
  const chat = ids.length ? chatForNodes(scope.value, ids) : undefined
  if (chat && openCardId.value !== chat.id && !composerFor.value) {
    openSurface(chat.id, 'pill')
    markSeen(chat.id)
    openedBySelection = true
  } else if (!chat && openedBySelection && surfaceSize.value === 'pill') {
    closeSurface()
    openedBySelection = false
  }
})

function runWorkflow(): void {
  void useCommandStore().execute('Comfy.QueuePrompt')
}

const card = computed(() => {
  const chat = openCardId.value ? chatById(openCardId.value) : undefined
  const pin = pins.value.find((p) => p.chat.id === chat?.id)
  return chat && pin ? { chat, box: pin.box } : undefined
})

function replyInCard(text: string, attachments?: ReplyAttachments): void {
  if (!card.value) return
  reply(card.value.chat.id, text, attachments)
  if (surfaceSize.value === 'strip') openSurface(card.value.chat.id, 'pill')
}

function openInPanel(chat: CanvasChat): void {
  panelChatId.value = chat.id
  panel.view = { screen: 'chat' }
  panel.open('topbar_button')
  openCardId.value = null
}

watch(focusRequest, (ids) => {
  if (!ids) return
  animateToNodes(lg, nodesFor(ids))
  focusRequest.value = null
})

const composerEl = useTemplateRef<HTMLElement>('composerEl')
useCanvasClickOutside(composerEl, close)
useKeepInCanvas(() => composerEl.value)
const cardEl = useTemplateRef<HTMLElement>('cardEl')
useCanvasClickOutside(
  cardEl,
  () => {
    if (openedBySelection && surfaceSize.value === 'pill') return
    closeSurface()
  },
  '[data-testid="canvas-agent-pin"]'
)

const at = (box: Box) => ({
  transform: `translate(${box.left}px, ${box.top}px)`
})
</script>

<template>
  <div
    ref="layer"
    data-testid="canvas-agent-layer"
    class="pointer-events-none fixed inset-0 z-30 overflow-hidden"
  >
    <div v-if="button" class="absolute top-0 left-0" :style="at(button.box)">
      <Button
        variant="secondary"
        size="unset"
        data-testid="canvas-agent-button"
        :data-socket-distance="Math.round(button.distance)"
        :aria-label="t('agent.canvas.ask')"
        class="pointer-events-auto size-7 rounded-lg border border-border shadow-md motion-safe:animate-in motion-safe:fade-in"
        @click="openComposer"
      >
        <i aria-hidden="true" class="icon-[lucide--astroid]" />
      </Button>
    </div>

    <div
      v-for="group in groups"
      :key="group.ids.join()"
      class="absolute top-0 left-0"
      :style="at({ left: group.x, top: group.y, width: 0, height: 0 })"
    >
      <CanvasAgentPin
        :status="group.status"
        :count="group.ids.length"
        :pin-style="options.pinStyle"
        :task-badge="pills"
        :data-chat-ids="group.ids.join()"
        :label="pinLabel(group.ids)"
        @open="onPin(group.ids)"
      />
    </div>

    <div
      v-if="composerFor && composerHere && composerAnchor"
      ref="composerEl"
      class="absolute top-0 left-0"
      :style="at(composerAnchor.box)"
    >
      <CanvasAgentComposer @send="send" @close="close" />
    </div>

    <div
      v-if="card"
      ref="cardEl"
      class="absolute top-0 left-0"
      :style="at({ ...card.box, left: card.box.left + BUTTON + CARD_GAP })"
    >
      <CanvasAgentTaskPill
        v-if="surfaceSize === 'pill'"
        :chat="card.chat"
        @stop="stop(card.chat.id)"
        @undo="undo(card.chat.id)"
        @run="runWorkflow"
        @follow-up="openSurface(card.chat.id, 'strip')"
        @expand="openSurface(card.chat.id, 'card')"
      />
      <CanvasAgentTaskStrip
        v-else-if="surfaceSize === 'strip'"
        :chat="card.chat"
        @reply="replyInCard"
        @stop="stop(card.chat.id)"
        @expand="openSurface(card.chat.id, 'card')"
        @close="closeSurface"
      />
      <CanvasAgentCard
        v-else
        :chat="card.chat"
        @close="closeSurface"
        @open-in-panel="openInPanel(card.chat)"
        @reply="replyInCard"
        @stop="stop(card.chat.id)"
        @collapse="openSurface(card.chat.id, 'strip')"
      />
    </div>
    <CanvasAgentBottomComposer v-if="atBottom && options.reveal !== 'off'" />
  </div>
</template>
