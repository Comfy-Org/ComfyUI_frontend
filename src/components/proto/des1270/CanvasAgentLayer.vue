<script setup lang="ts">
import {
  onClickOutside,
  useElementBounding,
  useEventListener
} from '@vueuse/core'
import { computed, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import { onCanvasFrame } from '@/lib/litegraph/src/canvas/canvasFrame'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { Rect } from '@comfyorg/shared-frontend-utils/geometry'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import { isLGraphNode } from '@/utils/litegraphUtil'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import type { CanvasChat } from '@/workbench/extensions/agent/proto/des1270'
import {
  ask,
  chatForNodes,
  chatsIn,
  focusRequest,
  markSeen,
  openCardId,
  options,
  panelChatId,
  reply,
  scopeOf
} from '@/workbench/extensions/agent/proto/des1270'

import CanvasAgentCard from './CanvasAgentCard.vue'
import CanvasAgentComposer from './CanvasAgentComposer.vue'
import CanvasAgentPin from './CanvasAgentPin.vue'
import type { Box, ScreenPoint } from './canvasAgentGeometry'
import {
  clearOf,
  clearOfSockets,
  cornerBox,
  groupPins
} from './canvasAgentGeometry'

const BUTTON = 28
const PAD = 10
const GROUP_BELOW_SCALE = 0.5
const GROUP_RADIUS = 36

const { t } = useI18n()
const canvasStore = useCanvasStore()
const lg = canvasStore.getCanvas()
const panel = useAgentPanelStore()
const workflowStore = useWorkflowStore()
const scope = computed(() => scopeOf(workflowStore.activeWorkflow))
const scopedChats = computed(() => chatsIn(scope.value))
const { left: canvasLeft, top: canvasTop } = useElementBounding(lg.canvas)

const tick = ref(0)
const stopFrames = onCanvasFrame(lg, 'present', () => {
  tick.value++
  if (workflowStore.isBusy) return
  for (const chat of scopedChats.value) {
    const removed = nodesFor(chat.nodeIds).length === 0
    if (chat.nodeRemoved !== removed) chat.nodeRemoved = removed
  }
})
onUnmounted(stopFrames)

const hoveredId = ref<string | null>(null)
const layer = useTemplateRef<HTMLElement>('layer')
useEventListener(document, 'pointermove', (event: PointerEvent) => {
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
})

function toScreen(x: number, y: number): ScreenPoint {
  const { scale, offset } = lg.ds
  return {
    x: (x + offset[0]) * scale + canvasLeft.value,
    y: (y + offset[1]) * scale + canvasTop.value
  }
}

function nodesFor(ids: readonly string[]): LGraphNode[] {
  const wanted = new Set(ids)
  return (lg.graph?.nodes ?? []).filter((node) => wanted.has(String(node.id)))
}

function screenRect(nodes: readonly LGraphNode[]): Box | undefined {
  if (!nodes.length) return undefined
  let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const node of nodes) {
    const b: Rect = [0, 0, 0, 0]
    node.measure(b)
    x1 = Math.min(x1, b[0])
    y1 = Math.min(y1, b[1])
    x2 = Math.max(x2, b[0] + b[2])
    y2 = Math.max(y2, b[1] + b[3])
  }
  const a = toScreen(x1 - PAD, y1 - PAD)
  const b = toScreen(x2 + PAD, y2 + PAD)
  return { left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y }
}

function sockets(): ScreenPoint[] {
  return (lg.graph?.nodes ?? [])
    .flatMap((node) => [
      ...(node.inputs ?? []).map((_, i) => node.getInputPos(i)),
      ...(node.outputs ?? []).map((_, i) => node.getOutputPos(i))
    ])
    .map(([x, y]) => toScreen(x, y))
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
  const rect = screenRect(nodes)
  if (!rect) return undefined
  const placed = clearOfSockets(cornerBox(rect, BUTTON), sockets())
  return { ...placed, box: clearOf(placed.box, toolboxBox()) }
}

const dragging = computed(
  () =>
    tick.value >= 0 && (lg.isDragging || layoutStore.isDraggingVueNodes.value)
)

const triggerNodes = computed<LGraphNode[]>(() => {
  void tick.value
  void canvasStore.selectedItems
  if (options.value.reveal === 'hover')
    return hoveredId.value ? nodesFor([hoveredId.value]) : []
  return [...lg.selectedItems].filter(isLGraphNode)
})
const triggerIds = computed(() => triggerNodes.value.map((n) => String(n.id)))

const composerFor = ref<{ ids: string[]; titles: string[] } | null>(null)
const composerAnchor = computed(() => {
  void tick.value
  return composerFor.value
    ? anchorFor(nodesFor(composerFor.value.ids))
    : undefined
})

const button = computed(() => {
  if (composerFor.value || dragging.value || !triggerNodes.value.length)
    return undefined
  if (chatForNodes(scope.value, triggerIds.value)) return undefined
  return anchorFor(triggerNodes.value)
})

function openComposer(): void {
  composerFor.value = {
    ids: triggerIds.value,
    titles: triggerNodes.value.map((n) => n.title || n.type || 'Node')
  }
  openCardId.value = null
}

function onSend(text: string): void {
  const target = composerFor.value
  if (!target || !scope.value) return
  const chat = ask(scope.value, target.ids, target.titles, text)
  composerFor.value = null
  if (panel.isVisible) {
    panel.view = { screen: 'chat' }
    panelChatId.value = chat.id
  }
}

const pins = computed(() => {
  void tick.value
  return scopedChats.value.flatMap((chat) => {
    const anchor = anchorFor(nodesFor(chat.nodeIds))
    return anchor ? [{ chat, box: anchor.box }] : []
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
    const node = nodesFor(chatById(ids[0])?.nodeIds ?? [])[0]
    lg.ds.scale = 1
    if (node) lg.centerOnNode(node)
    lg.setDirty(true, true)
    return
  }
  composerFor.value = null
  openCardId.value = openCardId.value === ids[0] ? null : ids[0]
  if (openCardId.value) markSeen(openCardId.value)
}

const card = computed(() => {
  const chat = openCardId.value ? chatById(openCardId.value) : undefined
  const pin = pins.value.find((p) => p.chat.id === chat?.id)
  return chat && pin ? { chat, box: pin.box } : undefined
})

function openInPanel(chat: CanvasChat): void {
  panelChatId.value = chat.id
  panel.view = { screen: 'chat' }
  panel.open('topbar_button')
  openCardId.value = null
}

watch(focusRequest, (ids) => {
  const node = ids && nodesFor(ids)[0]
  if (node) {
    lg.centerOnNode(node)
    lg.setDirty(true, true)
  }
  if (ids) focusRequest.value = null
})

const composerEl = useTemplateRef<HTMLElement>('composerEl')
onClickOutside(composerEl, () => (composerFor.value = null))
const cardEl = useTemplateRef<HTMLElement>('cardEl')
onClickOutside(cardEl, () => (openCardId.value = null), {
  ignore: ['[data-testid="canvas-agent-pin"]']
})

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
        <i aria-hidden="true" class="icon-[lucide--sparkle]" />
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
        :label="pinLabel(group.ids)"
        @open="onPin(group.ids)"
      />
    </div>

    <div
      v-if="composerFor && composerAnchor"
      ref="composerEl"
      class="absolute top-0 left-0"
      :style="at(composerAnchor.box)"
    >
      <CanvasAgentComposer @send="onSend" @close="composerFor = null" />
    </div>

    <div
      v-if="card"
      ref="cardEl"
      class="absolute top-0 left-0"
      :style="at({ ...card.box, left: card.box.left + 36 })"
    >
      <CanvasAgentCard
        :chat="card.chat"
        @close="openCardId = null"
        @open-in-panel="openInPanel(card.chat)"
        @reply="reply(card.chat.id, $event)"
      />
    </div>
  </div>
</template>
