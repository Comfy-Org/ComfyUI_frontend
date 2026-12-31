<template>
  <nav
    ref="sideToolbarRef"
    data-testid="side-toolbar"
    :inert="isHidden"
    :aria-hidden="isHidden"
    :class="
      cn(
        'side-tool-bar-container flex h-full flex-col items-center bg-transparent transition-[max-width,opacity,transform] duration-300 ease-in-out',
        {
          'small-sidebar': isSmall,
          'connected-sidebar pointer-events-auto': isConnected,
          'floating-sidebar py-(--comfy-canvas-gutter)': !isConnected,
          'ml-(--comfy-canvas-gutter)':
            !isConnected && !isHidden && sidebarLocation === 'left',
          'mr-(--comfy-canvas-gutter)':
            !isConnected && !isHidden && sidebarLocation === 'right',
          'overflowing-sidebar': isOverflowing,
          'overflow-hidden border-r border-border/50 shadow-md': isConnected,
          'pointer-events-none overflow-hidden opacity-0': isHidden,
          '-translate-x-8': isHidden && sidebarLocation === 'left',
          'translate-x-8': isHidden && sidebarLocation === 'right',
        },
      )
    "
    :style="{ maxWidth: isHidden ? '0px' : 'var(--sidebar-width)' }"
  >
    <div
      :class="
        isOverflowing
          ? 'side-tool-bar-container overflow-y-auto'
          : 'flex h-full flex-col'
      "
    >
      <div
        ref="topToolbarRef"
        data-testid="sidebar-top-group"
        :class="groupClasses"
      >
        <ComfyMenuButton v-if="!hideMenuButton" />
        <SidebarExtensionTabButton
          v-for="tab in topTabs"
          :key="tab.id"
          :tab
          :tooltip-suffix="getTabTooltipSuffix(tab)"
          :is-small
          :selected="tab.id === selectedTab?.id"
          @click="onTabClick(tab)"
        />
        <SidebarTemplatesButton />
      </div>

      <div
        ref="bottomToolbarRef"
        data-testid="sidebar-bottom-group"
        :class="cn('mt-auto', groupClasses)"
      >
        <SidebarLogoutIcon v-if="userStore.isMultiUserServer" :is-small />
        <SidebarHelpCenterIcon :is-small :is-visible="!isHidden" />
        <SidebarExtensionTabButton
          v-for="tab in bottomTabs"
          :key="tab.id"
          :tab
          :tooltip-suffix="getTabTooltipSuffix(tab)"
          :is-small
          :selected="tab.id === selectedTab?.id"
          @click="onTabClick(tab)"
        />
        <SidebarBottomPanelToggleButton
          v-if="!isCloud && !hideWorkspaceToggles"
          :is-small
        />
        <SidebarShortcutsToggleButton v-if="!hideWorkspaceToggles" :is-small />
        <SidebarSettingsButton :is-small />
        <CurrentUserButton
          v-if="showProfileButton"
          :show-arrow="false"
          :side="profileSide"
          class="flex w-full shrink-0 justify-center pb-1"
        />
        <LoginButton
          v-else-if="showLoginButton"
          :side="profileSide"
          class="mb-1 shrink-0"
        />
      </div>
    </div>
    <HelpCenterPopups :is-small />
    <Suspense v-if="NightlySurveyController">
      <component :is="NightlySurveyController" />
    </Suspense>
  </nav>
</template>

<script setup lang="ts">
import { useKeybindingStore } from '@comfyorg/keybindings/keybindingStore'
import { cn } from '@comfyorg/tailwind-utils'
import { useTelemetry } from '@comfyorg/telemetry'
import { useResizeObserver } from '@vueuse/core'
import { debounce } from 'es-toolkit/compat'
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue'
import { useI18n } from 'vue-i18n'

import HelpCenterPopups from '@/components/helpcenter/HelpCenterPopups.vue'
import ComfyMenuButton from '@/components/sidebar/ComfyMenuButton.vue'
import SidebarBottomPanelToggleButton from '@/components/sidebar/SidebarBottomPanelToggleButton.vue'
import SidebarSettingsButton from '@/components/sidebar/SidebarSettingsButton.vue'
import SidebarShortcutsToggleButton from '@/components/sidebar/SidebarShortcutsToggleButton.vue'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import CurrentUserButton from '@/platform/account/components/CurrentUserButton.vue'
import LoginButton from '@/platform/auth/components/LoginButton.vue'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { isCloud, isDesktop, isNightly } from '@/platform/distribution/types'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import SidebarLogoutIcon from '@/platform/localUsers/SidebarLogoutIcon.vue'
import { useUserStore } from '@/platform/localUsers/userStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import type { SidebarTabExtension } from '@/types/extensionTypes'

import SidebarExtensionTabButton from './SidebarExtensionTabButton.vue'
import SidebarHelpCenterIcon from './SidebarHelpCenterIcon.vue'
import SidebarTemplatesButton from './SidebarTemplatesButton.vue'

const {
  visibleTabIds,
  forceConnected = false,
  hideWorkspaceToggles = false,
  hideMenuButton = false,
} = defineProps<{
  visibleTabIds?: string[]
  forceConnected?: boolean
  hideWorkspaceToggles?: boolean
  hideMenuButton?: boolean
}>()

const NightlySurveyController =
  isNightly && !isCloud && !isDesktop
    ? defineAsyncComponent(
        () => import('@/platform/surveys/NightlySurveyController.vue'),
      )
    : undefined

const { t } = useI18n()
const workspaceStore = useWorkspaceStore()
const settingStore = useSettingStore()
const userStore = useUserStore()
const { isLoggedIn } = useCurrentUser()
const { flags } = useFeatureFlags()
const showProfileButton = computed(
  () => flags.billingNewUxEnabled && isLoggedIn.value,
)
const showLoginButton = computed(
  () => flags.billingNewUxEnabled && !isLoggedIn.value && !isCloud,
)
const commandStore = useCommandStore()
const canvasStore = useCanvasStore()
const sideToolbarRef = ref<HTMLElement>()
const topToolbarRef = ref<HTMLElement>()
const bottomToolbarRef = ref<HTMLElement>()

const isSmall = computed(
  () => settingStore.get('Comfy.Sidebar.Size') === 'small',
)
const sidebarLocation = computed<'left' | 'right'>(() =>
  settingStore.get('Comfy.Sidebar.Location'),
)
const profileSide = computed(() =>
  sidebarLocation.value === 'left' ? 'right' : 'left',
)
const sidebarStyle = computed(() => settingStore.get('Comfy.Sidebar.Style'))
const isConnected = computed(
  () =>
    forceConnected ||
    selectedTab.value ||
    isOverflowing.value ||
    sidebarStyle.value === 'connected',
)

const tabs = computed(() => {
  const all = workspaceStore.getSidebarTabs()
  return visibleTabIds
    ? all.filter((tab) => visibleTabIds.includes(tab.id))
    : all
})
const topTabs = computed(() =>
  tabs.value.filter((tab) => tab.placement !== 'bottom'),
)
const bottomTabs = computed(() =>
  tabs.value.filter((tab) => tab.placement === 'bottom'),
)
const selectedTab = computed(() => workspaceStore.sidebarTab.activeSidebarTab)
const isHidden = computed(() => canvasStore.isPickingNodes)

/**
 * Handle sidebar tab icon click.
 * - Emits UI button telemetry for known tabs
 * - Delegates to the corresponding toggle command
 */
const onTabClick = async (item: SidebarTabExtension) => {
  const telemetry = useTelemetry()

  const isNodeLibraryTab = item.id === 'node-library'
  const isModelLibraryTab = item.id === 'model-library'
  const isWorkflowsTab = item.id === 'workflows'
  const isAssetsTab = item.id === 'assets'

  if (isNodeLibraryTab)
    telemetry?.trackUiButtonClicked({
      button_id: 'sidebar_tab_node_library_selected',
      element_group: 'sidebar',
    })
  else if (isModelLibraryTab)
    telemetry?.trackUiButtonClicked({
      button_id: 'sidebar_tab_model_library_selected',
      element_group: 'sidebar',
    })
  else if (isWorkflowsTab)
    telemetry?.trackUiButtonClicked({
      button_id: 'sidebar_tab_workflows_selected',
      element_group: 'sidebar',
    })
  else if (isAssetsTab)
    telemetry?.trackUiButtonClicked({
      button_id: 'sidebar_tab_assets_media_selected',
      element_group: 'sidebar',
    })

  await commandStore.commands
    .find((cmd) => cmd.id === `Workspace.ToggleSidebarTab.${item.id}`)
    ?.function?.()
}

const keybindingStore = useKeybindingStore()
const getTabTooltipSuffix = (tab: SidebarTabExtension) => {
  const shortcut = keybindingStore
    .getKeybindingByCommandId(`Workspace.ToggleSidebarTab.${tab.id}`)
    ?.combo.toString()
  return shortcut ? t('g.shortcutSuffix', { shortcut }) : ''
}

const isOverflowing = ref(false)
const groupClasses = computed(() =>
  cn(
    'sidebar-item-group flex shrink-0 flex-col items-center overflow-hidden',
    isConnected.value
      ? 'border border-transparent'
      : 'pointer-events-auto floating-panel p-0',
  ),
)

const CANVAS_GUTTER_VAR = '--comfy-canvas-gutter'

/**
 * The canvas gutter in pixels. Custom properties come back from
 * `getComputedStyle` unresolved, so the token is measured through a length
 * property the browser does resolve.
 */
function canvasGutter(): number {
  const probe = document.createElement('div')
  probe.style.position = 'absolute'
  probe.style.visibility = 'hidden'
  probe.style.marginLeft = `var(${CANVAS_GUTTER_VAR})`
  document.body.append(probe)
  const px = parseFloat(getComputedStyle(probe).marginLeft)
  probe.remove()
  return Number.isFinite(px) ? px : 0
}

const ENTER_OVERFLOW_MARGIN = 20
const EXIT_OVERFLOW_MARGIN = 50

const checkOverflow = debounce(() => {
  if (!sideToolbarRef.value || !topToolbarRef.value || !bottomToolbarRef.value)
    return

  const containerHeight = sideToolbarRef.value.clientHeight
  const topHeight = topToolbarRef.value.scrollHeight
  const bottomHeight = bottomToolbarRef.value.scrollHeight
  const contentHeight = topHeight + bottomHeight

  if (isOverflowing.value) {
    isOverflowing.value = containerHeight < contentHeight + EXIT_OVERFLOW_MARGIN
  } else {
    isOverflowing.value =
      containerHeight < contentHeight + ENTER_OVERFLOW_MARGIN
  }
}, 16)

onMounted(() => {
  if (!sideToolbarRef.value) return

  const overflowObserver = useResizeObserver(
    sideToolbarRef.value,
    checkOverflow,
  )

  checkOverflow()
  watch([showProfileButton, showLoginButton], checkOverflow)
  watch(
    () => hideMenuButton,
    async () => {
      await nextTick()
      checkOverflow()
    },
  )

  onBeforeUnmount(() => {
    overflowObserver.stop()
  })

  watch(
    [isSmall, sidebarLocation],
    async () => {
      if (canvasStore.canvas) {
        if (sidebarLocation.value === 'left') {
          await nextTick()
          const sidebarRight =
            sideToolbarRef.value?.getBoundingClientRect()?.right
          canvasStore.canvas.fpsInfoLocation = [
            sidebarRight === undefined
              ? undefined
              : sidebarRight + canvasGutter(),
            null,
          ]
        } else {
          canvasStore.canvas.fpsInfoLocation = null
        }
        canvasStore.canvas.setDirty(false, true)
      }
    },
    { immediate: true },
  )
})
</script>

<style>
:root {
  --sidebar-padding: 4px;
  --sidebar-icon-size: 1rem;

  --sidebar-default-floating-width: 48px;
  --sidebar-default-connected-width: calc(
    var(--sidebar-default-floating-width) + var(--sidebar-padding) * 2
  );
  --sidebar-default-item-height: 56px;

  --sidebar-small-floating-width: 48px;
  --sidebar-small-connected-width: calc(
    var(--sidebar-small-floating-width) + var(--sidebar-padding) * 2
  );
  --sidebar-small-item-height: 48px;

  --sidebar-width: var(--sidebar-default-floating-width);
  --sidebar-item-height: var(--sidebar-default-item-height);
}

.side-tool-bar-container.small-sidebar {
  --sidebar-width: var(--sidebar-small-floating-width);
  --sidebar-item-height: var(--sidebar-small-item-height);
}

.side-tool-bar-container.connected-sidebar {
  --sidebar-width: var(--sidebar-default-connected-width);
}

.side-tool-bar-container.small-sidebar.connected-sidebar {
  --sidebar-width: var(--sidebar-small-connected-width);
}
</style>

<style scoped>
.connected-sidebar {
  padding: var(--sidebar-padding) 0;
  background-color: var(--background);
}
</style>
