<script setup lang="ts">
import SplitterGroup from '@comfyorg/design-system/splitter/SplitterGroup'
import SplitterPanel from '@comfyorg/design-system/splitter/SplitterPanel'
import SplitterResizeHandle from '@comfyorg/design-system/splitter/SplitterResizeHandle'
import { cn } from '@comfyorg/tailwind-utils'
import {
  breakpointsTailwind,
  useBreakpoints,
  useElementSize,
  useWindowSize,
} from '@vueuse/core'
import { storeToRefs } from 'pinia'
import type { ComponentPublicInstance, ShallowRef } from 'vue'
import { computed, shallowRef, watchEffect } from 'vue'

import AppModeToolbar from '@/components/appMode/AppModeToolbar.vue'
import AppBuilder from '@/components/builder/AppBuilder.vue'
import ExtensionSlot from '@/components/common/ExtensionSlot.vue'
import SideToolbar from '@/components/sidebar/SideToolbar.vue'
import TopbarActions from '@/components/TopbarActions.vue'
import { useAppMode } from '@/composables/useAppMode'
import { usePanelSizing } from '@/composables/usePanelSizing'
import {
  BUILDER_MIN_SIZE,
  CENTER_PANEL_MIN_WIDTH,
  SIDEBAR_MIN_SIZE,
  SIDEBAR_MIN_WIDTH,
  SIDE_PANEL_SIZE,
  SIDE_TOOLBAR_WIDTH,
} from '@/constants/splitterConstants'
import { COACH_IDS } from '@/platform/onboarding/onboardingTours'
import { vCoachmark } from '@/platform/onboarding/vCoachmark'
import { useSettingStore } from '@/platform/settings/settingStore'
import WorkflowTabs from '@/platform/workflow/management/components/tabs/WorkflowTabs.vue'
import LinearControls from '@/renderer/extensions/linearMode/LinearControls.vue'
import LinearPreview from '@/renderer/extensions/linearMode/LinearPreview.vue'
import LinearProgressBar from '@/renderer/extensions/linearMode/LinearProgressBar.vue'
import MobileDisplay from '@/renderer/extensions/linearMode/MobileDisplay.vue'
import { useAppModeStore } from '@/stores/appModeStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import { useAgentDockMount } from '@/workbench/extensions/agent/composables/useAgentDockMount'

const settingStore = useSettingStore()
const {
  docked: agentDocked,
  DockedAgentPanel,
  setMinimumWorkspaceWidth,
} = useAgentDockMount()
const workspaceStore = useWorkspaceStore()
const { isBuilderMode, isArrangeMode } = useAppMode()
const appModeStore = useAppModeStore()
const { hasOutputs } = storeToRefs(appModeStore)
const { width: windowWidth } = useWindowSize()
const centerMinWidth = computed(() =>
  agentDocked.value ? CENTER_PANEL_MIN_WIDTH : windowWidth.value * 0.2,
)

const mobileDisplay = useBreakpoints(breakpointsTailwind).smaller('md')

const activeTab = computed(() => workspaceStore.sidebarTab.activeSidebarTab)
const assetsPanelCoach = computed(() =>
  activeTab.value?.id === 'assets' ? COACH_IDS.assetsPanel : undefined,
)
const sidebarOnLeft = computed(
  () => settingStore.get('Comfy.Sidebar.Location') === 'left',
)
const agentDockSide = computed<'left' | 'right'>(() =>
  sidebarOnLeft.value ? 'right' : 'left',
)
const linearSections = computed(() =>
  sidebarOnLeft.value
    ? (['workspace', 'agent'] as const)
    : (['agent', 'workspace'] as const),
)
const workspaceSections = computed(() =>
  sidebarOnLeft.value
    ? (['rail', 'splitter'] as const)
    : (['splitter', 'rail'] as const),
)
const showLeftBuilder = computed(
  () => !sidebarOnLeft.value && isArrangeMode.value,
)
const showRightBuilder = computed(
  () => sidebarOnLeft.value && isArrangeMode.value,
)
const hasLeftPanel = computed(
  () =>
    isArrangeMode.value ||
    (sidebarOnLeft.value && activeTab.value) ||
    (!sidebarOnLeft.value && !isBuilderMode.value && hasOutputs.value),
)
const hasRightPanel = computed(
  () =>
    isArrangeMode.value ||
    (sidebarOnLeft.value && !isBuilderMode.value && hasOutputs.value) ||
    (!sidebarOnLeft.value && activeTab.value),
)
const leftPanelVisible = computed(
  () => hasLeftPanel.value && !(showRightBuilder.value && !activeTab.value),
)
const rightPanelVisible = computed(
  () => hasRightPanel.value && !(showLeftBuilder.value && !activeTab.value),
)

function sidePanelMinSize(isBuilder: boolean) {
  return Math.max(
    isBuilder ? BUILDER_MIN_SIZE : SIDEBAR_MIN_SIZE,
    availableSplitterWidth.value > 0
      ? (SIDEBAR_MIN_WIDTH / availableSplitterWidth.value) * 100
      : 0,
  )
}

type TemplateRefValue = Element | ComponentPublicInstance | null
type LinearControlsInstance = InstanceType<typeof LinearControls>

function bindElementRef(target: ShallowRef<HTMLElement | null>) {
  return (value: TemplateRefValue) => {
    target.value = value instanceof HTMLElement ? value : null
  }
}

function isLinearControlsInstance(
  value: unknown,
): value is LinearControlsInstance {
  return (
    value !== null &&
    typeof value === 'object' &&
    'runButtonClick' in value &&
    typeof value.runButtonClick === 'function' &&
    'handleDragDrop' in value &&
    typeof value.handleDragDrop === 'function'
  )
}

const workspaceRef = shallowRef<HTMLElement | null>(null)
const setWorkspaceRef = bindElementRef(workspaceRef)
const { width: workspaceWidth } = useElementSize(workspaceRef)
const availableSplitterWidth = computed(() =>
  Math.max(
    0,
    workspaceWidth.value -
      (isBuilderMode.value ? 0 : SIDE_TOOLBAR_WIDTH) -
      Number(leftPanelVisible.value) -
      Number(rightPanelVisible.value),
  ),
)
const {
  panelPercentages,
  panelRefs,
  onResizeStart,
  onResizeDragging,
  onResizeEnd,
} = usePanelSizing(
  [
    {
      id: 'linear-left-panel',
      storageKey: 'Comfy.LinearView.LeftPanelWidth',
      visible: () => Boolean(leftPanelVisible.value),
      minWidth: SIDEBAR_MIN_WIDTH,
      defaultWidth: () =>
        Math.max(
          SIDEBAR_MIN_WIDTH,
          (window.innerWidth * SIDE_PANEL_SIZE) / 100,
        ),
    },
    {
      id: 'linear-right-panel',
      storageKey: 'Comfy.LinearView.RightPanelWidth',
      visible: () => Boolean(rightPanelVisible.value),
      minWidth: SIDEBAR_MIN_WIDTH,
      defaultWidth: () =>
        Math.max(
          SIDEBAR_MIN_WIDTH,
          (window.innerWidth * SIDE_PANEL_SIZE) / 100,
        ),
    },
  ],
  availableSplitterWidth,
  () => centerMinWidth.value,
)

watchEffect(() => {
  const toolbarWidth = isBuilderMode.value ? 0 : SIDE_TOOLBAR_WIDTH
  const leftReserved = leftPanelVisible.value ? SIDEBAR_MIN_WIDTH + 1 : 0
  const rightReserved = rightPanelVisible.value ? SIDEBAR_MIN_WIDTH + 1 : 0
  const panelsWidth = toolbarWidth + leftReserved + rightReserved
  setMinimumWorkspaceWidth(
    panelsWidth + Math.ceil(windowWidth.value * 0.2),
    panelsWidth + CENTER_PANEL_MIN_WIDTH,
  )
})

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

const bottomLeftRef = shallowRef<HTMLElement | null>(null)
const bottomRightRef = shallowRef<HTMLElement | null>(null)
const setBottomLeftRef = bindElementRef(bottomLeftRef)
const setBottomRightRef = bindElementRef(bottomRightRef)

const leftLinearWorkflowRef = shallowRef<LinearControlsInstance | null>(null)
const rightLinearWorkflowRef = shallowRef<LinearControlsInstance | null>(null)
const setLeftLinearWorkflowRef = (value: TemplateRefValue) => {
  leftLinearWorkflowRef.value = isLinearControlsInstance(value) ? value : null
}
const setRightLinearWorkflowRef = (value: TemplateRefValue) => {
  rightLinearWorkflowRef.value = isLinearControlsInstance(value) ? value : null
}
const linearWorkflowRef = computed(
  () => leftLinearWorkflowRef.value ?? rightLinearWorkflowRef.value,
)

function dragDrop(e: DragEvent) {
  const { dataTransfer } = e
  if (dataTransfer) linearWorkflowRef.value?.handleDragDrop()
}
</script>
<template>
  <MobileDisplay v-if="mobileDisplay" />
  <div v-else class="absolute flex size-full flex-col">
    <div
      class="workflow-tabs-container pointer-events-auto h-(--workflow-tabs-height) w-full border-b border-border/50 shadow-md"
    >
      <WorkflowTabs>
        <template #actions>
          <TopbarActions />
        </template>
      </WorkflowTabs>
    </div>
    <div class="flex min-h-0 flex-1 bg-secondary">
      <template v-for="section in linearSections" :key="section">
        <div
          v-if="section === 'workspace'"
          :ref="setWorkspaceRef"
          data-testid="linear-workspace-column"
          class="flex min-w-0 flex-1 overflow-hidden"
        >
          <template
            v-for="workspaceSection in workspaceSections"
            :key="workspaceSection"
          >
            <SideToolbar
              v-if="workspaceSection === 'rail' && !isBuilderMode"
              :visible-tab-ids="['assets', 'apps']"
              force-connected
              hide-workspace-toggles
            />
            <SplitterGroup
              v-else-if="workspaceSection === 'splitter'"
              class="h-full flex-1 border-none bg-secondary"
              @keydown.capture="onResizeStart"
              @keyup="onResizeEnd"
              @focusout="onResizeEnd"
            >
              <SplitterPanel
                v-if="leftPanelVisible"
                id="linear-left-panel"
                :ref="setFirstPanelRef"
                data-testid="linear-left-panel"
                :order="1"
                :default-size="panelPercentages[0]"
                :min-size="sidePanelMinSize(showLeftBuilder)"
                class="arrange-panel min-w-78 overflow-hidden bg-background outline-none"
              >
                <AppBuilder v-if="showLeftBuilder" />
                <div
                  v-else-if="sidebarOnLeft && activeTab"
                  v-coachmark="assetsPanelCoach"
                  class="size-full overflow-x-hidden border-r border-border/50"
                >
                  <ExtensionSlot :extension="activeTab" />
                </div>
                <LinearControls
                  v-else-if="!isArrangeMode"
                  :ref="setLeftLinearWorkflowRef"
                  :toast-to="bottomLeftRef ?? undefined"
                />
              </SplitterPanel>
              <SplitterResizeHandle
                v-if="leftPanelVisible"
                @dragging="onResizeDragging($event, 'linear-left-panel')"
              />
              <SplitterPanel
                id="linearCenterPanel"
                v-coachmark="COACH_IDS.outputs"
                :order="2"
                data-testid="linear-center-panel"
                :default-size="panelPercentages[1]"
                :min-size="
                  availableSplitterWidth > 0
                    ? ((agentDocked
                        ? CENTER_PANEL_MIN_WIDTH
                        : workspaceWidth * 0.2) /
                        availableSplitterWidth) *
                      100
                    : 0
                "
                :class="
                  cn(
                    'relative flex flex-col gap-4 text-muted-foreground outline-none',
                    agentDocked ? 'min-w-40' : 'min-w-[20vw]',
                  )
                "
                @drop="dragDrop"
              >
                <LinearProgressBar
                  data-testid="linear-header-progress-bar"
                  class="absolute top-0 left-0 z-21 h-1 w-[calc(100%+16px)]"
                />
                <LinearPreview
                  :run-button-click="linearWorkflowRef?.runButtonClick"
                />
                <div class="absolute top-2 left-2 z-21">
                  <AppModeToolbar v-if="!isBuilderMode" />
                </div>
                <div
                  :ref="setBottomLeftRef"
                  class="absolute bottom-7 left-4 z-20"
                />
                <div
                  :ref="setBottomRightRef"
                  class="absolute right-4 bottom-7 z-20"
                />
              </SplitterPanel>
              <SplitterResizeHandle
                v-if="rightPanelVisible"
                @dragging="onResizeDragging($event, 'linear-right-panel')"
              />
              <SplitterPanel
                v-if="rightPanelVisible"
                id="linear-right-panel"
                :ref="setLastPanelRef"
                data-testid="linear-right-panel"
                :order="3"
                :default-size="panelPercentages[2]"
                :min-size="sidePanelMinSize(showRightBuilder)"
                class="arrange-panel min-w-78 overflow-hidden bg-background outline-none"
              >
                <AppBuilder v-if="showRightBuilder" />
                <LinearControls
                  v-else-if="sidebarOnLeft && !isArrangeMode"
                  :ref="setRightLinearWorkflowRef"
                  :toast-to="bottomRightRef ?? undefined"
                />
                <div
                  v-else-if="activeTab"
                  v-coachmark="assetsPanelCoach"
                  class="h-full overflow-x-hidden border-l border-border/50"
                >
                  <ExtensionSlot :extension="activeTab" />
                </div>
              </SplitterPanel>
            </SplitterGroup>
          </template>
        </div>
        <component
          :is="DockedAgentPanel"
          v-else-if="agentDocked"
          :dock-side="agentDockSide"
          :has-opaque-neighbor="true"
        />
      </template>
    </div>
  </div>
</template>
