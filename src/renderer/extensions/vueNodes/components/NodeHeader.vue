<template>
  <div v-if="renderError" class="node-error p-4 text-destructive">
    {{ st('nodeErrors.header', 'Node Header Error') }}
  </div>
  <div
    v-else
    :class="
      cn(
        'lg-node-header flex h-(--node-header-height) w-full min-w-0 flex-col justify-center py-1 pr-2 pl-1 text-(length:--node-title-font-size) leading-4 group-data-collapsed/node:pr-7',
        headerShapeClass
      )
    "
    :data-testid="`node-header-${nodeData?.id || ''}`"
    @pointerdown="trackPress"
    @pointermove="trackPressMove"
    @pointerup="trackRelease"
    @dblclick="handleDoubleClick"
  >
    <div
      class="flex min-w-0 items-center justify-between gap-1"
      data-part="node-header-row"
    >
      <div
        class="relative mr-auto flex min-w-0 items-center gap-1"
        data-part="node-header-lead"
      >
        <Button
          size="icon-sm"
          variant="textonly"
          class="mx-0.5 shrink-0 text-inherit hover:bg-transparent"
          data-testid="node-collapse-button"
          data-part="node-collapse-button"
          :aria-label="$t(collapsed ? 'g.expand' : 'g.collapse')"
          :aria-expanded="!collapsed"
          @click.stop="handleCollapse"
          @dblclick.stop
        >
          <i
            :class="
              cn(
                'icon-[lucide--chevron-down] transition-transform',
                collapsed && '-rotate-90'
              )
            "
            data-part="node-collapse-chevron"
          />
          <span
            :class="
              cn(
                'hidden size-2.5 rounded-full bg-node-border transition-colors',
                collapsed && 'bg-node-foreground'
              )
            "
            data-part="node-collapse-dot"
          />
        </Button>
        <div
          :data-node-tooltip="nodeDescription"
          class="flex min-w-0 flex-1 items-center gap-2"
          data-part="node-title"
          data-testid="node-title"
        >
          <div class="flex-1 truncate" data-node-tooltip-heading>
            <EditableText
              :model-value="displayTitle"
              :is-editing="isEditing"
              :input-attrs="{ 'data-testid': 'node-title-input' }"
              @edit="handleTitleEdit"
              @cancel="handleTitleCancel"
            />
          </div>
        </div>
      </div>

      <NodeBadge
        v-if="statusBadge"
        v-bind="statusBadge"
        data-part="node-status-badge"
      />
      <i
        v-if="isPinned"
        class="icon-[comfy--pin]"
        data-testid="node-pin-indicator"
      />
      <i
        v-if="showMissingWarning"
        role="img"
        :aria-label="
          st('rightSidePanel.missingResourcesWarning', 'Missing resources')
        "
        class="icon-[lucide--triangle-alert]"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onErrorCaptured, ref } from 'vue'

import EditableText from '@comfyorg/design-system/common/EditableText'
import Button from '@comfyorg/design-system/button/Button'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { st } from '@/i18n'
import { CanvasPointer } from '@/lib/litegraph/src/CanvasPointer'
import type {
  GestureEvent,
  GestureState
} from '@/lib/litegraph/src/canvas/reduceGesture'
import {
  idleGesture,
  reduceGesture
} from '@/lib/litegraph/src/canvas/reduceGesture'
import { LGraphEventMode, RenderShape } from '@/lib/litegraph/src/litegraph'
import NodeBadge from '@/renderer/extensions/vueNodes/components/NodeBadge.vue'
import { useNodeTooltips } from '@/renderer/extensions/vueNodes/composables/useNodeTooltips'
import { resolveNodeDisplayName } from '@/utils/nodeTitleUtil'
import { cn } from '@comfyorg/tailwind-utils'

import type { NodeBadgeProps } from './NodeBadge.vue'

interface NodeHeaderProps {
  nodeData?: NodeState
  collapsed?: boolean
  showMissingWarning?: boolean
}

const { nodeData, collapsed, showMissingWarning } =
  defineProps<NodeHeaderProps>()

const emit = defineEmits<{
  collapse: []
  'update:title': [newTitle: string]
}>()

// Error boundary implementation
const renderError = ref<string | null>(null)
const { toastErrorHandler } = useErrorHandling()

onErrorCaptured((error) => {
  renderError.value = error.message
  toastErrorHandler(error)
  return false
})

// Editing state
const isEditing = ref(false)

const { getNodeDescription } = useNodeTooltips(() => nodeData?.type || '')

const nodeDescription = computed(() =>
  isEditing.value ? '' : getNodeDescription.value
)

const resolveTitle = (info: NodeState | undefined) => {
  const untitledLabel = st('g.untitled', 'Untitled')
  return resolveNodeDisplayName(info ?? null, {
    emptyLabel: untitledLabel,
    untitledLabel
  })
}

const displayTitle = computed(() => resolveTitle(nodeData))

const bypassed = computed(
  (): boolean => nodeData?.mode === LGraphEventMode.BYPASS
)
const muted = computed((): boolean => nodeData?.mode === LGraphEventMode.NEVER)

const statusBadge = computed((): NodeBadgeProps | undefined =>
  muted.value
    ? { text: 'Muted', cssIcon: 'icon-[lucide--ban]' }
    : bypassed.value
      ? { text: 'Bypassed', cssIcon: 'icon-[lucide--redo-dot]' }
      : undefined
)

const isPinned = computed(() => Boolean(nodeData?.flags.pinned))

const headerShapeClass = computed(() => {
  if (collapsed) {
    switch (nodeData?.shape) {
      case RenderShape.BOX:
        return 'rounded-none'
      case RenderShape.CARD:
        return 'rounded-tl-(--node-radius) rounded-br-(--node-radius) rounded-tr-none rounded-bl-none'
      default:
        return 'rounded-(--node-radius)'
    }
  }
  switch (nodeData?.shape) {
    case RenderShape.BOX:
      return 'rounded-t-none'
    case RenderShape.CARD:
      return 'rounded-tl-(--node-radius) rounded-tr-none'
    default:
      return 'rounded-t-(--node-radius)'
  }
})

// Event handlers
const handleCollapse = () => {
  emit('collapse')
}

let gesture: GestureState = idleGesture
let releasedAfterDrag = false

const trackGesture = (gestureEvent: GestureEvent) => {
  const result = reduceGesture(gesture, gestureEvent)
  gesture = result.state
  return result.effects
}

const trackPress = (event: PointerEvent) => {
  if (event.button !== 0) return
  releasedAfterDrag = false
  gesture = idleGesture
  trackGesture({
    type: 'down',
    position: { x: event.clientX, y: event.clientY },
    timeStamp: event.timeStamp,
    policy: CanvasPointer.gesturePolicy()
  })
}

const trackPressMove = (event: PointerEvent) => {
  if (event.buttons & 1)
    trackGesture({
      type: 'move',
      position: { x: event.clientX, y: event.clientY }
    })
}

const trackRelease = (event: PointerEvent) => {
  if (event.button !== 0) return
  releasedAfterDrag = trackGesture({
    type: 'up',
    position: { x: event.clientX, y: event.clientY },
    acceptsDoubleClick: false
  }).includes('endDrag')
}

const handleDoubleClick = () => {
  if (releasedAfterDrag) return
  isEditing.value = true
}

const handleTitleEdit = (newTitle: string) => {
  isEditing.value = false
  const trimmedTitle = newTitle.trim()
  if (trimmedTitle && trimmedTitle !== displayTitle.value) {
    // Emit for litegraph sync
    emit('update:title', trimmedTitle)
  }
}

const handleTitleCancel = () => {
  isEditing.value = false
}
</script>
