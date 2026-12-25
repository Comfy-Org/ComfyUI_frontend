<template>
  <div
    :class="
      cn(
        'flex h-full items-center group-data-narrow/docked-actionbar:max-w-full group-data-narrow/docked-actionbar:min-w-0',
        !isDocked && '-ml-2',
      )
    "
  >
    <div
      v-if="isDragging && !isDocked"
      :class="
        cn(
          'pointer-events-auto m-1.5 flex w-50 items-center justify-center self-stretch rounded-md border-dashed border-blue-500 opacity-80 before:-ml-50 before:h-full before:w-50',
          isMouseOverDropZone &&
            'scale-105 border-[3px] opacity-100 shadow-[0_0_20px] shadow-blue-500',
        )
      "
      @mouseenter="onMouseEnterDropZone"
      @mouseleave="onMouseLeaveDropZone"
    >
      {{ t('actionbar.dockToTop') }}
    </div>

    <div
      ref="panelRef"
      :style
      :class="
        cn(
          'actionbar pointer-events-auto max-w-full group-data-narrow/docked-actionbar:max-w-full group-data-narrow/docked-actionbar:min-w-0',
          isDragging && 'pointer-events-none select-none',
          !isDocked && 'fixed z-1 floating-panel',
        )
      "
      data-testid="actionbar-panel"
    >
      <div
        class="relative flex items-center gap-2 select-none group-data-narrow/docked-actionbar:max-w-full group-data-narrow/docked-actionbar:min-w-0 group-data-narrow/docked-actionbar:flex-wrap group-data-narrow/docked-actionbar:justify-end max-sm:flex-wrap max-sm:justify-end max-sm:gap-1"
      >
        <span
          ref="dragHandleRef"
          :class="
            cn(
              'drag-handle h-max w-3 cursor-grab group-data-narrow/docked-actionbar:order-last',
              isDragging && 'cursor-grabbing',
            )
          "
        />
        <DeploymentSwitcher
          :on-team-plan="onTeamPlan"
          :can-set-budgets="canSetBudgets"
        />
        <div
          v-if="canQueue"
          v-coachmark="FIRST_RUN_COACH_IDS.runButton"
          class="inline-flex group-data-narrow/docked-actionbar:max-w-full group-data-narrow/docked-actionbar:min-w-0"
        >
          <Suspense @resolve="comfyRunButtonResolved">
            <ComfyRunButton />
          </Suspense>
        </div>
        <QueueControls :queue-overlay-expanded="queueOverlayExpanded" />
      </div>
      <FreeTierQuota v-if="!isDocked" />
      <PartnerNodesRunCaption v-if="!isDocked" />
    </div>

    <Teleport
      v-if="inlineProgressTarget"
      :key="isDocked ? 'docked' : 'floating'"
      :to="inlineProgressTarget"
    >
      <QueueInlineProgress
        :hidden="shouldHideInlineProgress"
        radius-class="rounded-xl"
        data-testid="queue-inline-progress"
      />
    </Teleport>
  </div>
</template>

<script lang="ts" setup>
import { cn } from '@comfyorg/tailwind-utils'
import { useTelemetry } from '@comfyorg/telemetry'
import {
  useDraggable,
  useEventListener,
  useResizeObserver,
  watchDebounced,
} from '@vueuse/core'
import { clamp } from 'es-toolkit/compat'
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import PartnerNodesRunCaption from '@/platform/auth/partnerNode/PartnerNodesRunCaption.vue'
import { showServedBudgetRefusal } from '@/platform/billing/budgetRefusalDialog'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useTeamOrEnterprisePlan } from '@/platform/billing/composables/useTeamOrEnterprisePlan'
import FreeTierQuota from '@/platform/billing/subscription/components/FreeTierQuota.vue'
import { FIRST_RUN_COACH_IDS } from '@/platform/onboarding/onboardingTours'
import { vCoachmark } from '@/platform/onboarding/vCoachmark'
import QueueControls from '@/platform/queue/components/QueueControls.vue'
import QueueInlineProgress from '@/platform/queue/components/QueueInlineProgress.vue'
import { useQueueFeatureFlags } from '@/platform/queue/composables/useQueueFeatureFlags'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import DeploymentSwitcher from '@/platform/workspace/components/DeploymentSwitcher.vue'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import { useDeploymentStartStore } from '@/platform/workspace/stores/deploymentStartStore'

import ComfyRunButton from './ComfyRunButton/ComfyRunButton.vue'

const { dockedProgressContainer, queueOverlayExpanded = false } = defineProps<{
  /**
   * Element the inline run-progress bar is teleported into while the actionbar
   * is docked. Must be the bordered actionbar card, not the inner button row —
   * the bar is `absolute inset-0` and sits flush with its container's bottom.
   */
  dockedProgressContainer?: HTMLElement | null
  queueOverlayExpanded?: boolean
}>()

const emit = defineEmits<{
  (event: 'update:progressTarget', target: HTMLElement | null): void
}>()

const settingStore = useSettingStore()
const onTeamPlan = useTeamOrEnterprisePlan()
const { canSetBudgets } = useBillingCapabilities()
const { can } = useProjectPermissions()
const canQueue = computed(() => can('project.queue', 'write_own'))
useDeploymentStartStore().onBudgetRefused(showServedBudgetRefusal)
const { t } = useI18n()

const position = computed(() => settingStore.get('Comfy.UseNewMenu'))
const visible = computed(() => position.value !== 'Disabled')
const { isQueuePanelV2Enabled, isRunProgressBarEnabled } =
  useQueueFeatureFlags()

const panelRef = ref<HTMLElement | null>(null)
const dragHandleRef = ref<HTMLElement | null>(null)
const isDocked = useSafeLocalStorage('Comfy.MenuPosition.Docked', true)
const storedPosition = useSafeLocalStorage('Comfy.MenuPosition.Floating', {
  x: 0,
  y: 0,
})
const { x, y, style, isDragging } = useDraggable(panelRef, {
  initialValue: { x: 0, y: 0 },
  handle: dragHandleRef,
  containerElement: document.body,
})

// Update storedPosition when x or y changes
watchDebounced(
  [x, y],
  ([newX, newY]) => {
    storedPosition.value = { x: newX, y: newY }
  },
  { debounce: 300 },
)

// Set initial position to bottom center
const setInitialPosition = () => {
  const panel = panelRef.value
  if (panel) {
    const screenWidth = window.innerWidth
    const screenHeight = window.innerHeight
    const menuWidth = panel.offsetWidth
    const menuHeight = panel.offsetHeight

    if (menuWidth === 0 || menuHeight === 0) {
      return
    }

    // Check if stored position exists and is within bounds
    if (storedPosition.value.x !== 0 || storedPosition.value.y !== 0) {
      // Ensure stored position is within screen bounds
      x.value = clamp(storedPosition.value.x, 0, screenWidth - menuWidth)
      y.value = clamp(storedPosition.value.y, 0, screenHeight - menuHeight)
      captureLastDragState()
      return
    }

    // If no stored position or current position, set to bottom center
    if (x.value === 0 && y.value === 0) {
      x.value = clamp((screenWidth - menuWidth) / 2, 0, screenWidth - menuWidth)
      y.value = clamp(
        screenHeight - menuHeight - 10,
        0,
        screenHeight - menuHeight,
      )
      captureLastDragState()
    }
  }
}

//The ComfyRunButton is a dynamic import. Which means it will not be loaded onMount in this component.
//So we must use suspense resolve to ensure that is has loaded and updated the DOM before calling setInitialPosition()
async function comfyRunButtonResolved() {
  await nextTick()
  setInitialPosition()
}

watch(
  canQueue,
  (allowed, previous) => {
    if (!allowed || previous !== undefined) {
      void nextTick(setInitialPosition)
    }
  },
  { immediate: true },
)

watch(visible, async (newVisible) => {
  if (newVisible) {
    await nextTick(setInitialPosition)
  }
})

/**
 * Track run button handle drag start using mousedown on the drag handle.
 */
useEventListener(dragHandleRef, 'mousedown', () => {
  useTelemetry()?.trackUiButtonClicked({
    button_id: 'actionbar_run_handle_drag_start',
    element_group: 'actionbar',
  })
})

const lastDragState = ref({
  x: x.value,
  y: y.value,
  windowWidth: window.innerWidth,
  windowHeight: window.innerHeight,
})
const captureLastDragState = () => {
  lastDragState.value = {
    x: x.value,
    y: y.value,
    windowWidth: window.innerWidth,
    windowHeight: window.innerHeight,
  }
}
watch(
  isDragging,
  (newIsDragging) => {
    if (!newIsDragging) {
      // Stop dragging
      captureLastDragState()
    }
  },
  { immediate: true },
)

const adjustMenuPosition = () => {
  const panel = panelRef.value
  if (panel) {
    const screenWidth = window.innerWidth
    const screenHeight = window.innerHeight
    const menuWidth = panel.offsetWidth
    const menuHeight = panel.offsetHeight

    // Calculate distances to all edges
    const distanceLeft = lastDragState.value.x
    const distanceRight =
      lastDragState.value.windowWidth - (lastDragState.value.x + menuWidth)
    const distanceTop = lastDragState.value.y
    const distanceBottom =
      lastDragState.value.windowHeight - (lastDragState.value.y + menuHeight)

    // Find the smallest distance to determine which edge to anchor to
    const distances = [
      { edge: 'left', distance: distanceLeft },
      { edge: 'right', distance: distanceRight },
      { edge: 'top', distance: distanceTop },
      { edge: 'bottom', distance: distanceBottom },
    ]
    const closestEdge = distances.reduce((min, curr) =>
      curr.distance < min.distance ? curr : min,
    )

    // Calculate vertical position as a percentage of screen height
    const verticalRatio =
      lastDragState.value.y / lastDragState.value.windowHeight
    const horizontalRatio =
      lastDragState.value.x / lastDragState.value.windowWidth

    // Apply positioning based on closest edge
    if (closestEdge.edge === 'left') {
      x.value = closestEdge.distance // Maintain exact distance from left
      y.value = verticalRatio * screenHeight
    } else if (closestEdge.edge === 'right') {
      x.value = screenWidth - menuWidth - closestEdge.distance // Maintain exact distance from right
      y.value = verticalRatio * screenHeight
    } else if (closestEdge.edge === 'top') {
      x.value = horizontalRatio * screenWidth
      y.value = closestEdge.distance // Maintain exact distance from top
    } else {
      // bottom
      x.value = horizontalRatio * screenWidth
      y.value = screenHeight - menuHeight - closestEdge.distance // Maintain exact distance from bottom
    }

    // Ensure the menu stays within the screen bounds
    x.value = clamp(x.value, 0, screenWidth - menuWidth)
    y.value = clamp(y.value, 0, screenHeight - menuHeight)
  }
}

useEventListener(window, 'resize', adjustMenuPosition)

function keepFloatingPanelOnScreen() {
  const panel = panelRef.value
  if (!panel || isDocked.value) return
  x.value = clamp(x.value, 0, window.innerWidth - panel.offsetWidth)
  y.value = clamp(y.value, 0, window.innerHeight - panel.offsetHeight)
}

useResizeObserver(panelRef, keepFloatingPanelOnScreen)

// Drop zone state
const isMouseOverDropZone = ref(false)

// Mouse event handlers for self-contained drop zone
const onMouseEnterDropZone = () => {
  if (isDragging.value) {
    isMouseOverDropZone.value = true
  }
}

const onMouseLeaveDropZone = () => {
  if (isDragging.value) {
    isMouseOverDropZone.value = false
  }
}

const inlineProgressTarget = computed(() => {
  if (
    !visible.value ||
    !isQueuePanelV2Enabled.value ||
    !isRunProgressBarEnabled.value
  ) {
    return null
  }
  if (isDocked.value) return dockedProgressContainer ?? null
  return panelRef.value
})
const shouldHideInlineProgress = computed(
  () => !isQueuePanelV2Enabled.value && queueOverlayExpanded,
)
watch(
  panelRef,
  (target) => {
    emit('update:progressTarget', target)
  },
  { immediate: true },
)

// Handle drag state changes
watch(isDragging, (dragging) => {
  if (dragging) {
    // Starting to drag - undock if docked
    if (isDocked.value) {
      isDocked.value = false
    }
  } else {
    // Stopped dragging - dock if mouse is over drop zone
    if (isMouseOverDropZone.value) {
      isDocked.value = true
    }
    // Reset drop zone state
    isMouseOverDropZone.value = false
  }
})
</script>
