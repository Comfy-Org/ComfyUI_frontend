<template>
  <div class="comfyui-body isolate grid size-full overflow-hidden">
    <div id="comfyui-body-top" class="comfyui-body-top z-3" />
    <div id="comfyui-body-bottom" class="comfyui-body-bottom z-2" />
    <div id="comfyui-body-left" class="comfyui-body-left z-1" />
    <div id="comfyui-body-right" class="comfyui-body-right z-1" />
    <div
      v-show="!linearMode"
      id="graph-canvas-container"
      class="graph-canvas-container isolate"
    >
      <GraphCanvas @ready="onGraphReady">
        <template #legacy-menu>
          <div ref="legacyMenuContainerRef" />
        </template>
      </GraphCanvas>
    </div>
    <LinearView v-if="linearMode" />
    <StarterCreditBanner
      v-if="isCloud && !linearMode && !platformFrame.isShown && !isGuestPreview"
      :ended="
        flags.deploymentEndedCreditBanner
          ? $t('deploymentEndedCredit')
          : undefined
      "
    />
    <SignedOutPreviewBanner v-if="isGuestPreview && !linearMode" />
    <template v-if="isBuilderMode">
      <BuilderToolbar />
      <BuilderMenu />
      <BuilderFooterToolbar />
    </template>
  </div>

  <AppToaster />
  <ToastDock v-show="!platformFrame.isShown">
    <ModelImportProgressDialog />
    <AssetExportProgressDialog />
    <HistoryExportProgressPanel />
    <ManagerProgressToast />
  </ToastDock>
  <PartnerNodesEducationCard v-if="!isCloud" />
  <PlatformFrameHost v-if="isCloud" />
  <UnloadWindowConfirmDialog v-if="!isDesktop" />
  <MenuHamburger />
  <TourOverlay v-if="graphReady" />
  <FirstRunTour />
</template>

<script setup lang="ts">
import type { StatusWsMessageStatus } from '@comfyorg/api-client/executionTypes'
import ToastDock from '@comfyorg/design-system/toast/ToastDock'
import type { ServerConfigValue } from '@comfyorg/settings-core/types'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useEventListener, useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  watch,
  watchEffect,
} from 'vue'

import { runWhenGlobalIdle } from '@/base/common/async'
import PartnerNodesEducationCard from '@/components/actionbar/PartnerNodesEducationCard.vue'
import BuilderFooterToolbar from '@/components/builder/BuilderFooterToolbar.vue'
import BuilderMenu from '@/components/builder/BuilderMenu.vue'
import BuilderToolbar from '@/components/builder/BuilderToolbar.vue'
import AppToaster from '@/components/common/AppToaster.vue'
import GraphCanvas from '@/components/graph/GraphCanvas.vue'
import MenuHamburger from '@/components/MenuHamburger.vue'
import { registerCoreBottomPanelTabs } from '@/composables/bottomPanelTabs/registerCoreBottomPanelTabs'
import { useProgressTextPreviews } from '@/composables/node/useProgressTextPreviews'
import { registerCoreSidebarTabs } from '@/composables/sidebarTabs/registerCoreSidebarTabs'
import { useAppMode } from '@/composables/useAppMode'
import { useBrowserTabTitle } from '@/composables/useBrowserTabTitle'
import { useCoreCommands } from '@/composables/useCoreCommands'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useProgressFavicon } from '@/composables/useProgressFavicon'
import { useServerReconnectLifecycle } from '@/composables/useServerReconnectLifecycle'
import { SERVER_CONFIG_ITEMS } from '@/constants/serverConfig'
import type { ServerConfig } from '@/constants/serverConfig'
import { setActiveLocale } from '@/i18n'
import AssetBrowserModal from '@/platform/assets/components/AssetBrowserModal.vue'
import AssetExportProgressDialog from '@/platform/assets/components/AssetExportProgressDialog.vue'
import ModelImportProgressDialog from '@/platform/assets/components/ModelImportProgressDialog.vue'
import { registerAssetBrowserModalComponent } from '@/platform/assets/composables/useAssetBrowserDialog'
import HistoryExportProgressPanel from '@/platform/assets/lineage/HistoryExportProgressPanel.vue'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import StarterCreditBanner from '@/platform/billing/components/StarterCreditBanner.vue'
import { loadTopUpDialogs } from '@/platform/billing/composables/useBillingDialogs'
import { useDesktopCloudNotification } from '@/platform/cloud/notification/composables/useDesktopCloudNotification'
import { isSignedOutPreview } from '@/platform/cloud/signedOutPreview/signedOutPreview'
import SignedOutPreviewBanner from '@/platform/cloud/signedOutPreview/SignedOutPreviewBanner.vue'
import ManagerProgressToast from '@/platform/customNodes/manager/components/ManagerProgressToast.vue'
import { useSafeExtensionBootNotice } from '@/platform/customNodes/useSafeExtensionBootNotice'
import { isCloud, isDesktop } from '@/platform/distribution/types'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useKeybindingService } from '@/platform/keybindings/keybindingService'
import TourOverlay from '@/platform/onboarding/TourOverlay.vue'
import { setupAutoQueueHandler } from '@/platform/queue/runtime/autoQueueService'
import { useQueuePolling } from '@/platform/queue/runtime/useQueuePolling'
import {
  useQueuePendingTaskCountStore,
  useQueueStore,
} from '@/platform/queue/stores/queueStore'
import SettingDialog from '@/platform/settings/components/SettingDialog.vue'
import { registerSettingDialogComponent } from '@/platform/settings/composables/useSettingsDialog'
import { useSettingStore } from '@/platform/settings/settingStore'
import { getShellLayoutSnapshot } from '@/platform/telemetry/utils/getShellLayoutSnapshot'
import { useThemeStore } from '@/platform/theme/themeStore'
import { useFrontendVersionMismatchWarning } from '@/platform/updates/common/useFrontendVersionMismatchWarning'
import { useVersionCompatibilityStore } from '@/platform/updates/common/versionCompatibilityStore'
import { WorkflowThumbnailLookupKey } from '@/platform/workflow/management/components/tabs/workflowThumbnailLookup'
import UnloadWindowConfirmDialog from '@/platform/workflow/management/components/UnloadWindowConfirmDialog.vue'
import { startTemplateInputDownloadGraphSync } from '@/platform/workflow/templates/composables/useTemplateInputDownloadGraphSync'
import { useTemplateInputDownloadStore } from '@/platform/workflow/templates/stores/templateInputDownloadStore'
import { refreshDownloadedTemplateInputBindings } from '@/platform/workflow/templates/utils/refreshDownloadedTemplateInputBindings'
import { runMissingMediaPipeline } from '@/platform/workflowErrors/missingMedia/missingMediaPipeline'
import { scanAllMediaCandidates } from '@/platform/workflowErrors/missingMedia/missingMediaScan'
import { useMissingModelDownloadStore } from '@/platform/workflowErrors/missingModel/missingModelDownloadStore'
import { setMissingNodesNotice } from '@/platform/workflowErrors/nodeReplacement/missingNodesNotice'
import { useDeploymentCompatibility } from '@/platform/workspace/composables/useDeploymentCompatibility'
import { useDeploymentPickAtBoot } from '@/platform/workspace/composables/useDeploymentPickAtBoot'
import { noticeMissingNodes } from '@/platform/workspace/noticeMissingNodes'
import PlatformFrameHost from '@/platform/workspace/platformFrame/PlatformFrameHost.vue'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useChromeZoomForwarding } from '@/renderer/core/canvas/useChromeZoomForwarding'
import { useWorkflowThumbnail } from '@/renderer/core/thumbnail/useWorkflowThumbnail'
import FirstRunTour from '@/renderer/extensions/firstRunTour/FirstRunTour.vue'
import { usePropertiesPanelStore } from '@/renderer/extensions/propertiesPanel/propertiesPanelStore'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import { useExecutionStore } from '@/stores/executionStore'
import { useMenuItemStore } from '@/stores/menuItemStore'
import { useModelStore } from '@/stores/modelStore'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { useNodeFrequencyStore } from '@/stores/nodeFrequencyStore'
import { useServerConfigStore } from '@/stores/serverConfigStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'
import { electronAPI, isLocalDesktopHost } from '@/utils/envUtil'
import { createUuidv4 } from '@/utils/uuid'
import LinearView from '@/views/LinearView.vue'
import { getPageVisibilityMetadata } from '@/workbench/extensions/agent/utils/getPageVisibilityMetadata'

onBeforeUnmount(setupAutoQueueHandler())
useProgressFavicon()
useProgressTextPreviews()
useBrowserTabTitle()
useDesktopCloudNotification()
useSafeExtensionBootNotice()
if (isCloud) {
  const { markFor, failedCheckNodeTypes, retryPending } =
    useDeploymentCompatibility()
  const check = {
    markFor,
    failedCheckNodeTypes: () => failedCheckNodeTypes.value,
    retryPending: () => retryPending.value,
  }
  onBeforeUnmount(
    setMissingNodesNotice(
      (rootGraphId, nodeTypes, opening) =>
        void noticeMissingNodes(rootGraphId, nodeTypes, check, opening),
    ),
  )
}

provide(WorkflowThumbnailLookupKey, useWorkflowThumbnail().getThumbnail)

const settingStore = useSettingStore()
const executionStore = useExecutionStore()
const themeStore = useThemeStore()
const queueStore = useQueueStore()
const assetsStore = useAssetsStore()
const versionCompatibilityStore = useVersionCompatibilityStore()
const platformFrame = usePlatformFrameStore()
const { flags } = useFeatureFlags()
const legacyMenuContainerRef = ref<HTMLDivElement | null>(null)
const graphReady = ref(false)
const { isBuilderMode, mode, isAppMode } = useAppMode()
const { linearMode } = storeToRefs(useCanvasStore())
const isGuestPreview = computed(() => isSignedOutPreview())
const templateInputDownloadStore = useTemplateInputDownloadStore()
const templateInputGraphSync = startTemplateInputDownloadGraphSync({
  getReferencedInputNames: () =>
    new Set(scanAllMediaCandidates(useApp().rootGraph).map(({ name }) => name)),
  refreshGraphBindings: async (completedInputNames) => {
    try {
      await useApp().reloadNodeDefs()
      refreshDownloadedTemplateInputBindings(
        useApp().rootGraph,
        scanAllMediaCandidates(useApp().rootGraph),
        new Set(completedInputNames),
      )
      await runMissingMediaPipeline({
        rootGraph: useApp().rootGraph,
        silent: true,
      })
    } finally {
      // The transfers finished even if rebinding them did not. Releasing them
      // either way keeps a failed rebind from holding the run action behind a
      // permanent finalizing state; the failure is reported separately.
      templateInputDownloadStore.completeGraphSync(completedInputNames)
    }
  },
  reportError: (error) => {
    reportError(error, {
      surface: 'graph',
      errorType: 'workflow_template_input_refresh_failed',
    })
  },
})
const stopTemplateInputDownloadTracking = startTemplateInputDownloadTracking()
const stopModelDownloadTracking = startModelDownloadTracking()

function startModelDownloadTracking() {
  try {
    return useMissingModelDownloadStore().startTracking()
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'workflow_model_download_tracking_failed',
      level: 'warning',
    })
    return () => undefined
  }
}

function startTemplateInputDownloadTracking() {
  try {
    return (
      (isLocalDesktopHost() &&
        window.__comfyDesktop2?.onTemplateInputDownloadProgress?.(
          (progress) => {
            templateInputDownloadStore.updateProgress(progress)
            templateInputGraphSync.handleProgress(progress)
          },
        )) ||
      (() => undefined)
    )
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'workflow_template_input_tracking_failed',
      level: 'warning',
    })
    return () => undefined
  }
}

onBeforeUnmount(() => {
  stopModelDownloadTracking()
  stopTemplateInputDownloadTracking()
  templateInputGraphSync.dispose()
  templateInputDownloadStore.clear()
})

watch(linearMode, (isLinear) => {
  if (isLinear) {
    useSidebarTabStore().activeSidebarTabId = null
  }
})

const telemetry = useTelemetry()
const authStore = useAuthStore()
let hasTrackedLogin = false

// Learn which developer-platform deployment this page booted on (FE-2434).
if (isCloud) void useDeploymentPickAtBoot()

watch(
  () => themeStore.activeTheme,
  (newTheme) => {
    if (isDesktop) {
      electronAPI().changeTheme({
        color: 'rgba(0, 0, 0, 0)',
        symbolColor: newTheme.controls.inputTextColor,
      })
    }
  },
  { immediate: true },
)

/**
 * Reports task completion telemetry to Electron analytics when tasks
 * transition from running to history.
 *
 * No `deep: true` needed — `queueStore.tasks` is a computed that spreads
 * three `shallowRef` arrays into a new array on every change, and
 * `TaskItemImpl` instances are immutable (replaced, never mutated).
 */
if (isDesktop) {
  watch(
    () => queueStore.tasks,
    (newTasks, oldTasks) => {
      const oldRunningTaskIds = new Set(
        oldTasks.filter((task) => task.isRunning).map((task) => task.jobId),
      )
      newTasks
        .filter((task) => oldRunningTaskIds.has(task.jobId) && task.isHistory)
        .forEach((task) => {
          electronAPI().Events.incrementUserProperty(
            `execution:${task.displayStatus.toLowerCase()}`,
            1,
          )
          electronAPI().Events.trackEvent('execution', {
            status: task.displayStatus.toLowerCase(),
          })
        })
    },
  )
}

watchEffect(() => {
  const fontSize = settingStore.get('Comfy.TextareaWidget.FontSize')
  document.documentElement.style.setProperty(
    '--comfy-textarea-font-size',
    `${fontSize}px`,
  )
})

watchEffect(() => {
  const padding = settingStore.get('Comfy.TreeExplorer.ItemPadding')
  document.documentElement.style.setProperty(
    '--tree-item-padding',
    `${padding}px`,
  )
})

watchEffect(async () => {
  const locale = settingStore.get('Comfy.Locale')
  if (!locale) return
  try {
    const resolved = await setActiveLocale(locale)
    // Self-heal: a stored value from an older build (e.g. 'de') would otherwise
    // leave the language dropdown — derived from SUPPORTED_LOCALE_OPTIONS —
    // showing nothing selected until the user picks one manually.
    if (resolved !== locale) {
      await settingStore.set('Comfy.Locale', resolved)
    }
  } catch (error) {
    console.error(`Failed to switch to locale "${locale}":`, error)
  }
})

const useNewMenu = computed(() => {
  return settingStore.get('Comfy.UseNewMenu')
})
watchEffect(() => {
  if (useNewMenu.value === 'Disabled') {
    useApp().ui.menuContainer.style.setProperty('display', 'block')
    useApp().ui.restoreMenuPosition()
  } else {
    useApp().ui.menuContainer.style.setProperty('display', 'none')
  }
})

watchEffect(() => {
  queueStore.maxHistoryItems = settingStore.get('Comfy.Queue.MaxHistoryItems')
})

const coreCommands = useCoreCommands()
useCommandStore().registerCommands(coreCommands)
useMenuItemStore().registerCoreMenuCommands()
useKeybindingService().registerCoreKeybindings()
registerCoreSidebarTabs()
registerSettingDialogComponent(SettingDialog)
registerAssetBrowserModalComponent(AssetBrowserModal)
void registerCoreBottomPanelTabs()

useQueuePolling()
const queuePendingTaskCountStore = useQueuePendingTaskCountStore()

const onStatus = async (e: CustomEvent<StatusWsMessageStatus | null>) => {
  queuePendingTaskCountStore.update(e)
  if (!e.detail) return
  await queueStore.update()
  await assetsStore.outputAssets.loadNew()
}

const onExecutionSuccess = async () => {
  await queueStore.update()
  await assetsStore.outputAssets.loadNew()
}

useServerReconnectLifecycle()

useEventListener(api, 'status', onStatus)
useEventListener(api, 'execution_success', onExecutionSuccess)

onMounted(() => {
  executionStore.bindExecutionEvents()

  try {
    legacyMenuContainerRef.value?.append(useApp().ui.menuContainer)
  } catch (e) {
    console.error('Failed to init ComfyUI frontend', e)
  }
})

onBeforeUnmount(() => {
  executionStore.unbindExecutionEvents()
})

useEventListener(window, 'keydown', useKeybindingService().keybindHandler)
useChromeZoomForwarding()

const { wrapWithErrorHandling, wrapWithErrorHandlingAsync } = useErrorHandling()

// Initialize version mismatch warning in setup context
// It will be triggered automatically when the store is ready
useFrontendVersionMismatchWarning({ immediate: true })

void nextTick(() => {
  versionCompatibilityStore.initialize().catch((error) => {
    console.warn('Version compatibility check failed:', error)
  })
})

const onGraphReady = () => {
  graphReady.value = true
  runWhenGlobalIdle(() => {
    if (isCloud) loadTopUpDialogs()

    // Track user login when app is ready in graph view (cloud only)
    if (isCloud && authStore.isAuthenticated && !hasTrackedLogin) {
      telemetry?.trackUserLoggedIn()
      hasTrackedLogin = true
    }

    // Set up page visibility tracking (cloud only)
    if (isCloud && telemetry) {
      useEventListener(document, 'visibilitychange', () => {
        telemetry.trackPageVisibilityChanged(
          getPageVisibilityMetadata(
            document.visibilityState as 'visible' | 'hidden',
          ),
        )
      })
    }

    // Set up tab count tracking (cloud only)
    if (isCloud && telemetry) {
      const tabCountChannel = new BroadcastChannel('comfyui-tab-count')
      const activeTabs = new Map<string, number>()
      const currentTabId = createUuidv4()

      // Listen for heartbeats from other tabs
      tabCountChannel.onmessage = (event) => {
        if (
          event.data.type === 'heartbeat' &&
          event.data.tabId !== currentTabId
        ) {
          activeTabs.set(event.data.tabId, Date.now())
        }
      }

      // 5-minute heartbeat interval
      useIntervalFn(() => {
        const now = Date.now()

        // Clean up stale tabs (no heartbeat for 45 seconds)
        activeTabs.forEach((lastHeartbeat, tabId) => {
          if (now - lastHeartbeat > 45000) {
            activeTabs.delete(tabId)
          }
        })

        // Broadcast our heartbeat
        tabCountChannel.postMessage({
          type: 'heartbeat',
          tabId: currentTabId,
        })

        // Track tab count (include current tab)
        const tabCount = activeTabs.size + 1
        telemetry.trackTabCount({ tab_count: tabCount })
      }, 60000 * 5)

      // Send initial heartbeat
      tabCountChannel.postMessage({ type: 'heartbeat', tabId: currentTabId })
    }

    // Shell layout snapshot, once per session (cloud only)
    if (isCloud && telemetry) {
      telemetry.trackShellLayout(
        getShellLayoutSnapshot({
          view_mode: mode.value,
          is_app_mode: isAppMode.value,
          right_side_panel_open: usePropertiesPanelStore().isOpen,
        }),
      )
    }

    // Setting values now available after comfyApp.setup.
    // Load keybindings.
    wrapWithErrorHandling(useKeybindingService().registerUserKeybindings)()

    // Load server config
    wrapWithErrorHandling(useServerConfigStore().loadServerConfig)(
      SERVER_CONFIG_ITEMS as ServerConfig<ServerConfigValue>[],
      settingStore.get('Comfy.Server.ServerConfigValues'),
    )

    // Load model folders
    void wrapWithErrorHandlingAsync(useModelStore().loadModelFolders)()

    // Non-blocking load of node frequencies
    void wrapWithErrorHandlingAsync(
      useNodeFrequencyStore().loadNodeFrequencies,
    )()

    // Node defs now available after comfyApp.setup.
    // Explicitly initialize nodeSearchService to avoid indexing delay when
    // node search is triggered
    useNodeDefStore().nodeSearchService.searchNode('')
  }, 1000)
}
</script>

<style scoped>
.comfyui-body {
  grid-template-columns: auto 1fr auto;
  grid-template-rows: auto 1fr auto;
}

/**
  +------------------+------------------+------------------+
  |                                                        |
  |  .comfyui-body-                                        |
  |       top                                              |
  | (spans all cols)                                       |
  |                                                        |
  +------------------+------------------+------------------+
  |                  |                  |                  |
  | .comfyui-body-   |   #graph-canvas  | .comfyui-body-   |
  |      left        |                  |      right       |
  |                  |                  |                  |
  |                  |                  |                  |
  +------------------+------------------+------------------+
  |                                                        |
  |  .comfyui-body-                                        |
  |      bottom                                            |
  | (spans all cols)                                       |
  |                                                        |
  +------------------+------------------+------------------+
*/

.comfyui-body-top {
  order: -5;
  grid-column: 1/-1;
  grid-row: 1;
  display: flex;
  flex-direction: column;
}

.comfyui-body-left {
  order: -4;
  /* Position in the first column */
  grid-column: 1;
  /* Position below the top element */
  grid-row: 2;
  display: flex;
}

.graph-canvas-container {
  width: 100%;
  height: 100%;
  order: -3;
  grid-column: 2;
  grid-row: 2;
  position: relative;
  overflow: clip;
}

.comfyui-body-right {
  order: -2;
  grid-column: 3;
  grid-row: 2;
}

.comfyui-body-bottom {
  order: 4;
  grid-column: 1/-1;
  grid-row: 3;
  display: flex;
  flex-direction: column;
}
</style>
