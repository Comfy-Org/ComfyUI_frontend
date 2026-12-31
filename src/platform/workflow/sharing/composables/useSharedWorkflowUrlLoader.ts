import { useTelemetry } from '@comfyorg/telemetry'
import { breakpointsTailwind, useBreakpoints } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import { useToast } from '@/components/ui/toast/toastStore'
import { useAppMode } from '@/composables/useAppMode'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { installGuestViewOnly } from '@/platform/cloud/signedOutPreview/guestViewOnly'
import {
  markSharedGraphLoaded,
  removeShareSnapshot,
  showSharedGraph,
} from '@/platform/cloud/signedOutPreview/shareSnapshot'
import {
  isSignedOutPreview,
  opensAsAppForGuest,
  rememberGuestShareFiles,
  signedOutPreviewShareId,
  takeGuestReturn,
} from '@/platform/cloud/signedOutPreview/signedOutPreview'
import {
  clearPreservedQuery,
  hydratePreservedQuery,
  mergePreservedQueryIntoQuery,
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import OpenSharedWorkflowDialogContent from '@/platform/workflow/sharing/components/OpenSharedWorkflowDialogContent.vue'
import { reportSharedWorkflowLoadFailure } from '@/platform/workflow/sharing/services/sharedWorkflowLoadError'
import { useWorkflowShareService } from '@/platform/workflow/sharing/services/workflowShareService'
import type { SharedWorkflowPayload } from '@/platform/workflow/sharing/types/shareTypes'
import { isValidShareId } from '@/platform/workflow/sharing/utils/shareAuthAttribution'
import { useWorkflowTemplateSelectorDialog } from '@/platform/workflow/templates/composables/useWorkflowTemplateSelectorDialog'
import { useApp } from '@/scripts/appInstance'
import { useDialogService } from '@/services/dialogService'
import { useDialogStore } from '@/stores/dialogStore'

export type SharedWorkflowUrlLoadStatus =
  | 'not-present'
  | 'loaded'
  | 'loaded-without-assets'
  | 'cancelled'
  | 'failed'

type DialogResult =
  | { action: 'copy-and-open'; payload: SharedWorkflowPayload }
  | { action: 'open-only'; payload: SharedWorkflowPayload }
  | { action: 'cancel' }

type OpeningAction = Exclude<DialogResult['action'], 'cancel'>

const OPEN_SHARED_WORKFLOW_DIALOG_KEY = 'open-shared-workflow'

export function useSharedWorkflowUrlLoader() {
  const route = useRoute()
  const router = useRouter()
  const toast = useToast()
  const { t } = useI18n()
  const workflowShareService = useWorkflowShareService()
  const dialogService = useDialogService()
  const dialogStore = useDialogStore()
  const templateSelectorDialog = useWorkflowTemplateSelectorDialog()
  const { isLoggedIn } = useCurrentUser()
  const { mode, isAppMode, setMode } = useAppMode()
  const narrowScreen = useBreakpoints(breakpointsTailwind).smaller('md')
  const SHARE_NAMESPACE = PRESERVED_QUERY_NAMESPACES.SHARE

  async function ensureShareQueryFromIntent() {
    hydratePreservedQuery(SHARE_NAMESPACE)
    const mergedQuery = mergePreservedQueryIntoQuery(
      SHARE_NAMESPACE,
      route.query,
    )

    if (mergedQuery) {
      await router.replace({ query: mergedQuery })
    }

    return mergedQuery ?? route.query
  }

  function cleanupUrlParams() {
    const newQuery = { ...route.query }
    delete newQuery.share
    void router.replace({ query: newQuery })
  }

  function clearShareIntent() {
    cleanupUrlParams()
    clearPreservedQuery(SHARE_NAMESPACE)
  }

  function showOpenSharedWorkflowDialog(
    shareId: string,
  ): Promise<DialogResult> {
    function setOpeningAction(openingAction: OpeningAction) {
      dialogStore.updateDialog({
        key: OPEN_SHARED_WORKFLOW_DIALOG_KEY,
        contentProps: { openingAction },
      })
    }

    return new Promise<DialogResult>((resolve) => {
      dialogService.showLayoutDialog({
        key: OPEN_SHARED_WORKFLOW_DIALOG_KEY,
        component: OpenSharedWorkflowDialogContent,
        props: {
          shareId,
          openingAction: null,
          onConfirm: (payload: SharedWorkflowPayload) => {
            setOpeningAction('copy-and-open')
            resolve({ action: 'copy-and-open', payload })
          },
          onOpenWithoutImporting: (payload: SharedWorkflowPayload) => {
            setOpeningAction('open-only')
            resolve({ action: 'open-only', payload })
          },
          onCancel: () => {
            resolve({ action: 'cancel' })
            dialogStore.closeDialog({ key: OPEN_SHARED_WORKFLOW_DIALOG_KEY })
          },
        },
        dialogComponentProps: {
          onClose: () => resolve({ action: 'cancel' }),
        },
      })
    })
  }

  function showLoadError() {
    toast.error(t('g.error'), {
      description: t('shareWorkflow.loadFailed'),
      action: isSignedOutPreview()
        ? { label: t('g.retry'), onClick: () => window.location.reload() }
        : undefined,
    })
  }

  async function openWithoutDialog(
    shareId: string,
    action: OpeningAction,
  ): Promise<DialogResult> {
    try {
      const payload = await workflowShareService.getSharedWorkflow(shareId)
      if (
        action === 'copy-and-open' &&
        (!payload.listed || payload.shareId !== shareId)
      )
        return showOpenSharedWorkflowDialog(shareId)
      if (isSignedOutPreview()) rememberGuestShareFiles(payload.assets)
      return { action, payload }
    } catch (error) {
      reportSharedWorkflowLoadFailure(
        error,
        'error_loading_signed_out_shared_workflow',
        shareId,
      )
      showLoadError()
      return { action: 'cancel' }
    }
  }

  function chooseOpening(
    shareId: string,
    returningGuest: boolean,
  ): Promise<DialogResult> {
    if (isSignedOutPreview()) return openWithoutDialog(shareId, 'open-only')
    if (returningGuest) return openWithoutDialog(shareId, 'copy-and-open')
    return showOpenSharedWorkflowDialog(shareId)
  }

  async function importNonOwnedAssets(
    payload: SharedWorkflowPayload,
  ): Promise<boolean> {
    const nonOwnedAssets = payload.assets.filter((a) => !a.in_library)
    if (nonOwnedAssets.length === 0) return true
    try {
      await workflowShareService.importPublishedAssets(
        nonOwnedAssets.map((a) => a.id),
        payload.shareId,
      )
      return true
    } catch (importError) {
      console.error(
        '[useSharedWorkflowUrlLoader] Failed to import assets:',
        importError,
      )
      toast.error(t('g.error'), {
        description: t('openSharedWorkflow.importFailed'),
      })
      return false
    }
  }

  function showLoadedWorkflow(
    workflowJson: SharedWorkflowPayload['workflowJson'],
    returningGuest: boolean,
  ): boolean {
    if (
      opensAsAppForGuest(workflowJson, {
        narrowScreen: narrowScreen.value,
        returningGuest,
      })
    ) {
      setMode('app')
      return false
    }
    if (!isSignedOutPreview()) return false
    installGuestViewOnly()
    void showSharedGraph(workflowJson.extra?.ds)
    return true
  }

  async function loadSharedWorkflowFromUrl(): Promise<SharedWorkflowUrlLoadStatus> {
    const query = await ensureShareQueryFromIntent()
    const shareParam = signedOutPreviewShareId() ?? query.share

    if (shareParam == null) {
      return 'not-present'
    }

    if (typeof shareParam !== 'string') {
      clearShareIntent()
      return 'not-present'
    }

    if (!isValidShareId(shareParam)) {
      console.warn(
        `[useSharedWorkflowUrlLoader] Invalid share parameter format: ${shareParam}`,
      )
      toast.error(t('g.error'), { description: t('shareWorkflow.loadFailed') })
      clearShareIntent()
      return 'failed'
    }

    useTelemetry()?.trackShareLinkOpened({
      share_id: shareParam,
      is_authenticated: isLoggedIn.value,
      view_mode: mode.value,
      is_app_mode: isAppMode.value,
    })

    const returningGuest = takeGuestReturn(shareParam)
    const result = await chooseOpening(shareParam, returningGuest)

    if (result.action === 'cancel') {
      removeShareSnapshot()
      if (isSignedOutPreview()) return 'cancelled'
      clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.SHARE_AUTH)
      clearShareIntent()
      return 'cancelled'
    }

    return openWorkflow(result, returningGuest)
  }

  async function openWorkflow(
    result: Exclude<DialogResult, { action: 'cancel' }>,
    returningGuest: boolean,
  ): Promise<SharedWorkflowUrlLoadStatus> {
    templateSelectorDialog.hide()
    let showingSharedGraph = false
    try {
      const { payload } = result
      const workflowName = payload.name || t('openSharedWorkflow.dialogTitle')
      const importFailed =
        result.action === 'copy-and-open' &&
        !(await importNonOwnedAssets(payload))

      try {
        const loaded = await useApp().loadGraphData(
          payload.workflowJson,
          true,
          true,
          workflowName,
          {
            openSource: 'shared_url',
            shareId: payload.shareId,
            initiator: 'user',
          },
        )
        if (loaded === false && isSignedOutPreview()) {
          showLoadError()
          return 'failed'
        }
        if (loaded !== false) markSharedGraphLoaded()
        showingSharedGraph =
          loaded !== false &&
          showLoadedWorkflow(payload.workflowJson, returningGuest)
      } catch (error) {
        console.error(
          '[useSharedWorkflowUrlLoader] Failed to load workflow graph:',
          error,
        )
        showLoadError()
        if (!isSignedOutPreview()) clearShareIntent()
        return 'failed'
      }

      if (!isSignedOutPreview()) clearShareIntent()
      return importFailed ? 'loaded-without-assets' : 'loaded'
    } finally {
      if (!showingSharedGraph) removeShareSnapshot()
      dialogStore.closeDialog({ key: OPEN_SHARED_WORKFLOW_DIALOG_KEY })
    }
  }

  return {
    loadSharedWorkflowFromUrl,
  }
}
