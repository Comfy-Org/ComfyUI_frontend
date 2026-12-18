<template>
  <div
    v-if="!workspaceStore.focusMode"
    class="ml-(--comfy-canvas-gutter) flex flex-col gap-1 pt-(--comfy-canvas-gutter)"
    @mouseenter="isTopMenuHovered = true"
    @mouseleave="isTopMenuHovered = false"
  >
    <div class="flex gap-x-0.5">
      <div
        :inert="isActionBarsHidden || isChromeHiddenByStartScreen"
        :aria-hidden="isActionBarsHidden || isChromeHiddenByStartScreen"
        :class="
          cn(
            'max-h-16 min-w-0 flex-1 transition-all duration-300 ease-in-out',
            startScreenChromeClass,
            isActionBarsHidden &&
              'max-h-0 -translate-x-8 overflow-hidden opacity-0'
          )
        "
      >
        <SubgraphBreadcrumb />
      </div>

      <div class="ml-(--comfy-canvas-gutter) flex flex-col items-end gap-1">
        <div
          data-testid="top-menu-actionbars"
          :inert="isActionBarsHidden || isChromeHiddenByStartScreen"
          :aria-hidden="isActionBarsHidden || isChromeHiddenByStartScreen"
          :class="
            cn(
              'flex max-h-24 items-start gap-2 transition-all duration-300 ease-in-out',
              startScreenChromeClass,
              isActionBarsHidden &&
                'max-h-0 translate-x-8 overflow-hidden opacity-0'
            )
          "
        >
          <div
            ref="actionbarCardRef"
            data-testid="action-bar-card"
            :class="
              cn(
                'pointer-events-auto relative z-1 flex flex-col',
                isActionbarContainerEmpty
                  ? 'has-[.border-dashed]:floating-panel'
                  : 'floating-panel'
              )
            "
          >
            <div
              :class="
                cn(
                  'actionbar-container relative flex items-center gap-2',
                  isActionbarContainerEmpty &&
                    'w-0 min-w-0 has-[.border-dashed]:w-auto has-[.border-dashed]:min-w-auto'
                )
              "
            >
              <ActionBarButtons />
              <div
                ref="legacyCommandsContainerRef"
                data-testid="legacy-topbar-container"
                class="[&:not(:has(*>*:not(:empty)))]:hidden"
              ></div>

              <ComfyActionbar
                :docked-progress-container="actionbarCardRef"
                :queue-overlay-expanded="isQueueOverlayExpanded"
                @update:progress-target="updateProgressTarget"
              />
              <PublishToWorkspaceButton v-if="isPublishPrototypeShown" />
              <CurrentUserButton
                v-if="
                  isLoggedIn &&
                  !isIntegratedTabBar &&
                  !flags.billingNewUxEnabled
                "
                class="shrink-0"
              />
              <LoginButton
                v-else-if="
                  !isLoggedIn &&
                  !isIntegratedTabBar &&
                  !flags.billingNewUxEnabled
                "
              />
              <Button
                v-if="managerState.shouldShowExtensionsButton.value"
                :tooltip="t('menu.manageExtensions')"
                tooltip-side="bottom"
                variant="secondary"
                size="icon"
                :aria-label="t('menu.manageExtensions')"
                @click="openCustomNodeManager"
              >
                <i class="icon-[comfy--extensions-blocks]" />
                <span
                  v-if="shouldShowRedDot"
                  class="absolute top-0.5 right-1 size-2 rounded-full bg-destructive"
                />
              </Button>
              <CloudButton
                v-if="
                  hasCloudUploadRecovery ||
                  (!isPublishPrototypeShown && isCloudButtonShown)
                "
                :show-cloud-action="
                  isCloudButtonShown && !isPublishPrototypeShown
                "
              />
              <Button
                v-if="
                  !isPublishPrototypeShown &&
                  !isCloudButtonShown &&
                  isDeployButtonShown
                "
                :tooltip="t('deployToComfyApi.buttonLabel')"
                tooltip-side="bottom"
                variant="secondary"
                size="icon"
                :aria-label="t('deployToComfyApi.buttonLabel')"
                data-testid="run-bar-deploy"
                @click="openDeployInstallationDialog"
              >
                <i class="icon-[lucide--rocket]" />
              </Button>
              <Button
                v-if="isCloud && !isPublishPrototypeShown"
                :tooltip="t('actionbar.shareTooltip')"
                tooltip-side="bottom"
                variant="secondary"
                size="icon"
                :aria-label="t('actionbar.shareTooltip')"
                @click="() => openShareDialog().catch(toastErrorHandler)"
                @pointerenter="prefetchShareDialog"
              >
                <i class="icon-[comfy--send]" />
              </Button>
              <div v-if="!isPropertiesPanelOpen" class="relative">
                <Button
                  :tooltip="t('rightSidePanel.togglePanel')"
                  tooltip-side="bottom"
                  :class="
                    cn(
                      showErrorIndicatorOnPanelButton &&
                        'outline-1 outline-destructive'
                    )
                  "
                  variant="secondary"
                  size="icon"
                  :aria-label="t('rightSidePanel.togglePanel')"
                  @click="openPropertiesPanel"
                >
                  <i class="icon-[lucide--panel-right]" />
                </Button>
                <Badge
                  v-if="showErrorIndicatorOnPanelButton"
                  variant="dot"
                  severity="danger"
                  class="absolute -top-1 -right-1"
                />
              </div>
            </div>
            <FreeTierQuota v-if="!isActionbarFloating" />
            <!-- Complement of ComfyActionbar's `!isDocked` mount (same storage
                 key), so at most one caption renders in any menu state. -->
            <PartnerNodesRunCaption v-if="isActionbarDocked" />
          </div>
        </div>
        <PublishPrototypeDials v-if="isPublishPrototypeShown" />
        <ErrorOverlay
          v-if="!isActionBarsHidden"
          @view-errors="viewErrorsInGraph"
        />
        <QueueProgressOverlay
          v-if="isQueueProgressOverlayEnabled"
          v-model:expanded="isQueueOverlayExpanded"
          :menu-hovered="isTopMenuHovered"
        />
      </div>
    </div>

    <div class="flex flex-col items-end gap-1">
      <Teleport
        v-if="inlineProgressSummaryTarget"
        :to="inlineProgressSummaryTarget"
      >
        <div
          class="pointer-events-none absolute inset-x-0 top-full mt-1 flex justify-end pr-1"
        >
          <QueueInlineProgressSummary
            :hidden="shouldHideInlineProgressSummary"
          />
        </div>
      </Teleport>
      <QueueInlineProgressSummary
        v-else-if="shouldShowInlineProgressSummary && !isActionbarFloating"
        class="pr-1"
        :hidden="shouldHideInlineProgressSummary"
      />
      <QueueNotificationBannerHost
        v-if="isActionbarEnabled"
        :class="cn('pr-1', isActionBarsHidden && 'hidden')"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { useMutationObserver } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import {
  computed,
  defineAsyncComponent,
  onBeforeUnmount,
  onMounted,
  ref
} from 'vue'
import { useI18n } from 'vue-i18n'

import { useStartScreenChrome } from '@/renderer/extensions/newTabStart/startScreenShell'
import ComfyActionbar from '@/components/actionbar/ComfyActionbar.vue'
import PartnerNodesRunCaption from '@/platform/auth/partnerNode/PartnerNodesRunCaption.vue'
import SubgraphBreadcrumb from '@/components/breadcrumb/SubgraphBreadcrumb.vue'
import QueueInlineProgressSummary from '@/platform/queue/components/QueueInlineProgressSummary.vue'
import QueueNotificationBannerHost from '@/platform/queue/components/QueueNotificationBannerHost.vue'
import QueueProgressOverlay from '@/platform/queue/components/QueueProgressOverlay.vue'
import ErrorOverlay from '@/platform/workflowErrors/overlay/ErrorOverlay.vue'
import { useViewErrorsInGraph } from '@/composables/useViewErrorsInGraph'
import ActionBarButtons from '@/components/topbar/ActionBarButtons.vue'
import CurrentUserButton from '@/platform/account/components/CurrentUserButton.vue'
import LoginButton from '@/platform/auth/components/LoginButton.vue'
import Badge from '@comfyorg/design-system/badge/Badge'
import Button from '@comfyorg/design-system/button/Button'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useQueueFeatureFlags } from '@/platform/queue/composables/useQueueFeatureFlags'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import FreeTierQuota from '@/platform/billing/subscription/components/FreeTierQuota.vue'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import { useTelemetry } from '@comfyorg/telemetry'
import { openCloudExtensions } from '@/platform/workspace/platformFrame/openCloudExtensions'
import { useApp } from '@/scripts/appInstance'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useActionBarButtonStore } from '@/stores/actionBarButtonStore'
import { useQueueUIStore } from '@/platform/queue/stores/queueStore'
import { usePropertiesPanelStore } from '@/renderer/extensions/propertiesPanel/propertiesPanelStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import { isCloud } from '@/platform/distribution/types'
import CloudButton from '@/components/CloudButton.vue'
const PublishPrototypeDials = defineAsyncComponent(
  () =>
    import('@/platform/workflow/publish/components/PublishPrototypeDials.vue')
)
import PublishToWorkspaceButton from '@/platform/workflow/publish/components/PublishToWorkspaceButton.vue'
import { usePublishPrototypeGate } from '@/platform/workflow/publish/usePublishPrototypeGate'
import { canHandOffToCloud } from '@/platform/openOnCloud/localHandoffProtocol'
import { useCloudWorkflowCheckStore } from '@/platform/openOnCloud/stores/cloudWorkflowCheckStore'
import { useLocalModelUploadStore } from '@/platform/openOnCloud/stores/localModelUploadStore'
import { openDeployToComfyApiDialog } from '@/platform/workflow/deploy/composables/lazyDeployToComfyApiDialog'
import {
  openShareDialog,
  prefetchShareDialog
} from '@/platform/workflow/sharing/composables/lazyShareDialog'
import { useConflictAcknowledgment } from '@/platform/customNodes/manager/composables/useConflictAcknowledgment'
import { useManagerDialog } from '@/platform/customNodes/manager/composables/dialogs/useManagerDialog'
import { useManagerState } from '@/platform/customNodes/manager/composables/useManagerState'
import { useManagerSurveyDialog } from '@/platform/customNodes/manager/composables/dialogs/useManagerSurveyDialog'
import { ManagerTab } from '@/platform/customNodes/manager/types/comfyManagerTypes'
import { cn } from '@comfyorg/tailwind-utils'
import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'

const settingStore = useSettingStore()
const workspaceStore = useWorkspaceStore()
const propertiesPanelStore = usePropertiesPanelStore()
const canvasStore = useCanvasStore()
const isActionBarsHidden = computed(() => canvasStore.isPickingNodes)
const {
  hidden: isChromeHiddenByStartScreen,
  chromeClass: startScreenChromeClass
} = useStartScreenChrome('top')
const managerState = useManagerState()
const managerSurveyDialog = useManagerSurveyDialog()
const { isLoggedIn } = useCurrentUser()
const { t } = useI18n()
const { toastErrorHandler } = useErrorHandling()
const { flags } = useFeatureFlags()
const cloudWorkflowCheck = isCloud ? undefined : useCloudWorkflowCheckStore()
const isCloudButtonShown = computed(
  () =>
    !isCloud &&
    pendingServerFact(
      'BE-27740',
      flags.openOnCloudEnabled && !cloudWorkflowCheck?.isSwitchedOffOnCloud
    ) &&
    canHandOffToCloud()
)
const localModelUploads = isCloud ? undefined : useLocalModelUploadStore()
const hasCloudUploadRecovery = computed(
  () =>
    localModelUploads !== undefined &&
    canHandOffToCloud() &&
    (localModelUploads.isUploading ||
      localModelUploads.retryBatches.some(localModelUploads.canFinish))
)
const isDeployButtonShown = computed(() => flags.deployToCloud)
const isPublishPrototypeShown = usePublishPrototypeGate()
function openDeployInstallationDialog() {
  useTelemetry()?.trackUiButtonClicked({
    button_id: 'run_bar_deploy_clicked',
    element_group: 'top_menu'
  })
  openDeployToComfyApiDialog({ deploysInstallation: true }).catch(
    toastErrorHandler
  )
}
const executionErrorStore = useExecutionErrorStore()
const actionBarButtonStore = useActionBarButtonStore()
const queueUIStore = useQueueUIStore()
const { isOverlayExpanded: isQueueOverlayExpanded } = storeToRefs(queueUIStore)
const { shouldShowRedDot: shouldShowConflictRedDot } =
  useConflictAcknowledgment()
const isTopMenuHovered = ref(false)
const actionbarCardRef = ref<HTMLElement>()
const isActionbarDocked = useSafeLocalStorage('Comfy.MenuPosition.Docked', true)
const actionbarPosition = computed(() => settingStore.get('Comfy.UseNewMenu'))
const isActionbarEnabled = computed(
  () => actionbarPosition.value !== 'Disabled'
)
const isActionbarFloating = computed(
  () => isActionbarEnabled.value && !isActionbarDocked.value
)
const hasDockedButtons = computed(() => {
  if (actionBarButtonStore.buttons.length > 0) return true
  if (hasLegacyContent.value) return true
  if (!isIntegratedTabBar.value) return true
  if (managerState.shouldShowExtensionsButton.value) return true
  if (isPublishPrototypeShown) return true
  if (
    isCloudButtonShown.value ||
    hasCloudUploadRecovery.value ||
    isDeployButtonShown.value
  )
    return true
  if (isCloud) return true
  if (!isPropertiesPanelOpen.value) return true
  return false
})
const isActionbarContainerEmpty = computed(
  () => isActionbarFloating.value && !hasDockedButtons.value
)
const isIntegratedTabBar = computed(
  () => settingStore.get('Comfy.UI.TabBarLayout') !== 'Legacy'
)
const { isQueuePanelV2Enabled, isRunProgressBarEnabled } =
  useQueueFeatureFlags()
const isQueueProgressOverlayEnabled = computed(
  () => !isQueuePanelV2Enabled.value && !isActionBarsHidden.value
)
const shouldShowInlineProgressSummary = computed(
  () =>
    isQueuePanelV2Enabled.value &&
    isActionbarEnabled.value &&
    isRunProgressBarEnabled.value &&
    !isActionBarsHidden.value
)
const progressTarget = ref<HTMLElement | null>(null)
function updateProgressTarget(target: HTMLElement | null) {
  progressTarget.value = target
}
const inlineProgressSummaryTarget = computed(() => {
  if (!shouldShowInlineProgressSummary.value || !isActionbarFloating.value) {
    return null
  }
  return progressTarget.value
})
const shouldHideInlineProgressSummary = computed(
  () => isQueueProgressOverlayEnabled.value && isQueueOverlayExpanded.value
)

const shouldShowRedDot = computed((): boolean => {
  return shouldShowConflictRedDot.value
})

const { hasAnyError, isErrorOverlayOpen } = storeToRefs(executionErrorStore)
const { viewErrorsInGraph } = useViewErrorsInGraph()

const isErrorsTabEnabled = computed(() =>
  settingStore.get('Comfy.RightSidePanel.ShowErrorsTab')
)

const hasErrorsToShow = computed(
  () => isErrorsTabEnabled.value && hasAnyError.value
)

const showErrorIndicatorOnPanelButton = computed(
  () =>
    hasErrorsToShow.value &&
    !isPropertiesPanelOpen.value &&
    !isErrorOverlayOpen.value
)

const { isOpen: isPropertiesPanelOpen } = storeToRefs(propertiesPanelStore)

function openPropertiesPanel() {
  useTelemetry()?.trackUiButtonClicked({
    button_id: 'right_side_panel_opened',
    element_group: 'top_menu'
  })
  propertiesPanelStore.openPanel(hasErrorsToShow.value ? 'errors' : undefined)
}

const legacyCommandsContainerRef = ref<HTMLElement>()
const hasLegacyContent = ref(false)
let legacyContentCheckRafId: number | null = null

function checkLegacyContent() {
  const el = legacyCommandsContainerRef.value
  if (!el) {
    hasLegacyContent.value = false
    return
  }
  hasLegacyContent.value =
    el.querySelector(':scope > * > *:not(:empty)') !== null
}

useMutationObserver(
  legacyCommandsContainerRef,
  () => {
    if (legacyContentCheckRafId !== null) return
    legacyContentCheckRafId = requestAnimationFrame(() => {
      legacyContentCheckRafId = null
      checkLegacyContent()
    })
  },
  { childList: true, subtree: true }
)

onMounted(() => {
  const container = legacyCommandsContainerRef.value
  if (!container) return
  useApp().menu.element.style.width = 'fit-content'
  container.appendChild(useApp().menu.element)
  checkLegacyContent()
})

onBeforeUnmount(() => {
  if (legacyContentCheckRafId === null) return
  cancelAnimationFrame(legacyContentCheckRafId)
})

const openCustomNodeManager = async () => {
  if (isCloud) {
    if (!(await openCloudExtensions())) managerSurveyDialog.show()
    return
  }
  try {
    await useManagerDialog().openManager({
      initialTab: ManagerTab.All,
      showToastOnLegacyError: false
    })
  } catch (error) {
    try {
      toastErrorHandler(error)
    } catch (toastError) {
      console.error(error)
      console.error(toastError)
    }
  }
}
</script>
