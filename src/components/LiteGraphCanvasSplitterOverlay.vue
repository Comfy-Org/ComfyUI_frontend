<template>
  <div
    class="pointer-events-none absolute top-0 left-0 isolate flex size-full flex-col"
  >
    <slot name="workflow-tabs" />

    <div class="pointer-events-none flex min-h-0 flex-1 overflow-hidden">
      <template v-for="section in overlaySections" :key="section">
        <div v-if="section === 'rail'" class="side-toolbar-container">
          <slot name="side-toolbar" />
        </div>

        <div
          v-else
          :ref="setMainSplitterRef"
          class="pointer-events-none min-w-0 flex-1 overflow-hidden"
        >
          <SplitterGroup
            class="pointer-events-none border-none bg-transparent"
            @keydown.capture="onResizeStart"
            @keyup="onResizeEnd"
            @focusout="onResizeEnd"
            @layout="saveMainSplitterLayout"
          >
            <SplitterPanel
              v-if="firstPanelMounted"
              v-show="firstPanelRendered"
              id="first-side-panel"
              :key="isSelectMode ? mainSplitterStateKey : 'first-side-panel'"
              :ref="setFirstPanelRef"
              :order="1"
              :class="
                sidebarLocation === 'left'
                  ? 'side-bar-panel pointer-events-auto bg-background focus-visible:outline-hidden'
                  : cn(
                      'focus-visible:outline-hidden',
                      floatPropertiesPanel
                        ? 'pointer-events-none p-2'
                        : 'pointer-events-auto bg-background',
                    )
              "
              :min-size="
                sidebarLocation === 'left'
                  ? sidebarMinSize
                  : isSelectMode
                    ? BUILDER_MIN_SIZE
                    : propertiesMinSize
              "
              :default-size="firstPanelDefaultSize"
              :role="sidebarLocation === 'left' ? 'complementary' : undefined"
              :aria-label="
                sidebarLocation === 'left'
                  ? t('sideToolbar.sidebar')
                  : undefined
              "
            >
              <slot
                v-if="sidebarLocation === 'left' && sidebarPanelVisible"
                name="side-bar-panel"
              />
              <slot
                v-else-if="sidebarLocation === 'right'"
                name="right-side-panel"
              />
            </SplitterPanel>
            <SplitterResizeHandle
              v-if="firstPanelMounted"
              :disabled="!firstPanelRendered"
              :tabindex="firstPanelRendered ? 0 : -1"
              :class="
                cn(
                  'pointer-events-auto',
                  !firstPanelRendered && 'hidden',
                  sidebarLocation === 'left' && 'bg-border/50',
                  sidebarLocation === 'right' &&
                    floatPropertiesPanel &&
                    'bg-transparent',
                )
              "
              @dragging="onResizeDragging($event, 'first-side-panel')"
            />

            <SplitterPanel
              id="main-panel"
              :order="2"
              :min-size="centerMinSize"
              :default-size="centerPanelDefaultSize"
              class="flex"
            >
              <template v-for="section in mainPanelSections" :key="section">
                <div
                  v-if="section === 'workspace'"
                  class="flex min-w-0 flex-1 flex-col overflow-hidden"
                >
                  <div
                    :class="
                      cn(
                        !graphMeetsAgentOnLeft && 'ml-(--comfy-canvas-gutter)',
                        !graphMeetsAgentOnRight && 'mr-(--comfy-canvas-gutter)',
                      )
                    "
                  >
                    <slot name="topmenu" :sidebar-panel-visible />
                  </div>

                  <SplitterGroup
                    data-testid="graph-canvas-gutter"
                    :class="
                      cn(
                        'pointer-events-none mb-(--comfy-canvas-gutter) h-auto flex-1 border-none bg-transparent',
                        !graphMeetsAgentOnLeft && 'ml-(--comfy-canvas-gutter)',
                        !graphMeetsAgentOnRight && 'mr-(--comfy-canvas-gutter)',
                      )
                    "
                    direction="vertical"
                    style="width: auto"
                    @layout="saveBottomPanelLayout"
                  >
                    <SplitterPanel
                      id="graph-canvas-panel"
                      :order="1"
                      :default-size="bottomPanelDefaultSizes[0]"
                      class="graph-canvas-panel relative overflow-visible [anchor-name:--graph-canvas-panel]"
                    >
                      <slot name="graph-canvas-panel" />
                    </SplitterPanel>
                    <SplitterResizeHandle
                      :disabled="!bottomPanelRendered"
                      :tabindex="bottomPanelRendered ? 0 : -1"
                      :class="
                        cn(
                          'pointer-events-auto translate-y-1 rounded-t-lg',
                          (isPhoneLayout || !bottomPanelRendered) && 'hidden',
                        )
                      "
                      @dragging="!$event && flushLayouts()"
                    />
                    <SplitterPanel
                      v-show="bottomPanelRendered"
                      id="bottom-panel"
                      :ref="setBottomPanelRef"
                      :order="2"
                      :default-size="bottomPanelDefaultSizes[1]"
                      :class="
                        cn(
                          'bottom-panel pointer-events-auto max-w-full overflow-x-auto rounded-lg border bg-background focus-visible:outline-hidden',
                          isPhoneLayout &&
                            'fixed inset-0 z-overlay h-dvh rounded-none border-0',
                        )
                      "
                    >
                      <slot name="bottom-panel" />
                    </SplitterPanel>
                  </SplitterGroup>
                </div>

                <slot
                  v-else
                  name="agent-panel"
                  :has-opaque-neighbor="false"
                  :dock-side="agentDockSide"
                />
              </template>
            </SplitterPanel>

            <SplitterResizeHandle
              v-if="lastPanelMounted"
              :disabled="!lastPanelRendered"
              :tabindex="lastPanelRendered ? 0 : -1"
              :class="
                cn(
                  'pointer-events-auto',
                  !lastPanelRendered && 'hidden',
                  sidebarLocation === 'right' && 'bg-border/50',
                  sidebarLocation === 'left' &&
                    floatPropertiesPanel &&
                    'bg-transparent',
                )
              "
              @dragging="onResizeDragging($event, 'last-side-panel')"
            />
            <SplitterPanel
              v-if="lastPanelMounted"
              v-show="lastPanelRendered"
              id="last-side-panel"
              :key="isSelectMode ? mainSplitterStateKey : 'last-side-panel'"
              :ref="setLastPanelRef"
              :order="3"
              :class="
                sidebarLocation === 'right'
                  ? 'side-bar-panel pointer-events-auto bg-background focus-visible:outline-hidden'
                  : cn(
                      'focus-visible:outline-hidden',
                      floatPropertiesPanel
                        ? 'pointer-events-none p-2'
                        : 'pointer-events-auto bg-background',
                    )
              "
              :min-size="
                sidebarLocation === 'right'
                  ? sidebarMinSize
                  : isSelectMode
                    ? BUILDER_MIN_SIZE
                    : propertiesMinSize
              "
              :default-size="lastPanelDefaultSize"
              :role="sidebarLocation === 'right' ? 'complementary' : undefined"
              :aria-label="
                sidebarLocation === 'right'
                  ? t('sideToolbar.sidebar')
                  : undefined
              "
            >
              <slot v-if="sidebarLocation === 'left'" name="right-side-panel" />
              <slot
                v-else-if="sidebarLocation === 'right' && sidebarPanelVisible"
                name="side-bar-panel"
              />
            </SplitterPanel>
          </SplitterGroup>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import SplitterGroup from '@comfyorg/design-system/splitter/SplitterGroup'
import SplitterPanel from '@comfyorg/design-system/splitter/SplitterPanel'
import SplitterResizeHandle from '@comfyorg/design-system/splitter/SplitterResizeHandle'
import { cn } from '@comfyorg/tailwind-utils'
import {
  useElementSize,
  useMediaQuery,
} from '@vueuse/core'
import { debounce } from 'es-toolkit/compat'
import { storeToRefs } from 'pinia'
import type { ComponentPublicInstance } from 'vue'
import {
  computed,
  nextTick,
  onBeforeUnmount,
  ref,
  shallowRef,
  watch,
  watchEffect,
} from 'vue'
import { useI18n } from 'vue-i18n'

import { safeLocalStorage } from '@/base/storage/safeStorage'
import { useAppMode } from '@/composables/useAppMode'
import { usePanelSizing } from '@/composables/usePanelSizing'
import {
  BUILDER_MIN_SIZE,
  CENTER_PANEL_MIN_WIDTH,
  CENTER_PANEL_SIZE,
  PROPERTIES_PANEL_MIN_WIDTH,
  SIDEBAR_MIN_SIZE,
  SIDEBAR_MIN_WIDTH,
  SIDE_PANEL_SIZE,
  SIDE_TOOLBAR_WIDTH,
  PROMPT_PANEL_WIDTH,
} from '@/constants/splitterConstants'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useStartScreenSidePanel } from '@/renderer/extensions/newTabStart/useStartScreenSidePanel'
import { usePropertiesPanelStore } from '@/renderer/extensions/propertiesPanel/propertiesPanelStore'
import { usePromptPanelStore } from '@/renderer/extensions/textEditor/promptPanelStore'
import { useBottomPanelStore } from '@/stores/workspace/bottomPanelStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import {
  loadSplitterSizes,
  saveSplitterSizes,
} from '@/utils/splitterPersistence'
import { savedPanelPercent } from '@/utils/splitterWidthUtil'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

const workspaceStore = useWorkspaceStore()
const settingStore = useSettingStore()
const propertiesPanelStore = usePropertiesPanelStore()
const sidebarTabStore = useSidebarTabStore()
const agentPanelStore = useAgentPanelStore()
const { t } = useI18n()
const sidebarLocation = computed<'left' | 'right'>(() =>
  settingStore.get('Comfy.Sidebar.Location'),
)

const unifiedWidth = computed(() =>
  settingStore.get('Comfy.Sidebar.UnifiedWidth'),
)

const { focusMode } = storeToRefs(workspaceStore)
const { isPickingNodes: agentNodeSelectionActive, linearMode } =
  storeToRefs(useCanvasStore())

const { isSelectMode, isBuilderMode } = useAppMode()
const { activeSidebarTabId, activeSidebarTab } = storeToRefs(sidebarTabStore)
const { bottomPanelVisible } = storeToRefs(useBottomPanelStore())
const { isOpen: propertiesPanelVisible } = storeToRefs(propertiesPanelStore)
const { isVisible: agentPanelOpen } = storeToRefs(agentPanelStore)
const { hidden: startScreenHidesPanel } = useStartScreenSidePanel({
  panelOpen: propertiesPanelVisible,
  panelElementId: () =>
    sidebarLocation.value === 'left' ? 'last-side-panel' : 'first-side-panel',
})
const oppositeSidePanelVisible = computed(
  () =>
    (propertiesPanelVisible.value && !startScreenHidesPanel.value) ||
    isSelectMode.value,
)

const agentDockSide = computed<'left' | 'right'>(() =>
  sidebarLocation.value === 'right' ? 'left' : 'right',
)

const overlaySections = computed(() =>
  sidebarLocation.value === 'right'
    ? (['splitter', 'rail'] as const)
    : (['rail', 'splitter'] as const),
)

const mainPanelSections = computed(() =>
  sidebarLocation.value === 'right'
    ? (['agent', 'workspace'] as const)
    : (['workspace', 'agent'] as const),
)

const agentPanelDocked = computed(
  () =>
    agentPanelOpen.value &&
    !agentPanelStore.isOverlay &&
    !focusMode.value &&
    !linearMode.value,
)

const dockedAgentWidth = computed(() =>
  agentPanelDocked.value ? agentPanelStore.width : 0,
)

const graphMeetsAgentOnLeft = computed(
  () => agentPanelDocked.value && agentDockSide.value === 'left',
)
const graphMeetsAgentOnRight = computed(
  () => agentPanelDocked.value && agentDockSide.value === 'right',
)

const sidebarPanelVisible = computed(
  () => activeSidebarTab.value !== null && !isBuilderMode.value,
)

const promptPanelStore = usePromptPanelStore()
watchEffect(() => {
  promptPanelStore.isPanelHidden =
    focusMode.value || agentNodeSelectionActive.value
})
const floatPropertiesPanel = computed(
  () => promptPanelStore.isActive && !isBuilderMode.value,
)
const showsPromptPanel = computed(
  () => promptPanelStore.isPromptViewShown && !isBuilderMode.value,
)

const sidebarPanelRendered = computed(
  () =>
    sidebarPanelVisible.value &&
    !focusMode.value &&
    !agentNodeSelectionActive.value,
)
const oppositeSidePanelRendered = computed(
  () =>
    oppositeSidePanelVisible.value &&
    !focusMode.value &&
    !agentNodeSelectionActive.value,
)

watchEffect(() => {
  if (linearMode.value) return
  const toolbarWidth = isBuilderMode.value ? 0 : SIDE_TOOLBAR_WIDTH
  const sidebarReserved = sidebarPanelRendered.value ? SIDEBAR_MIN_WIDTH + 1 : 0
  const oppositeReserved = oppositeSidePanelRendered.value
    ? PROPERTIES_PANEL_MIN_WIDTH + 1
    : 0
  agentPanelStore.setReservedWorkspaceWidth(
    toolbarWidth + sidebarReserved + oppositeReserved,
  )
})

const firstPanelVisible = computed(
  () => sidebarLocation.value === 'left' || oppositeSidePanelVisible.value,
)
const lastPanelVisible = computed(
  () => sidebarLocation.value === 'right' || oppositeSidePanelVisible.value,
)
const firstPanelMounted = computed(
  () =>
    firstPanelVisible.value &&
    (sidebarLocation.value === 'right' || sidebarPanelVisible.value),
)
const lastPanelMounted = computed(
  () =>
    lastPanelVisible.value &&
    (sidebarLocation.value === 'left' || sidebarPanelVisible.value),
)
const firstPanelRendered = computed(
  () =>
    firstPanelMounted.value &&
    !focusMode.value &&
    !agentNodeSelectionActive.value,
)
const lastPanelRendered = computed(
  () =>
    lastPanelMounted.value &&
    !focusMode.value &&
    !agentNodeSelectionActive.value,
)
const bottomPanelRendered = computed(
  () =>
    bottomPanelVisible.value &&
    !focusMode.value &&
    !agentNodeSelectionActive.value,
)
const isPhoneLayout = useMediaQuery(
  '(max-width: 639px), (max-height: 500px) and (pointer: coarse)',
)
const bottomPanelRef = ref<HTMLElement | null>(null)
const setBottomPanelRef = (value: TemplateRefValue) => {
  const element =
    value instanceof HTMLElement
      ? value
      : value && '$el' in value
        ? value.$el
        : null
  bottomPanelRef.value = element instanceof HTMLElement ? element : null
}
const BOTTOM_PANEL_FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
let bottomPanelReturnFocus: HTMLElement | null = null
let bottomPanelFullscreenOpen = false

function bottomPanelFocusableElements(panel: HTMLElement): HTMLElement[] {
  return Array.from(
    panel.querySelectorAll<HTMLElement>(BOTTOM_PANEL_FOCUSABLE),
  ).filter((element) => !element.hasAttribute('inert'))
}

function focusBottomPanel(panel: HTMLElement) {
  const first = bottomPanelFocusableElements(panel)[0]
  if (first) {
    first.focus()
    return
  }
  if (!panel.hasAttribute('tabindex')) panel.tabIndex = -1
  panel.focus()
}

function onBottomPanelKeydown(event: KeyboardEvent) {
  const panel = bottomPanelRef.value
  if (!panel || !isPhoneLayout.value || event.key !== 'Tab') return
  const focusable = bottomPanelFocusableElements(panel)
  if (focusable.length === 0) {
    event.preventDefault()
    focusBottomPanel(panel)
    return
  }
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  const active = document.activeElement
  if (event.shiftKey) {
    if (active === first || !panel.contains(active)) {
      event.preventDefault()
      last.focus()
    }
  } else if (active === last || !panel.contains(active)) {
    event.preventDefault()
    first.focus()
  }
}

watch([bottomPanelRendered, isPhoneLayout], async ([open, phone]) => {
  const fullscreenOpen = open && phone
  if (fullscreenOpen && !bottomPanelFullscreenOpen) {
    bottomPanelReturnFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    bottomPanelFullscreenOpen = true
    await nextTick()
    const panel = bottomPanelRef.value
    if (panel && bottomPanelRendered.value && isPhoneLayout.value) {
      panel.addEventListener('keydown', onBottomPanelKeydown)
      focusBottomPanel(panel)
    }
  } else if (!fullscreenOpen && bottomPanelFullscreenOpen) {
    bottomPanelFullscreenOpen = false
    bottomPanelRef.value?.removeEventListener('keydown', onBottomPanelKeydown)
    const target = bottomPanelReturnFocus
    bottomPanelReturnFocus = null
    if (target?.isConnected) target.focus()
  }
})
onBeforeUnmount(() => {
  bottomPanelRef.value?.removeEventListener('keydown', onBottomPanelKeydown)
})

const bothSidePanelsVisible = computed(
  () =>
    !focusMode.value &&
    sidebarPanelVisible.value &&
    oppositeSidePanelVisible.value,
)

type TemplateRefValue = Element | ComponentPublicInstance | null

const mainSplitterRef = ref<HTMLElement | null>(null)
const setMainSplitterRef = (value: TemplateRefValue) => {
  mainSplitterRef.value = value instanceof HTMLElement ? value : null
}
const { width: mainSplitterWidth } = useElementSize(mainSplitterRef)
const availableSplitterWidth = computed(() =>
  Math.max(
    0,
    mainSplitterWidth.value -
      Number(firstPanelRendered.value) -
      Number(lastPanelRendered.value),
  ),
)
const oppositePanelMinPx = computed(() =>
  isSelectMode.value
    ? (BUILDER_MIN_SIZE / 100) * availableSplitterWidth.value
    : PROPERTIES_PANEL_MIN_WIDTH,
)
const firstMinWidth = computed(() =>
  firstPanelRendered.value
    ? sidebarLocation.value === 'left'
      ? SIDEBAR_MIN_WIDTH
      : oppositePanelMinPx.value
    : 0,
)
const lastMinWidth = computed(() =>
  lastPanelRendered.value
    ? sidebarLocation.value === 'right'
      ? SIDEBAR_MIN_WIDTH
      : oppositePanelMinPx.value
    : 0,
)
const desiredCenterMinWidth = computed(
  () =>
    (isSelectMode.value ? 0 : CENTER_PANEL_MIN_WIDTH) + dockedAgentWidth.value,
)
const sideMinScale = computed(() => {
  const sideMinTotal = firstMinWidth.value + lastMinWidth.value
  if (sideMinTotal <= 0 || availableSplitterWidth.value <= 0) return 1
  const remainingForSides = Math.max(
    0,
    availableSplitterWidth.value - desiredCenterMinWidth.value,
  )
  return Math.min(1, remainingForSides / sideMinTotal)
})
const effectiveSidebarMinWidth = computed(
  () => SIDEBAR_MIN_WIDTH * sideMinScale.value,
)
const effectivePropertiesMinWidth = computed(
  () => PROPERTIES_PANEL_MIN_WIDTH * sideMinScale.value,
)
const effectiveFirstMinWidth = computed(() =>
  isSelectMode.value && sidebarLocation.value === 'right'
    ? firstMinWidth.value
    : firstMinWidth.value * sideMinScale.value,
)
const effectiveLastMinWidth = computed(() =>
  isSelectMode.value && sidebarLocation.value === 'left'
    ? lastMinWidth.value
    : lastMinWidth.value * sideMinScale.value,
)
const centerMinSize = computed(() => {
  if (availableSplitterWidth.value <= 0) return 0
  const maxCenterMinWidth = Math.max(
    0,
    availableSplitterWidth.value -
      effectiveFirstMinWidth.value -
      effectiveLastMinWidth.value,
  )
  return (
    (Math.min(desiredCenterMinWidth.value, maxCenterMinWidth) /
      availableSplitterWidth.value) *
    100
  )
})
const sidebarMinSize = computed(() =>
  availableSplitterWidth.value
    ? (effectiveSidebarMinWidth.value / availableSplitterWidth.value) * 100
    : SIDEBAR_MIN_SIZE,
)
const propertiesMinSize = computed(() =>
  availableSplitterWidth.value
    ? (effectivePropertiesMinWidth.value / availableSplitterWidth.value) * 100
    : BUILDER_MIN_SIZE,
)

const centerPanelFallbackSize = computed(() =>
  bothSidePanelsVisible.value ? 100 - 2 * SIDE_PANEL_SIZE : CENTER_PANEL_SIZE,
)

const sidebarTabKey = computed(() =>
  unifiedWidth.value
    ? 'unified-sidebar'
    : (activeSidebarTabId.value ?? 'default-sidebar'),
)

const sidebarStateKey = computed(() => {
  const base = sidebarTabKey.value
  if (sidebarLocation.value === 'left' && !oppositeSidePanelVisible.value) {
    return base
  }
  const suffix = oppositeSidePanelVisible.value ? '-with-offside' : ''
  return `${base}-${sidebarLocation.value}${suffix}`
})

const mainSplitterStateKey = computed(() =>
  isSelectMode.value
    ? sidebarLocation.value === 'left'
      ? 'builder-splitter'
      : 'builder-splitter-right'
    : sidebarStateKey.value,
)
const mainPanelCount = computed(
  () => 1 + Number(firstPanelMounted.value) + Number(lastPanelMounted.value),
)
const savedMainPanelSizes = shallowRef<number[]>()
const persistMainLayout = debounce(saveSplitterSizes, 100)
const persistBottomLayout = debounce(saveSplitterSizes, 100)

function flushLayouts() {
  persistMainLayout.flush()
  persistBottomLayout.flush()
}

onBeforeUnmount(flushLayouts)
watch(mainSplitterStateKey, () => persistMainLayout.flush(), { flush: 'sync' })
watch(
  [mainSplitterStateKey, mainPanelCount],
  ([key, count]) => {
    savedMainPanelSizes.value = loadSplitterSizes(key, count)
  },
  { immediate: true },
)
const sidebarWidthKey = computed(() => {
  const base =
    sidebarLocation.value === 'left'
      ? 'Comfy.Sidebar.LeftWidth'
      : 'Comfy.Sidebar.RightWidth'
  return unifiedWidth.value ? base : `${base}.${sidebarTabKey.value}`
})
const propertiesPanelWidthKey = computed(() =>
  showsPromptPanel.value
    ? 'Comfy.RightSidePanel.PromptPanelWidth'
    : 'Comfy.RightSidePanel.Width',
)
function defaultPanelWidth(isSidebarPanel: boolean) {
  if (!isSidebarPanel && showsPromptPanel.value) {
    return PROMPT_PANEL_WIDTH
  }
  const plainStateKey =
    sidebarLocation.value === 'left'
      ? sidebarTabKey.value
      : `${sidebarTabKey.value}-right`
  const offsideStateKey = `${sidebarTabKey.value}-${sidebarLocation.value}-with-offside`
  const stateKeys = isSidebarPanel
    ? oppositeSidePanelVisible.value
      ? [offsideStateKey, plainStateKey]
      : [plainStateKey, offsideStateKey]
    : [offsideStateKey]
  const edge =
    (sidebarLocation.value === 'left') === isSidebarPanel ? 'first' : 'last'
  const percent =
    savedPanelPercent(
      (key) => safeLocalStorage.getItem(key),
      stateKeys,
      edge,
    ) ?? SIDE_PANEL_SIZE
  return Math.max(
    isSidebarPanel ? SIDEBAR_MIN_WIDTH : PROPERTIES_PANEL_MIN_WIDTH,
    Math.round((percent / 100) * (window.innerWidth - SIDE_TOOLBAR_WIDTH)),
  )
}
const {
  panelPercentages,
  panelRefs,
  onResizeStart,
  onResizeDragging: updatePanelResize,
  onResizeEnd: savePanelWidth,
} = usePanelSizing(
  [
    {
      id: 'first-side-panel',
      storageKey: () =>
        sidebarLocation.value === 'left'
          ? sidebarWidthKey.value
          : propertiesPanelWidthKey.value,
      visible: () => firstPanelRendered.value && !isSelectMode.value,
      minWidth: () =>
        sidebarLocation.value === 'left'
          ? effectiveSidebarMinWidth.value
          : effectivePropertiesMinWidth.value,
      defaultWidth: () => defaultPanelWidth(sidebarLocation.value === 'left'),
    },
    {
      id: 'last-side-panel',
      storageKey: () =>
        sidebarLocation.value === 'right'
          ? sidebarWidthKey.value
          : propertiesPanelWidthKey.value,
      visible: () => lastPanelRendered.value && !isSelectMode.value,
      minWidth: () =>
        sidebarLocation.value === 'right'
          ? effectiveSidebarMinWidth.value
          : effectivePropertiesMinWidth.value,
      defaultWidth: () => defaultPanelWidth(sidebarLocation.value === 'right'),
    },
  ],
  availableSplitterWidth,
  () => desiredCenterMinWidth.value,
)

type SplitterPanelInstance = NonNullable<typeof panelRefs.first.value>

function isSplitterPanelInstance(
  value: unknown,
): value is SplitterPanelInstance {
  return (
    value !== null &&
    typeof value === 'object' &&
    'getSize' in value &&
    typeof value.getSize === 'function' &&
    'resize' in value &&
    typeof value.resize === 'function'
  )
}

const setFirstPanelRef = (value: TemplateRefValue) => {
  panelRefs.first.value = isSplitterPanelInstance(value) ? value : undefined
}
const setLastPanelRef = (value: TemplateRefValue) => {
  panelRefs.last.value = isSplitterPanelInstance(value) ? value : undefined
}

function onResizeEnd() {
  savePanelWidth()
  flushLayouts()
}

function onResizeDragging(dragging: boolean, panelId: string) {
  updatePanelResize(dragging, panelId)
  if (!dragging) flushLayouts()
}

const firstPanelDefaultSize = computed(() =>
  !isSelectMode.value
    ? panelPercentages.value[0]
    : (savedMainPanelSizes.value?.[0] ??
      (sidebarLocation.value === 'left'
        ? Math.max(SIDE_PANEL_SIZE, sidebarMinSize.value)
        : SIDE_PANEL_SIZE)),
)
const centerPanelDefaultSize = computed(() => {
  if (!isSelectMode.value) return panelPercentages.value[1]
  const index = firstPanelRendered.value ? 1 : 0
  return savedMainPanelSizes.value?.[index] ?? centerPanelFallbackSize.value
})
const lastPanelDefaultSize = computed(() =>
  !isSelectMode.value
    ? panelPercentages.value[2]
    : (savedMainPanelSizes.value?.[mainPanelCount.value - 1] ??
      (sidebarLocation.value === 'right'
        ? Math.max(SIDE_PANEL_SIZE, sidebarMinSize.value)
        : SIDE_PANEL_SIZE)),
)

function saveMainSplitterLayout(sizes: number[]) {
  if (!isSelectMode.value || sizes.length === 1) return
  savedMainPanelSizes.value = sizes
  persistMainLayout(mainSplitterStateKey.value, sizes)
}

const bottomPanelStateKey = 'bottom-panel-splitter'
const bottomPanelDefaultSizes = shallowRef(
  loadSplitterSizes(bottomPanelStateKey, 2) ?? [50, 50],
)

function saveBottomPanelLayout(sizes: number[]) {
  bottomPanelDefaultSizes.value = sizes
  persistBottomLayout(bottomPanelStateKey, sizes)
}
</script>
