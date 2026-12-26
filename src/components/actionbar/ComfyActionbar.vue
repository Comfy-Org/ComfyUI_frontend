<template>
  <div
    :class="
      cn(
        'flex h-full items-center group-data-narrow/docked-actionbar:max-w-full group-data-narrow/docked-actionbar:min-w-0',
        !isDocked && '-ml-2',
      )
    "
  >
    <Teleport to="body">
      <div
        v-if="isDragging && !isDocked"
        ref="dropZoneRef"
        data-testid="actionbar-dock-zone"
        :class="
          cn(
            'pointer-events-none fixed inset-x-0 top-0 z-50 flex h-(--workflow-tabs-height) items-center justify-center border-b-2 border-dashed border-primary/70 bg-background/95 text-xs font-medium text-primary shadow-md transition-colors',
            isOverDropZone && 'bg-primary/15',
          )
        "
      >
        {{ t('actionbar.dockToTop') }}
      </div>
    </Teleport>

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
        <div
          ref="dragHandleRef"
          class="drag-handle relative flex h-8 w-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground group-data-narrow/docked-actionbar:order-last after:absolute after:-inset-1.5 after:content-[''] hover:bg-muted"
          :class="isDragging && 'cursor-grabbing'"
          aria-hidden="true"
        >
          <i class="icon-[lucide--grip-vertical]" aria-hidden="true" />
        </div>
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
const dragPointer = ref<{ x: number; y: number } | null>(null)
const dragStartPointer = ref<{ x: number; y: number } | null>(null)
const hasDragged = ref(false)
const dropZoneRef = ref<HTMLElement | null>(null)
const isOverDropZone = ref(false)
const DOCK_ZONE_TOLERANCE_PX = 16
const DRAG_THRESHOLD_PX = 6
const { x, y, style, isDragging } = useDraggable(panelRef, {
  initialValue: { x: 0, y: 0 },
  handle: dragHandleRef,
  containerElement: document.body,
  onStart: (_position, event) => {
    dragStartPointer.value = { x: event.clientX, y: event.clientY }
    dragPointer.value = null
    hasDragged.value = false
  },
  onMove: (_position, event) => {
    const start = dragStartPointer.value
    if (!start) return
    if (
      !hasDragged.value &&
      Math.hypot(event.clientX - start.x, event.clientY - start.y) <
        DRAG_THRESHOLD_PX
    )
      return
    hasDragged.value = true
    dragPointer.value = { x: event.clientX, y: event.clientY }
    updateDropTarget()
  },
})

watchDebounced(
  [x, y],
  ([newX, newY]) => {
    storedPosition.value = { x: newX, y: newY }
  },
  { debounce: 300 },
)

function phoneBottomClearance(screenHeight: number) {
  const toolbar = document.querySelector<HTMLElement>(
    '#graph-canvas-panel [role="toolbar"]',
  )
  const toolbarTop = toolbar?.getBoundingClientRect().top
  if (
    toolbarTop === undefined ||
    toolbarTop <= 0 ||
    toolbarTop > screenHeight
  ) {
    return 72
  }
  return Math.max(10, screenHeight - toolbarTop + 16)
}

function isPhoneWidth() {
  return window.matchMedia('(max-width: 639px)').matches
}

function maxFloatingY(panel: HTMLElement, screenHeight: number) {
  const clearance = isPhoneWidth() ? phoneBottomClearance(screenHeight) : 0
  return Math.max(0, screenHeight - clearance - panel.offsetHeight)
}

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

    if (storedPosition.value.x !== 0 || storedPosition.value.y !== 0) {
      x.value = clamp(storedPosition.value.x, 0, screenWidth - menuWidth)
      y.value = clamp(
        storedPosition.value.y,
        0,
        maxFloatingY(panel, screenHeight),
      )
      captureLastDragState()
      return
    }

    if (x.value === 0 && y.value === 0) {
      x.value = clamp((screenWidth - menuWidth) / 2, 0, screenWidth - menuWidth)
      const bottomClearance = isPhoneWidth()
        ? phoneBottomClearance(screenHeight)
        : 10
      y.value = clamp(
        screenHeight - menuHeight - bottomClearance,
        0,
        maxFloatingY(panel, screenHeight),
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
    const maxY = isPhoneWidth()
      ? maxFloatingY(panel, screenHeight)
      : Math.max(0, screenHeight - menuHeight)
    y.value = clamp(y.value, 0, maxY)
  }
}

useEventListener(window, 'resize', adjustMenuPosition)

function keepFloatingPanelOnScreen() {
  const panel = panelRef.value
  if (!panel || isDocked.value) return
  x.value = clamp(
    x.value,
    0,
    Math.max(0, window.innerWidth - panel.offsetWidth),
  )
  const maxY = isPhoneWidth()
    ? maxFloatingY(panel, window.innerHeight)
    : Math.max(0, window.innerHeight - panel.offsetHeight)
  y.value = clamp(y.value, 0, maxY)
}

useResizeObserver(panelRef, keepFloatingPanelOnScreen)

function updateDropTarget() {
  if (!isDragging.value || isDocked.value || !hasDragged.value) {
    isOverDropZone.value = false
    return
  }
  const pointer = dragPointer.value
  const zoneRect = dropZoneRef.value?.getBoundingClientRect()
  const bandTop = zoneRect?.top ?? 0
  const bandBottom = (zoneRect?.bottom ?? 48) + DOCK_ZONE_TOLERANCE_PX
  const pointerInBand =
    pointer != null && pointer.y >= bandTop && pointer.y <= bandBottom
  const panelBottom = y.value + (panelRef.value?.offsetHeight ?? 0)
  const panelInBand = y.value <= bandBottom && panelBottom >= bandTop
  isOverDropZone.value = pointerInBand || panelInBand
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

watch(isDragging, async (dragging) => {
  if (dragging) {
    if (isDocked.value) {
      isDocked.value = false
    }
    await nextTick()
    updateDropTarget()
  } else {
    if (isOverDropZone.value && hasDragged.value) {
      isDocked.value = true
    }
    isOverDropZone.value = false
    dragPointer.value = null
    dragStartPointer.value = null
    hasDragged.value = false
  }
})

watch([x, y], () => {
  if (!isDocked.value) keepFloatingPanelOnScreen()
  updateDropTarget()
})
</script>
