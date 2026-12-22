<template>
  <div
    v-if="active"
    class="pointer-events-none absolute inset-0 z-10 overflow-hidden"
    data-testid="outside-agent-edits-overlay"
  >
    <div
      v-for="ring in nodeRings"
      :key="ring.nodeId"
      class="absolute border-2 border-foreground/40"
      :style="{ ...rectStyle(ring.rect), borderRadius: `${ring.radius}px` }"
    >
      <Tag
        shape="rounded"
        :label="ring.compact ? '' : ring.client.label"
        :class="
          cn(
            'pointer-events-auto absolute bottom-full left-0 mb-1.5',
            ring.compact && 'size-6 gap-0 px-0',
          )
        "
        :title="ring.compact ? ring.client.label : undefined"
        data-testid="outside-agent-badge"
      >
        <template #icon>
          <i :class="cn(ring.client.icon, 'size-3.5 shrink-0')" />
        </template>
      </Tag>
    </div>

    <Button
      v-if="pointer"
      variant="secondary"
      size="md"
      :class="
        cn(
          'pointer-events-auto absolute gap-1.5 border border-border shadow-md',
          SIDE_ANCHOR[pointer.side],
        )
      "
      :style="{ left: `${pointer.x}px`, top: `${pointer.y}px` }"
      data-testid="outside-agent-edge-pointer"
      @click="jumpToLatest"
    >
      <i
        v-if="pointer.side === 'left'"
        :class="cn(SIDE_ARROW.left, 'size-3.5')"
      />
      <i :class="cn(pointer.icon, 'size-3.5')" />
      {{ pointer.label }}
      <i
        v-if="pointer.side !== 'left'"
        :class="cn(SIDE_ARROW[pointer.side], 'size-3.5')"
      />
    </Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Tag from '@comfyorg/design-system/chip/Tag'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { cn } from '@comfyorg/tailwind-utils'
import { usePreferredReducedMotion, useRafFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useWorkflowTabActivityStore } from '@/stores/workflowTabActivityStore'

import type { OutsideClient } from './outsideAgentClients'
import type { EdgeSide, ScreenRect } from './outsideAgentEditGeometry'
import {
  isNodeInView,
  nodeScreenRect,
  pinToEdge,
  visibleScreenRect,
} from './outsideAgentEditGeometry'
import { useOutsideAgentEditStore } from './outsideAgentEditStore'

const { t } = useI18n()
const canvasStore = useCanvasStore()
const settingStore = useSettingStore()
const editStore = useOutsideAgentEditStore()
const { marks, unseen } = storeToRefs(editStore)
const motionPreference = usePreferredReducedMotion()

// Opening a tab clears its unseen dot, as for Comfy Agent. Comfy Agent's own
// tracker only runs while the agent is on; outside clients don't need it.
const workflowStore = useWorkflowStore()
const tabActivity = useWorkflowTabActivityStore()
watch(
  () => workflowStore.activeWorkflow?.path,
  (path) => {
    if (path !== undefined) tabActivity.markSeen(path)
  },
)

const reduced = computed(
  () =>
    motionPreference.value === 'reduce' ||
    !!settingStore.get('Comfy.Appearance.DisableAnimations'),
)
const active = computed(() => marks.value.length > 0 || unseen.value.length > 0)

/** Bumped every frame while anything is shown, so positions follow pan and zoom. */
const frame = ref(0)
useRafFn(() => {
  if (!active.value) return
  frame.value++
  const canvas = canvasStore.canvas
  if (!canvas) return
  // An off-screen edit counts as seen once the person can see the node.
  for (const edit of unseen.value)
    if (isNodeInView(canvas, edit.nodeId)) editStore.markSeen(edit.nodeId)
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
/** Below this zoom, the badge shows the icon only, with the name on hover. */
const COMPACT_BADGE_BELOW_SCALE = 0.5

const nodeRings = computed(() => {
  void frame.value
  const canvas = canvasStore.canvas
  if (!canvas) return []
  const radius = 12 * canvas.ds.scale + RING_GAP
  return marks.value.flatMap((mark) => {
    const rect = nodeScreenRect(canvas, mark.nodeId)
    if (!rect) return []
    return [
      {
        nodeId: mark.nodeId,
        client: mark.client,
        compact: canvas.ds.scale < COMPACT_BADGE_BELOW_SCALE,
        radius,
        rect: {
          x: rect.x - RING_GAP,
          y: rect.y - RING_GAP,
          width: rect.width + RING_GAP * 2,
          height: rect.height + RING_GAP * 2,
        },
      },
    ]
  })
})

const SIDE_ANCHOR: Record<EdgeSide, string> = {
  right: '-translate-x-full -translate-y-1/2',
  left: '-translate-y-1/2',
  top: '-translate-x-1/2',
  bottom: '-translate-x-1/2 -translate-y-full',
}
const SIDE_ARROW: Record<EdgeSide, string> = {
  right: 'icon-[lucide--arrow-right]',
  left: 'icon-[lucide--arrow-left]',
  top: 'icon-[lucide--arrow-up]',
  bottom: 'icon-[lucide--arrow-down]',
}
const HALF_POINTER = { width: 130, height: 24 }

function pointerLabel(
  latest: { client: OutsideClient; nodeId: NodeId },
  nodeTitle: string,
) {
  const count = unseen.value.length
  const oneClient = unseen.value.every((u) => u.client.id === latest.client.id)
  if (!oneClient) return t('outsideAgentEdits.nodesEdited', { count })
  return count === 1
    ? t('outsideAgentEdits.editedNode', {
        client: latest.client.label,
        node: nodeTitle,
      })
    : t('outsideAgentEdits.editedNodes', { client: latest.client.label, count })
}

/** One pointer for every unseen off-screen edit, aimed at the latest one. */
const pointer = computed(() => {
  void frame.value
  const canvas = canvasStore.canvas
  const latest = unseen.value.at(-1)
  if (!canvas || !latest) return null
  const target = nodeScreenRect(canvas, latest.nodeId)
  const node = canvas.graph?.getNodeById(latest.nodeId)
  if (!target || !node) return null
  return {
    label: pointerLabel(latest, node.title),
    icon: latest.client.icon,
    ...pinToEdge(visibleScreenRect(canvas), target, HALF_POINTER),
  }
})

/** Goes to the latest unseen edit; the next click goes to the one before. */
function jumpToLatest() {
  const canvas = canvasStore.canvas
  const latest = unseen.value.at(-1)
  const node = latest && canvas?.graph?.getNodeById(latest.nodeId)
  if (!canvas || !latest || !node) return
  editStore.markSeen(latest.nodeId)
  // The person asked to go there, so this is the one time the view moves.
  const framing = { zoom: 0 }
  if (reduced.value) {
    canvas.ds.fitToBounds(node.boundingRect, framing)
    canvas.setDirty(true, true)
  } else {
    canvas.animateToBounds(node.boundingRect, framing)
  }
  // Mark it again on arrival so it is easy to find.
  editStore.markEdit(latest, { offscreen: false })
}
</script>
