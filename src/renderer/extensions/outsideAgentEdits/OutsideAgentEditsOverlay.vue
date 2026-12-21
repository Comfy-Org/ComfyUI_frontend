<template>
  <div
    v-if="active"
    ref="rootRef"
    class="pointer-events-none absolute inset-0 z-10 overflow-hidden"
    data-testid="outside-agent-edits-overlay"
  >
    <svg class="absolute inset-0 size-full overflow-visible">
      <path
        v-for="link in linkPaths"
        :key="link.id"
        :d="link.d"
        pathLength="1"
        fill="none"
        :stroke-width="link.width"
        stroke-linecap="round"
        :class="
          cn(
            'stroke-primary transition-opacity duration-300 ease-out',
            !reduced && 'outside-agent-link-draw',
            link.leaving && 'opacity-0',
          )
        "
      />
    </svg>

    <div
      v-for="flash in widgetFlashes"
      :key="flash.id"
      :class="
        cn(
          'absolute rounded-sm bg-primary/25 transition-opacity duration-300 ease-out',
          !reduced && 'outside-agent-fade-in',
          flash.leaving && 'opacity-0',
        )
      "
      :style="rectStyle(flash.rect)"
    />

    <div
      v-for="ring in nodeRings"
      :key="ring.nodeId"
      :class="
        cn(
          'absolute border-2 border-primary transition-opacity duration-300 ease-out',
          !reduced && 'outside-agent-fade-in',
          ring.leaving && 'opacity-0',
        )
      "
      :style="{ ...rectStyle(ring.rect), borderRadius: `${ring.radius}px` }"
    >
      <span
        class="absolute bottom-full left-0 mb-1 rounded-sm bg-primary px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-foreground"
      >
        {{ ring.clientName }}
      </span>
    </div>

    <Button
      v-for="pointer in edgePointers"
      :key="pointer.nodeId"
      variant="primary"
      size="sm"
      class="pointer-events-auto absolute -translate-1/2 shadow-md"
      :style="{ left: `${pointer.x}px`, top: `${pointer.y}px` }"
      :aria-label="pointer.label"
      data-testid="outside-agent-edge-pointer"
      @click="jumpTo(pointer.nodeId)"
    >
      <i :class="cn(pointer.icon, 'size-3.5')" />
      {{ pointer.label }}
    </Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { cn } from '@comfyorg/tailwind-utils'
import { usePreferredReducedMotion, useRafFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, ref, shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

import type { ScreenRect } from './outsideAgentEditGeometry'
import {
  edgePointerPlacement,
  isNodeInView,
  nodeScreenRect,
  toScreen,
  visibleScreenRect,
} from './outsideAgentEditGeometry'
import { useOutsideAgentEditStore } from './outsideAgentEditStore'

const { t } = useI18n()
const canvasStore = useCanvasStore()
const settingStore = useSettingStore()
const editStore = useOutsideAgentEditStore()
const { marks, pointers } = storeToRefs(editStore)
const motionPreference = usePreferredReducedMotion()
const rootRef = useTemplateRef<HTMLElement>('rootRef')

const reduced = computed(
  () =>
    motionPreference.value === 'reduce' ||
    !!settingStore.get('Comfy.Appearance.DisableAnimations'),
)
const active = computed(
  () => marks.value.length > 0 || pointers.value.length > 0,
)

/** Bumped every frame while anything is shown, so positions follow pan and zoom. */
const frame = ref(0)
useRafFn(() => {
  if (!active.value) return
  frame.value++
  widgetFlashes.value = measureWidgetFlashes()
  const canvas = canvasStore.canvas
  if (!canvas) return
  // A pointer is done once the person can see the node themselves.
  for (const pointer of pointers.value)
    if (isNodeInView(canvas, pointer.nodeId))
      editStore.dismissPointer(pointer.nodeId)
})

function rectStyle(rect: ScreenRect) {
  return {
    left: `${rect.x}px`,
    top: `${rect.y}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  }
}

const RING_GAP = 4

const nodeRings = computed(() => {
  void frame.value
  const canvas = canvasStore.canvas
  if (!canvas) return []
  const nodeRadius = 12 * canvas.ds.scale
  const byNode = new Map<
    NodeId,
    { rect: ScreenRect; clientName: string; leaving: boolean; radius: number }
  >()
  for (const mark of marks.value) {
    const rect = nodeScreenRect(canvas, mark.nodeId)
    if (!rect) continue
    const prev = byNode.get(mark.nodeId)
    byNode.set(mark.nodeId, {
      rect: {
        x: rect.x - RING_GAP,
        y: rect.y - RING_GAP,
        width: rect.width + RING_GAP * 2,
        height: rect.height + RING_GAP * 2,
      },
      clientName: mark.clientName,
      // A node stays marked while any of its edits is still held.
      leaving: (prev?.leaving ?? true) && mark.leaving,
      radius: nodeRadius + RING_GAP,
    })
  }
  return [...byNode].map(([nodeId, ring]) => ({ nodeId, ...ring }))
})

interface WidgetFlash {
  id: number
  leaving: boolean
  rect: ScreenRect
}

/** Widget rows live in the DOM, so they are measured once per frame, not in a computed. */
const widgetFlashes = shallowRef<WidgetFlash[]>([])

function measureWidgetFlashes(): WidgetFlash[] {
  const root = rootRef.value?.getBoundingClientRect()
  if (!root) return []
  return marks.value.flatMap((mark) => {
    if (mark.kind !== 'widget' || !mark.widgetName) return []
    const row = document
      .querySelector(`[data-node-id="${mark.nodeId}"]`)
      ?.querySelector(`[data-widget-name="${CSS.escape(mark.widgetName)}"]`)
    const rect = row?.getBoundingClientRect()
    if (!rect || rect.width === 0) return []
    return [
      {
        id: mark.id,
        leaving: mark.leaving,
        rect: {
          x: rect.left - root.left - 4,
          y: rect.top - root.top - 2,
          width: rect.width + 8,
          height: rect.height + 4,
        },
      },
    ]
  })
}

const linkPaths = computed(() => {
  void frame.value
  const canvas = canvasStore.canvas
  const graph = canvas?.graph
  if (!canvas || !graph) return []
  return marks.value.flatMap((mark) => {
    if (mark.kind !== 'link' || !mark.link) return []
    const from = graph.getNodeById(mark.link.fromNodeId)
    const to = graph.getNodeById(mark.link.toNodeId)
    if (!from || !to) return []
    const start = from.getOutputPos(mark.link.fromSlot)
    const end = to.getInputPos(mark.link.toSlot)
    const a = toScreen(canvas, [start[0], start[1]])
    const b = toScreen(canvas, [end[0], end[1]])
    const bend = Math.hypot(b.x - a.x, b.y - a.y) * 0.25
    return [
      {
        id: mark.id,
        leaving: mark.leaving,
        width: Math.max(2, 3 * canvas.ds.scale),
        d: `M ${a.x} ${a.y} C ${a.x + bend} ${a.y}, ${b.x - bend} ${b.y}, ${b.x} ${b.y}`,
      },
    ]
  })
})

const POINTER_INSET = { x: 120, y: 20 }

/** Arrow icons for the 8 directions, clockwise from right (screen y points down). */
const ARROW_ICONS = [
  'icon-[lucide--arrow-right]',
  'icon-[lucide--arrow-down-right]',
  'icon-[lucide--arrow-down]',
  'icon-[lucide--arrow-down-left]',
  'icon-[lucide--arrow-left]',
  'icon-[lucide--arrow-up-left]',
  'icon-[lucide--arrow-up]',
  'icon-[lucide--arrow-up-right]',
]

function placePointer(view: ScreenRect, target: ScreenRect) {
  const { x, y, angle } = edgePointerPlacement(view, target, POINTER_INSET)
  const octant = (Math.round(angle / 45) + 8) % 8
  return { x, y, icon: ARROW_ICONS[octant] }
}

const edgePointers = computed(() => {
  void frame.value
  const canvas = canvasStore.canvas
  if (!canvas) return []
  const view = visibleScreenRect(canvas)
  return pointers.value.flatMap((pointer) => {
    const target = nodeScreenRect(canvas, pointer.nodeId)
    const node = canvas.graph?.getNodeById(pointer.nodeId)
    if (!target || !node) return []
    return [
      {
        nodeId: pointer.nodeId,
        label: t('outsideAgentEdits.editedOffscreen', {
          client: pointer.clientName,
          node: node.title,
        }),
        ...placePointer(view, target),
      },
    ]
  })
})

function jumpTo(nodeId: NodeId) {
  const canvas = canvasStore.canvas
  const node = canvas?.graph?.getNodeById(nodeId)
  const pointer = pointers.value.find((p) => p.nodeId === nodeId)
  if (!canvas || !node) return
  editStore.dismissPointer(nodeId)
  // The person asked to go there, so this is the one time the view moves.
  const framing = { zoom: 0 }
  if (reduced.value) {
    canvas.ds.fitToBounds(node.boundingRect, framing)
    canvas.setDirty(true, true)
  } else {
    canvas.animateToBounds(node.boundingRect, framing)
  }
  // Mark it again on arrival so it is easy to find.
  if (pointer) editStore.markEdit(pointer, { offscreen: false })
}
</script>

<style scoped>
@keyframes outside-agent-fade-in {
  from {
    opacity: 0;
  }
}

@keyframes outside-agent-link-draw {
  from {
    stroke-dashoffset: 1;
  }
  to {
    stroke-dashoffset: 0;
  }
}

.outside-agent-fade-in {
  animation: outside-agent-fade-in 150ms ease-out;
}

.outside-agent-link-draw {
  stroke-dasharray: 1;
  animation: outside-agent-link-draw 280ms ease-out;
}
</style>
