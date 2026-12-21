import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { ref, watch } from 'vue'

import { isCloud } from '@/platform/distribution/types'
import { isMissingWarningVisible } from '@/platform/settings/missingWarningVisibility'
import { getModelFileKey } from '@/platform/workflow/core/utils/modelRequirements'
import {
  viewedRootGraph,
  viewedRootGraphId,
} from '@/platform/workflow/management/viewedRootGraph'
import MissingModelsDialogContent from '@/platform/workflowErrors/missingModel/components/MissingModelsDialogContent.vue'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { getDownloadableModels } from '@/platform/workflowErrors/missingModel/missingModelViewUtils'
import type { MissingModelGroup } from '@/platform/workflowErrors/missingModel/types'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import { useErrorOverlayState } from '@/platform/workflowErrors/overlay/useErrorOverlayState'
import { useDialogService } from '@/services/dialogService'
import { useDialogStore } from '@/stores/dialogStore'

const MISSING_MODELS_DIALOG_KEY = 'missing-models'

const offeredModelKeys = new Set<string>()

function hasModelNotYetOffered(groups: MissingModelGroup[]): boolean {
  return getDownloadableModels(groups).some(
    (model) => !offeredModelKeys.has(getModelFileKey(model)),
  )
}

function markOffered(groups: MissingModelGroup[]) {
  for (const model of getDownloadableModels(groups)) {
    offeredModelKeys.add(getModelFileKey(model))
  }
}

/** Opens the missing models dialog in place of the error overlay when a workflow needs a model it has not offered yet. */
export function useOfferMissingModelsDialog() {
  const dialogService = useDialogService()
  const dialogStore = useDialogStore()
  const errorOverlayStore = useErrorOverlayStore()
  const missingModelStore = useMissingModelStore()
  const { isVisible, downloadableMissingModelGroups } = useErrorOverlayState()
  const replacingClosedDialog = ref(false)

  function close() {
    dialogStore.closeDialog({ key: MISSING_MODELS_DIALOG_KEY })
  }

  function shouldOffer(groups: MissingModelGroup[]): boolean {
    if (isCloud || !isMissingWarningVisible('models')) return false
    return replacingClosedDialog.value
      ? getDownloadableModels(groups).length > 0
      : hasModelNotYetOffered(groups)
  }

  function offer(groups: MissingModelGroup[], rootGraphId: RootGraphId) {
    if (!shouldOffer(groups)) return
    replacingClosedDialog.value = false
    markOffered(groups)
    dialogService.showLayoutDialog({
      key: MISSING_MODELS_DIALOG_KEY,
      component: MissingModelsDialogContent,
      props: {
        missingModelGroups: groups,
        onClose: close,
        onNotNow: () => {
          close()
          errorOverlayStore.showErrorOverlay(rootGraphId)
        },
      },
    })
    errorOverlayStore.dismissErrorOverlay(rootGraphId)
  }

  function offerForViewedGraph() {
    const rootGraphId = viewedRootGraphId()
    if (rootGraphId !== undefined) {
      offer(downloadableMissingModelGroups.value, rootGraphId)
    }
  }

  function isViewedGraphScanned(): boolean {
    const rootGraphId = viewedRootGraphId()
    return (
      rootGraphId !== undefined &&
      !missingModelStore.isScanningMissingModels(rootGraphId)
    )
  }

  watch(viewedRootGraph, () => {
    if (!dialogStore.isDialogOpen(MISSING_MODELS_DIALOG_KEY)) return
    close()
    replacingClosedDialog.value = true
  })

  watch(isVisible, (visible) => {
    if (visible) offerForViewedGraph()
  })

  watch(
    () => replacingClosedDialog.value && isViewedGraphScanned(),
    (ready) => {
      if (!ready) return
      offerForViewedGraph()
      replacingClosedDialog.value = false
    },
  )
}
